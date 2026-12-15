import { lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { readNoLink, within as inside } from "./platform";
import { type Account, accountHome } from "./config";
import { SAFE_ID } from "./security";

/**
 * What a session is doing, read from the conversation file Claude Code writes for every session:
 * `<account dir>/projects/<folder>/<session id>.jsonl`, and for its agents
 * `<session id>/subagents/agent-<id>.jsonl` with a small `agent-<id>.meta.json` beside it.
 *
 * These files grow to hundreds of megabytes, so only the end of a file is ever read (and, for one
 * agent's task, its first few KB). Results are cached per file by size and modification time.
 * Nothing else in the account dir is opened here: no credentials, no `.claude.json`.
 * Everything that leaves this module is plain text, stripped of control characters and cut short;
 * the page shows it as text.
 */

// ---------- shapes shared with the page ----------
export type StepKind = "run" | "edit" | "read" | "search" | "web" | "agent" | "todo" | "ask" | "message" | "other";
export type Step = { kind: StepKind; label: string; at: number; state: "running" | "done" | "failed" };
/** `working`: a step is running. `thinking`: between steps. `waiting`: it needs the owner. `idle`: its turn is over. `ended`: no process. */
export type Now = { kind: "working" | "thinking" | "waiting" | "idle" | "ended"; label: string; since: number | null };
export type Said = { text: string; at: number };
export type AgentInfo = {
  id: string;
  name: string;
  type: string | null;
  model: string | null;
  background: boolean;
  status: "working" | "done" | "failed" | "stopped";
  startedAt: number | null;
  endedAt: number | null;
  /** What it is doing right now, while it works. */
  step: string | null;
  /** The agent that started it, when it was not the session itself. */
  parent: string | null;
};
export type Todo = { text: string; state: "todo" | "doing" | "done" };
export type Mark = { kind: "compacted" | "continued"; at: number };
export type Activity = {
  now: Now;
  /** The owner's last message and the last thing Claude said, one line each. */
  prompt: Said | null;
  said: Said | null;
  agents: AgentInfo[];
  /** How many agents are working, also those left out of `agents`. */
  working: number;
  todos: Todo[];
  feed: Step[];
  marks: Mark[];
};
export type AgentDetail = { agent: AgentInfo; task: string | null; now: Now; said: Said | null; feed: Step[] };

// ---------- limits ----------
export const TAIL_BYTES = 1024 * 1024;
const AGENT_TAIL_BYTES = 192 * 1024;
const HEAD_BYTES = 64 * 1024;
const META_BYTES = 4096;
/** A longer line is not parsed as JSON; only its tool ids are picked out. */
const MAX_LINE = 300_000;
const FEED = 15;
const MAX_AGENTS = 16;
const MAX_AGENT_TAILS = 8;
const MAX_AGENT_FILES = 800;
const RECENT_MS = 30 * 60_000;
const STALE_MS = 2 * 3600_000;
const AGENT_ID = /^[A-Za-z0-9]{1,64}$/;

// ---------- text ----------
/** One line of printable text: control characters and direction overrides go, whitespace runs become one space. */
export function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const s = v
    .slice(0, max * 4 + 200)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** The first line that says something, without markdown marks. */
function firstLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  for (const raw of v.slice(0, 4000).split("\n")) {
    const line = clean(raw.replace(/^[\s#>*-]+/, "").replace(/[*_`]+/g, ""), max);
    if (line) return line;
  }
  return "";
}

/** A path as short as it can be said: inside the session's folder without the folder, else its last two parts. */
function shortPath(p: unknown, cwd?: string): string {
  const s = clean(p, 400);
  if (!s) return "a file";
  if (cwd && (s.startsWith(`${cwd}/`) || s.startsWith(`${cwd}\\`))) return clean(s.slice(cwd.length + 1), 80);
  const parts = s.split(/^[A-Za-z]:[\\/]|^\\\\/.test(s) ? /[\\/]/ : "/").filter(Boolean);
  return clean(parts.length > 2 ? parts.slice(-2).join("/") : s, 80);
}

function host(u: unknown): string {
  try {
    return clean(new URL(String(u)).host, 60);
  } catch {
    return "";
  }
}

const withText = (lead: string, text: string) => (text ? `${lead}: ${text}` : lead);

/** "claude-opus-5-5" reads "Opus 5.5"; anything else is shown as it is. */
export function modelName(v: unknown): string | null {
  const s = clean(v, 40);
  if (!s) return null;
  const m = /^(?:claude-)?([a-z]+)(?:-(\d+)(?:-(\d{1,2}))?)?(?:\[.*\])?$/.exec(s);
  if (!m) return s;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)}${m[2] ? ` ${m[2]}${m[3] ? `.${m[3]}` : ""}` : ""}`;
}

/** One tool call in plain words. */
export function describe(name: string, input: any, cwd?: string): { kind: StepKind; label: string; question?: string } {
  const i = input && typeof input === "object" ? input : {};
  switch (name) {
    case "Bash":
      return { kind: "run", label: withText("Running", clean(i.command, 110) || clean(i.description, 110)) };
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return { kind: "edit", label: `Editing ${shortPath(i.file_path ?? i.notebook_path, cwd)}` };
    case "Write":
      return { kind: "edit", label: `Writing ${shortPath(i.file_path, cwd)}` };
    case "Read":
      return { kind: "read", label: `Reading ${shortPath(i.file_path, cwd)}` };
    case "Grep":
      return { kind: "search", label: withText("Searching the code", clean(i.pattern, 80)) };
    case "Glob":
      return { kind: "search", label: withText("Looking for files", clean(i.pattern, 80)) };
    case "WebSearch":
      return { kind: "web", label: withText("Searching the web", clean(i.query, 100)) };
    case "WebFetch":
      return { kind: "web", label: withText("Reading a web page", host(i.url)) };
    case "Agent":
    case "Task":
      return { kind: "agent", label: withText(i.run_in_background === true || i.run_in_background === "true" ? "Starting an agent" : "Waiting for an agent", clean(i.description, 90)) };
    case "SendMessage":
      return { kind: "message", label: withText("Messaging an agent", clean(i.summary, 90)) };
    case "ListAgents":
      return { kind: "message", label: "Checking on its agents" };
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "TaskList":
    case "TaskGet":
      return { kind: "todo", label: "Updating its to-do list" };
    case "AskUserQuestion": {
      const question = clean(i.questions?.[0]?.question ?? i.question, 160);
      return { kind: "ask", label: withText("Asking you", question), question };
    }
    case "ExitPlanMode":
      return { kind: "ask", label: "Showing you its plan", question: "Is the plan good to go?" };
    case "Skill":
      return { kind: "other", label: withText("Using a skill", clean(i.skill, 60)) };
    case "ToolSearch":
      return { kind: "other", label: "Looking for the right tool" };
    case "Monitor":
    case "Poll":
    case "BashOutput":
    case "TaskOutput":
      return { kind: "run", label: withText("Checking a background job", clean(i.description, 80)) };
    case "TaskStop":
    case "KillShell":
      return { kind: "run", label: "Stopping a background job" };
    case "Artifact":
      return { kind: "web", label: "Publishing a page" };
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) {
    if (/chrome|playwright|browser|obscura/i.test(mcp[1])) return { kind: "web", label: withText("Using the browser", clean(mcp[2].replace(/^browser_/, "").replace(/_/g, " "), 40)) };
    return { kind: "other", label: `Using ${clean(mcp[1].replace(/[_-]+/g, " "), 40)}: ${clean(mcp[2].replace(/_/g, " "), 40)}` };
  }
  return { kind: "other", label: `Using ${clean(name, 40) || "a tool"}` };
}

// ---------- reading the end of a file ----------
export type Tail = { text: string; size: number; mtimeMs: number; birthMs: number };

/** At most this many files are open at once, however many sessions the page asks about. */
const MAX_OPEN = 4;
let openNow = 0;
const waiters: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (openNow >= MAX_OPEN) await new Promise<void>((r) => waiters.push(r));
  openNow++;
  try {
    return await fn();
  } finally {
    openNow--;
    waiters.shift()?.();
  }
}

/**
 * The last `max` bytes of a regular file as whole lines: the first line is dropped when the read
 * started in the middle of the file, since it is most likely cut. `from: "start"` reads the first
 * `max` bytes instead and drops the last line when the file goes on.
 */
export async function readTail(path: string, max: number, from: "end" | "start" = "end"): Promise<Tail | null> {
  return slot(async () => {
    let fh: Awaited<ReturnType<typeof open>> | undefined;
    try {
      // Never through a link: the last part of the path must be the file itself.
      fh = await open(path, readNoLink(path));
      const st = await fh.stat();
      if (!st.isFile()) return null;
      const len = Math.min(max, st.size);
      const start = from === "end" ? st.size - len : 0;
      const buf = Buffer.allocUnsafe(len);
      let got = 0;
      while (got < len) {
        const { bytesRead } = await fh.read(buf, got, len - got, start + got);
        if (!bytesRead) break;
        got += bytesRead;
      }
      let text = buf.toString("utf8", 0, got);
      if (from === "end" && start > 0) text = text.slice(text.indexOf("\n") + 1 || text.length);
      if (from === "start" && st.size > len) text = text.slice(0, Math.max(0, text.lastIndexOf("\n")));
      return { text, size: st.size, mtimeMs: st.mtimeMs, birthMs: st.birthtimeMs > 0 ? st.birthtimeMs : 0 };
    } catch {
      return null;
    } finally {
      await fh?.close().catch(() => {});
    }
  });
}

// ---------- parsing ----------
type Call = { id: string; name: string; kind: StepKind; label: string; at: number; done: boolean; failed: boolean; question?: string };
export type Parsed = {
  calls: Call[];
  prompt: Said | null;
  said: Said | null;
  todos: Todo[];
  marks: Mark[];
  /** The last thing that happened: it decides between thinking and idle when no step is open. */
  last: { kind: "prompt" | "result" | "thinking" | "text" | "tool" | "end"; at: number } | null;
  /** How background agents ended, by agent id, from the notes Claude Code leaves in the conversation. */
  ended: Record<string, "done" | "failed" | "stopped">;
  /** Tool calls that failed, by id: an agent that ran in the foreground fails this way. */
  failedCalls: string[];
  model: string | null;
};

/** Lines that only record how a request was made. They are most of a file and say nothing about the work. */
const NOISE = /^\{"type":"(?:data-flow-records|api-request|file-history-snapshot|frame-link|atis-latch|bridge-session|session-owner|mode|permission-mode|tools-used|artifact-|ai-title|summary)/;
const TOOL_ID = /"tool_use_id":"([A-Za-z0-9_-]{1,80})"/g;
const ts = (o: any): number => {
  const t = typeof o?.timestamp === "string" ? Date.parse(o.timestamp) : NaN;
  return Number.isFinite(t) ? t : 0;
};
const todoState = (v: unknown): Todo["state"] => (v === "completed" || v === "done" ? "done" : v === "in_progress" ? "doing" : "todo");

/** The owner's own words from a user message, or null for what the machine put there. */
export function humanText(o: any): string | null {
  if (o.isMeta || o.isCompactSummary || (o.origin && o.origin.kind !== "human")) return null;
  const c = o.message?.content;
  let text = typeof c === "string" ? c : Array.isArray(c) && c.every((b: any) => b?.type === "text" || b?.type === "image") ? c.map((b: any) => (b.type === "text" ? b.text : "")).join(" ") : null;
  if (text == null) return null;
  text = text.slice(0, 6000).replace(/<pasted_content[^>]*>[\s\S]*?(<\/pasted_content>|$)/g, " (pasted text) ").trim();
  const slash = /^<command-name>\s*(\/[^<\s]{1,60})/.exec(text);
  if (slash) return slash[1];
  if (!text || text.startsWith("<") || text.startsWith("[Request interrupted") || text.startsWith("[Image")) return null;
  return text;
}

/**
 * Reads the lines of a conversation file (its end, usually) into what happened: tool calls and
 * whether each got its result, the last message each way, the to-do list, and the marks Claude
 * Code leaves when it tidies its memory. Lines that do not parse are skipped.
 */
export function parseLines(text: string, cwd?: string): Parsed {
  const p: Parsed = { calls: [], prompt: null, said: null, todos: [], marks: [], last: null, ended: {}, failedCalls: [], model: null };
  const open = new Map<string, Call>();
  const tasks = new Map<string, Todo>();
  const newTasks = new Map<string, Todo>();
  let listed: Todo[] | null = null;
  let taskSeq = 0;
  const settle = (id: string, failed: boolean) => {
    const c = open.get(id);
    if (!c) return;
    c.done = true;
    c.failed = failed;
    open.delete(id);
    if (failed) p.failedCalls.push(id);
  };
  /** A turn ended or the owner spoke: whatever was still open was cut off and is not running any more. */
  const closeAll = () => {
    for (const c of open.values()) c.done = true;
    open.clear();
  };
  const add = (id: string, name: string, input: any, at: number) => {
    if (open.has(id) || p.calls.some((c) => c.id === id)) return;
    const d = describe(name, input, cwd);
    const c: Call = { id, name, kind: d.kind, label: d.label, at, done: false, failed: false, question: d.question };
    p.calls.push(c);
    open.set(id, c);
    if (p.calls.length > 400) p.calls.splice(0, 200);
  };

  let from = 0;
  while (from < text.length) {
    let to = text.indexOf("\n", from);
    if (to < 0) to = text.length;
    const len = to - from;
    const line = len > 1 && len <= MAX_LINE ? text.slice(from, to) : "";
    if (len > MAX_LINE) {
      // Too long to parse (a pasted picture, a whole file): keep the pairing right and move on.
      const head = text.slice(from, from + 6000);
      const at = Date.parse(/"timestamp":"([^"]{10,40})"/.exec(text.slice(Math.max(from, to - 3000), to))?.[1] ?? "") || p.last?.at || 0;
      if (!NOISE.test(head)) {
        for (const m of head.matchAll(TOOL_ID)) settle(m[1], false);
        const use = /"type":"tool_use","id":"([A-Za-z0-9_-]{1,80})","name":"([A-Za-z0-9_.-]{1,120})"/.exec(head);
        if (use && /"type":"assistant"|"role":"assistant"/.test(head)) {
          add(use[1], use[2], { file_path: /"file_path":"((?:[^"\\]|\\.){1,300})"/.exec(head)?.[1] }, at);
          p.last = { kind: "tool", at };
        }
      }
    }
    from = to + 1;
    if (!line || NOISE.test(line)) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!o || typeof o !== "object") continue;
    const at = ts(o);

    if (o.type === "assistant" && Array.isArray(o.message?.content)) {
      if (typeof o.message.model === "string" && o.message.model !== "<synthetic>") p.model = o.message.model;
      for (const b of o.message.content) {
        if (b?.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string") {
          add(b.id, b.name, b.input, at);
          p.last = { kind: "tool", at };
          const i = b.input ?? {};
          if (b.name === "TodoWrite" && Array.isArray(i.todos)) {
            listed = i.todos.slice(0, 40).map((t: any) => ({ text: clean(t?.content ?? t?.subject, 140), state: todoState(t?.status) })).filter((t: Todo) => t.text);
            tasks.clear();
          } else if (b.name === "TaskCreate") {
            newTasks.set(b.id, { text: clean(i.subject ?? i.description, 140), state: "todo" });
          } else if (b.name === "TaskUpdate" && i.taskId != null) {
            const t = tasks.get(String(i.taskId));
            if (t) {
              if (i.status === "deleted") tasks.delete(String(i.taskId));
              else if (i.status) t.state = todoState(i.status);
              if (i.subject) t.text = clean(i.subject, 140);
            }
          }
        } else if (b?.type === "text" && typeof b.text === "string") {
          const line1 = firstLine(b.text, 200);
          if (line1) p.said = { text: line1, at };
          p.last = { kind: "text", at };
        } else if (b?.type === "thinking") {
          p.last = { kind: "thinking", at };
        }
      }
      if (o.message.stop_reason === "end_turn") {
        closeAll();
        p.last = { kind: "end", at };
      }
    } else if (o.type === "user") {
      const c = o.message?.content;
      if (o.isCompactSummary) {
        p.marks.push({ kind: "continued", at });
        continue;
      }
      if (Array.isArray(c)) {
        let results = 0;
        for (const b of c) {
          if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue;
          results++;
          settle(b.tool_use_id, b.is_error === true);
          const made = newTasks.get(b.tool_use_id);
          if (made && b.is_error !== true) {
            // The result names the new task ("Task #3 created"); without a number they are counted.
            const r = o.toolUseResult;
            const said = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? String(b.content[0]?.text ?? "") : "";
            const id = String(r?.task?.id ?? r?.taskId ?? /#(\d+)/.exec(said)?.[1] ?? ++taskSeq);
            tasks.set(id, made);
            listed = null;
          }
          newTasks.delete(b.tool_use_id);
        }
        if (results) {
          p.last = { kind: "result", at };
          continue;
        }
      }
      if (typeof c === "string" && c.startsWith("<task-notification>")) {
        const id = /<task-id>([A-Za-z0-9]{1,64})<\/task-id>/.exec(c)?.[1];
        const status = /<status>([a-z_]{1,20})<\/status>/.exec(c)?.[1];
        if (id && status) p.ended[id] = status === "completed" ? "done" : status === "failed" ? "failed" : "stopped";
        p.last = { kind: "result", at };
        continue;
      }
      if (typeof c === "string" && c.startsWith("[Request interrupted")) {
        closeAll();
        p.last = { kind: "end", at };
        continue;
      }
      const said = humanText(o);
      if (said != null) {
        closeAll();
        p.prompt = { text: clean(said, 200), at };
        p.last = { kind: "prompt", at };
      }
    } else if (o.type === "system") {
      if (o.subtype === "compact_boundary") p.marks.push({ kind: "compacted", at });
      else if (o.subtype === "turn_duration") {
        closeAll();
        p.last = { kind: "end", at };
      }
    } else if (o.type === "last-prompt" && !p.prompt && typeof o.lastPrompt === "string") {
      const text1 = clean(o.lastPrompt, 200);
      if (text1 && !text1.startsWith("<")) p.prompt = { text: text1, at: 0 };
    }
  }
  p.todos = listed ?? [...tasks.values()].filter((t) => t.text).slice(0, 40);
  p.marks = p.marks.slice(-4);
  return p;
}

const stepOf = (c: Call): Step => ({ kind: c.kind, label: c.label, at: c.at, state: c.done ? (c.failed ? "failed" : "done") : "running" });

/** What is happening right now, in a few words. */
export function nowOf(p: Parsed, s: { alive: boolean; needsYou?: boolean; busy?: boolean; agentsWorking?: number }): Now {
  const lastAt = p.last?.at || null;
  if (!s.alive) return { kind: "ended", label: "Not running", since: lastAt };
  const open = p.calls.filter((c) => !c.done);
  const ask = open.find((c) => c.kind === "ask");
  if (ask) return { kind: "waiting", label: withText("Waiting for you", ask.question ?? ""), since: ask.at };
  if (s.needsYou) return { kind: "waiting", label: open.length ? `Waiting for you to allow: ${open[0].label}` : "Waiting for you", since: open[0]?.at ?? lastAt };
  if (open.length) {
    const first = open[0];
    const reads = open.filter((c) => c.name === "Read").length;
    const label = open.length === 1 ? first.label : reads === open.length ? `Reading ${reads} files` : `${first.label}, and ${open.length - 1} more`;
    return { kind: "working", label, since: first.at };
  }
  const over = p.last?.kind === "end" || !p.last;
  if (over || s.busy === false) {
    const n = s.agentsWorking ?? 0;
    if (n > 0) return { kind: "working", label: n === 1 ? "Waiting for its agent to finish" : `Waiting for its ${n} agents to finish`, since: lastAt };
    return { kind: "idle", label: "Idle", since: lastAt };
  }
  return { kind: "thinking", label: "Thinking", since: lastAt };
}

// ---------- cache ----------
const parsedCache = new Map<string, { size: number; mtimeMs: number; parsed: Parsed; birthMs: number }>();
const CACHE_MAX = 300;
function remember<K, V>(m: Map<K, V>, k: K, v: V, max = CACHE_MAX) {
  m.delete(k);
  m.set(k, v);
  if (m.size > max) m.delete(m.keys().next().value as K);
}

/** The parsed end of one conversation file. A file that did not change since the last look is not read again. */
async function parsedTail(path: string, bytes: number, cwd?: string): Promise<{ parsed: Parsed; mtimeMs: number; birthMs: number } | null> {
  const hit = parsedCache.get(path);
  if (hit) {
    const st = await stat(path).catch(() => null);
    if (!st?.isFile()) return null;
    if (st.size === hit.size && st.mtimeMs === hit.mtimeMs) return hit;
  }
  const t = await readTail(path, bytes);
  if (!t) return null;
  const entry = { size: t.size, mtimeMs: t.mtimeMs, birthMs: t.birthMs, parsed: parseLines(t.text, cwd) };
  remember(parsedCache, path, entry);
  return entry;
}

// ---------- where the files are ----------
export type Where = { file: string; agentsDir: string; root: string };
const foundDirs = new Map<string, string>();
const missed = new Map<string, number>();


/**
 * The conversation file of a listed session. The path is built from the account's own dir, the
 * session's folder and its id, never from anything the page sent, and the real path (links
 * resolved) must still sit inside the account's `projects` dir.
 */
export async function locate(a: Account, s: { sessionId?: string; cwd: string }): Promise<Where | null> {
  const sid = s.sessionId;
  if (!sid || !SAFE_ID.test(sid) || sid.startsWith(".")) return null;
  let root: string;
  try {
    root = await realpath(join(accountHome(a), "projects"));
  } catch {
    return null;
  }
  const key = `${root}\n${sid}`;
  const name = `${sid}.jsonl`;
  const check = async (dir: string): Promise<Where | null> => {
    try {
      const file = await realpath(join(root, dir, name));
      if (!inside(root, file) || !(await stat(file)).isFile()) return null;
      return { file, agentsDir: join(file.slice(0, -".jsonl".length), "subagents"), root };
    } catch {
      return null;
    }
  };
  const known = foundDirs.get(key);
  if (known) {
    const w = await check(known);
    if (w) return w;
    foundDirs.delete(key);
  }
  // Claude Code names the folder after the path it was started in, every other character a dash.
  const guess = s.cwd.replace(/[^A-Za-z0-9]/g, "-");
  let w = await check(guess);
  let dir = guess;
  if (!w && Date.now() - (missed.get(key) ?? 0) > 30_000) {
    // Started somewhere else (a worktree, a folder that moved): look for the id in each project folder.
    let dirs: string[] = [];
    try {
      dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).slice(0, 2000);
    } catch {}
    for (const d of dirs) {
      if (d === guess) continue;
      w = await check(d);
      if (w) {
        dir = d;
        break;
      }
    }
    if (!w) remember(missed, key, Date.now(), 2000);
  }
  if (w) remember(foundDirs, key, dir, 2000);
  return w;
}

// ---------- agents ----------
type Meta = { name: string; type: string | null; model: string | null; background: boolean; finished: boolean; stopped: boolean; parent: string | null; toolUseId: string | null };
/** Agents that are over never change again: remembered by file, so a long session's old agents are read once. */
const overAgents = new Map<string, AgentInfo>();

async function readMeta(path: string): Promise<Meta | null> {
  const t = await readTail(path, META_BYTES, "start");
  if (!t || t.size > META_BYTES) return null;
  try {
    const m = JSON.parse(t.text);
    if (!m || typeof m !== "object") return null;
    return {
      name: clean(m.description, 90) || clean(m.agentType, 60) || "Agent",
      type: clean(m.agentType, 40) || null,
      model: modelName(m.model),
      background: m.requestShape !== "foreground",
      finished: m.finished === true,
      stopped: m.stoppedByUser === true,
      parent: typeof m.parentAgentId === "string" && AGENT_ID.test(m.parentAgentId) ? m.parentAgentId : null,
      toolUseId: typeof m.toolUseId === "string" ? m.toolUseId.slice(0, 80) : null,
    };
  } catch {
    return null;
  }
}

const agentFile = (dir: string, id: string) => join(dir, `agent-${id}.jsonl`);

/** One agent as the page shows it. `tail` reads the end of its own conversation for its current step. */
async function agentInfo(dir: string, id: string, main: Parsed, alive: boolean, tail: boolean, cwd?: string): Promise<{ info: AgentInfo; parsed: Parsed | null } | null> {
  const file = agentFile(dir, id);
  const kept = overAgents.get(file);
  if (kept && !tail) return { info: kept, parsed: null };
  const meta = await readMeta(join(dir, `agent-${id}.meta.json`));
  if (!meta) return null;
  const st = await lstat(file).catch(() => null);
  if (!st?.isFile()) return null;
  const now = Date.now();
  const noted = main.ended[id];
  const failed = noted === "failed" || (!!meta.toolUseId && main.failedCalls.includes(meta.toolUseId));
  const over = meta.finished || meta.stopped || !!noted;
  const status: AgentInfo["status"] = failed ? "failed" : meta.stopped || noted === "stopped" ? "stopped" : over ? "done" : alive && now - st.mtimeMs < STALE_MS ? "working" : "stopped";
  const info: AgentInfo = { id, name: meta.name, type: meta.type, model: meta.model, background: meta.background, status, startedAt: st.birthtimeMs > 0 ? Math.round(st.birthtimeMs) : null, endedAt: status === "working" ? null : Math.round(st.mtimeMs), step: null, parent: meta.parent };
  let parsed: Parsed | null = null;
  if (tail) {
    parsed = (await parsedTail(file, AGENT_TAIL_BYTES, cwd))?.parsed ?? null;
    if (parsed) {
      if (!info.model) info.model = modelName(parsed.model);
      if (status === "working") info.step = nowOf(parsed, { alive: true }).label;
    }
  }
  // Only what the agent's own files say is final is kept; a status the session's notes gave it can still change.
  if (meta.finished || meta.stopped) remember(overAgents, file, { ...info, step: null }, 4000);
  return { info, parsed };
}

async function listAgents(where: Where, main: Parsed, alive: boolean, cwd?: string): Promise<{ agents: AgentInfo[]; working: number }> {
  let names: string[];
  let dir: string;
  try {
    dir = await realpath(where.agentsDir);
    if (!inside(where.root, dir)) return { agents: [], working: 0 };
    names = await readdir(dir);
  } catch {
    return { agents: [], working: 0 };
  }
  const ids = names
    .map((n) => /^agent-([A-Za-z0-9]{1,64})\.meta\.json$/.exec(n)?.[1])
    .filter((x): x is string => !!x)
    .slice(-MAX_AGENT_FILES);
  const now = Date.now();
  const all: AgentInfo[] = [];
  for (const id of ids) {
    const r = await agentInfo(dir, id, main, alive, false, cwd);
    if (r) all.push(r.info);
  }
  const working = all.filter((a) => a.status === "working").sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  const recent = all.filter((a) => a.status !== "working" && now - (a.endedAt ?? 0) < RECENT_MS).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  const shown = [...working.slice(0, MAX_AGENTS), ...recent].slice(0, MAX_AGENTS);
  // The newest working agents also say what they are doing.
  for (const a of shown.filter((x) => x.status === "working").slice(0, MAX_AGENT_TAILS)) {
    const r = await agentInfo(dir, a.id, main, alive, true, cwd);
    if (r) Object.assign(a, r.info);
  }
  return { agents: shown, working: working.length };
}

// ---------- what the routes return ----------
export type Listed = { sessionId?: string; cwd: string; pid?: number; needsYou?: boolean; status?: string };

/** The activity of one listed session, or null when it has no conversation file (yet). */
export async function activityOf(a: Account, s: Listed): Promise<Activity | null> {
  const where = await locate(a, s);
  if (!where) return null;
  const main = await parsedTail(where.file, TAIL_BYTES, s.cwd);
  if (!main) return null;
  const p = main.parsed;
  const alive = !!s.pid;
  const { agents, working } = await listAgents(where, p, alive, s.cwd);
  // A session nobody has typed in yet has an empty file: there is nothing to say about it.
  if (!p.calls.length && !p.prompt && !p.said && !p.marks.length && !agents.length) return null;
  return {
    now: nowOf(p, { alive, needsYou: s.needsYou, busy: s.status ? s.status === "busy" : undefined, agentsWorking: working }),
    prompt: p.prompt,
    said: p.said,
    agents,
    working,
    todos: p.todos,
    feed: p.calls.slice(-FEED).map(stepOf),
    marks: p.marks,
  };
}

/** One agent of a listed session: its task, what it is doing and its last steps. Read only. */
export async function agentDetail(a: Account, s: Listed, agentId: string): Promise<AgentDetail | null> {
  if (!AGENT_ID.test(agentId)) return null;
  const where = await locate(a, s);
  if (!where) return null;
  const main = await parsedTail(where.file, TAIL_BYTES, s.cwd);
  if (!main) return null;
  // The agent's file must really be inside this session's own agents folder.
  let dir: string;
  try {
    dir = await realpath(where.agentsDir);
    if (!inside(where.root, dir)) return null;
  } catch {
    return null;
  }
  const r = await agentInfo(dir, agentId, main.parsed, !!s.pid, true, s.cwd);
  if (!r?.parsed) return null;
  const head = await readTail(agentFile(dir, agentId), HEAD_BYTES, "start");
  let task: string | null = null;
  for (const line of (head?.text ?? "").split("\n").slice(0, 40)) {
    if (!line.includes('"type":"user"') || line.length > MAX_LINE) continue;
    try {
      const o = JSON.parse(line);
      const c = o?.message?.content;
      const text = typeof c === "string" ? c : Array.isArray(c) ? c.find((b: any) => b?.type === "text")?.text : null;
      if (o?.type === "user" && typeof text === "string") {
        task = text.slice(0, 4000).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 1500) || null;
        break;
      }
    } catch {}
  }
  const working = r.info.status === "working";
  return {
    agent: r.info,
    task,
    now: working ? nowOf(r.parsed, { alive: true }) : { kind: "ended", label: r.info.status === "failed" ? "Failed" : r.info.status === "stopped" ? "Stopped" : "Finished", since: r.info.endedAt },
    said: r.parsed.said,
    feed: r.parsed.calls.slice(-FEED * 2).map((c) => (working ? stepOf(c) : { ...stepOf(c), state: c.failed ? "failed" : "done" })),
  };
}

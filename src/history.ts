import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { isFullPath, readNoLink, samePath, within, within as inside } from "./platform";
import { type Account, type Repo, accountHome } from "./config";
import { clean, describe, humanText, locate, readTail } from "./activity";
import { slugOf, tilde } from "./folders";
import { SAFE_ID } from "./security";

/**
 * Past conversations: every `<account dir>/projects/<folder>/<session id>.jsonl` Claude Code has
 * kept, running or not. A row of the list costs one or two small reads (the first 64 KB for the
 * folder and the first message, the last 256 KB for the titles, the last message and the time),
 * remembered until the file's size or modification time changes. A whole file is never loaded:
 * the reader pages backwards through it 384 KB at a time. Like src/activity.ts, nothing else in an
 * account dir is opened, and everything that leaves is plain text, cleaned and cut short.
 */

export const HEAD_BYTES = 64 * 1024;
export const TAIL_BYTES = 256 * 1024;
const PAGE_BYTES = 384 * 1024;
/** A longer line is not parsed (a pasted picture, a whole file). */
const MAX_LINE = 300_000;
const MAX_DIRS = 3000;
const MAX_FILES_PER_DIR = 30_000;
/** With automated runs shown, only the newest of them are read. */
const MAX_AUTOMATED = 300;
const MSG_CHARS = 6000;
const MAX_STEPS = 80;

// ---------- shapes shared with the page ----------
export type Scope = "home" | "project" | "other";
export type Conv = {
  account: string;
  /** The session id, which is also the file's name. */
  id: string;
  title: string;
  /** True when the title was given in Command Center. */
  named: boolean;
  /** The first thing the owner wrote, and the last line each way. */
  first: string;
  last: string;
  startedAt: number;
  lastAt: number;
  /** Messages as Claude Code counts them (tool calls and their results included). `approx` when it had to be estimated from the end of a large file. */
  messages: number;
  approx: boolean;
  bytes: number;
  /** The folder it ran in, when the file says so and the folder name agrees. */
  folder: string | null;
  /** That folder in words: "Home", a project's name, or `~/some/folder`. */
  where: string;
  scope: Scope;
  repo: string | null;
  automated: boolean;
  hidden: boolean;
  /** The short id of the background session that has this conversation open right now. */
  live: string | null;
};
export type Msg = { role: "you" | "claude" | "note"; at: number; text: string; steps: string[] };
export type TranscriptPage = { messages: Msg[]; /** Where the page before this one ends; null at the start of the conversation. */ prev: number | null; size: number };

// ---------- titles and the automated-run filter ----------
/** A title from the owner's first message: its first line that says something, without paths of pasted pictures or markdown marks. */
export function titleFromMessage(text: string): string {
  for (const raw of text.slice(0, 4000).split("\n")) {
    const line = clean(
      raw
        .replace(/^(?:\s*\S+\.(?:png|jpe?g|webp|gif)(?=\s|$))+/i, "")
        .replace(/\(pasted text\)/g, " ")
        .replace(/^[\s#>*-]+/, "")
        .replace(/[*_`]+/g, ""),
      80,
    );
    if (line) return line;
  }
  return "";
}

/** Folders Claude Code names after a temp dir: scripts and tools run `claude -p` there by the thousand. */
export const isTempSlug = (slug: string) => /^-(?:tmp|private-tmp|var-tmp|var-folders)(?:-|$)/.test(slug);

/**
 * A run nobody typed into: `claude -p` and the SDK mark every line `"entrypoint":"sdk-..."`, and
 * runs started in a temp dir are tools talking to Claude. They stay out of the list unless asked for.
 */
export function isAutomated(slug: string, head: string): boolean {
  if (isTempSlug(slug)) return true;
  const entry = /"entrypoint":"([a-z-]{1,40})"/.exec(head)?.[1];
  if (entry) return entry.startsWith("sdk");
  return /"promptSource":"sdk"/.test(head);
}

// ---------- one file's row ----------
export type Meta = {
  title: string;
  first: string;
  last: string;
  cwd: string | null;
  startedAt: number;
  lastAt: number;
  messages: number;
  approx: boolean;
  automated: boolean;
};

const USER_HUMAN = /"type":"user","message":\{"role":"user","content":(?:"(?!<task-notification|\[Request interrupted)|\[\{"type":"(?:text|image)")/;
const ASSISTANT_TEXT = /"role":"assistant","content":\[\{"type":"text"/;
const stamp = (o: any): number => {
  const t = typeof o?.timestamp === "string" ? Date.parse(o.timestamp) : NaN;
  return Number.isFinite(t) ? t : 0;
};
const parse = (line: string): any => {
  if (line.length > MAX_LINE) return null;
  try {
    const o = JSON.parse(line);
    return o && typeof o === "object" ? o : null;
  } catch {
    return null;
  }
};

/**
 * What the list shows for one conversation, from the start of its file and its end (`whole`: the
 * two are the same text, the file fits in one read). `slug` is the folder the file sits in.
 */
export function metaOf(slug: string, head: string, tail: string, whole: boolean, size: number): Meta {
  // The folder: the first line that names one, believed only when it is the folder Claude Code filed it under.
  let cwd: string | null = null;
  for (const text of whole ? [head] : [head, tail]) {
    const m = /"cwd":"((?:[^"\\]|\\.){1,1024})"/.exec(text);
    if (!m || cwd) continue;
    try {
      const c = JSON.parse(`"${m[1]}"`);
      if (typeof c === "string" && isFullPath(c) && slugOf(c) === slug) cwd = c;
    } catch {}
  }

  let first = "";
  let slash = "";
  let startedAt = 0;
  for (const line of head.split("\n")) {
    if (!line.startsWith('{"parentUuid"') || !USER_HUMAN.test(line.slice(0, 700))) continue;
    const o = parse(line);
    if (!o || o.type !== "user" || o.isSidechain) continue;
    const text = humanText(o);
    if (text == null) continue;
    startedAt ||= stamp(o);
    if (text.startsWith("/")) slash ||= text;
    else {
      first = text;
      break;
    }
  }
  startedAt ||= Date.parse(/"timestamp":"([^"]{10,40})"/.exec(head)?.[1] ?? "") || 0;

  // The end: the titles Claude Code keeps, the last message each way, and how much was said.
  let custom = "", ai = "", name = "", lastPrompt = "";
  // Messages: Claude Code notes its own count when a turn ends; lines written after that are added.
  let noted = -1, lines = 0;
  let you: { text: string; at: number } | null = null;
  let saidLine = "";
  let from = 0;
  while (from < tail.length) {
    let to = tail.indexOf("\n", from);
    if (to < 0) to = tail.length;
    const line = tail.slice(from, to);
    from = to + 1;
    if (line.startsWith('{"type":"')) {
      if (line.startsWith('{"type":"custom-title"')) custom = String(parse(line)?.customTitle ?? custom);
      else if (line.startsWith('{"type":"ai-title"')) ai = String(parse(line)?.aiTitle ?? ai);
      else if (line.startsWith('{"type":"agent-name"')) name = String(parse(line)?.agentName ?? name);
      else if (line.startsWith('{"type":"last-prompt"')) lastPrompt = String(parse(line)?.lastPrompt ?? lastPrompt);
    } else if (line.startsWith('{"parentUuid"')) {
      const start = line.slice(0, 700);
      if (start.includes('"type":"user"')) {
        lines++;
        if (!USER_HUMAN.test(start)) continue;
        const o = parse(line);
        const text = o && !o.isSidechain ? humanText(o) : null;
        if (text != null) you = { text, at: stamp(o) };
      } else if (start.includes('"role":"assistant"')) {
        lines++;
        if (ASSISTANT_TEXT.test(start)) saidLine = line;
      } else if (start.includes('"subtype":"turn_duration"')) {
        const n = Number(/"messageCount":(\d{1,9})/.exec(start)?.[1] ?? -1);
        if (n >= 0) (noted = n), (lines = 0);
      }
    }
  }
  const said = parse(saidLine);
  const saidText = said?.message?.content?.find?.((b: any) => b?.type === "text")?.text;
  const saidAt = stamp(said);
  const lastAt = Math.max(you?.at ?? 0, saidAt) || Date.parse(/^"timestamp":"([^"]{10,40})"/.exec(tail.slice(Math.max(0, tail.lastIndexOf('"timestamp":"'))))?.[1] ?? "") || 0;
  // Without a noted count, a file that was read whole is counted; a large one is estimated from its end.
  const approx = noted < 0 && !whole && tail.length > 0 && size > tail.length;
  if (!first && !slash && lastPrompt && !lastPrompt.startsWith("<")) first = lastPrompt;
  return {
    title: clean(custom, 80) || clean(ai, 80) || titleFromMessage(first) || clean(name, 80) || clean(slash, 80) || titleFromMessage(you?.text ?? ""),
    first: clean(first || slash, 200),
    last: saidAt >= (you?.at ?? 0) && typeof saidText === "string" ? clean(saidText.replace(/^[\s#>*-]+/, "").replace(/[*_`]+/g, ""), 200) : clean(you?.text ?? "", 200),
    cwd,
    startedAt,
    lastAt,
    messages: noted >= 0 ? noted + lines : approx ? Math.round((lines * size) / tail.length) : lines,
    approx,
    automated: isAutomated(slug, head),
  };
}

// ---------- finding the files ----------
export type Entry = { account: string; id: string; slug: string; path: string; size: number; mtimeMs: number; birthMs: number };

const FILE = /^([A-Za-z0-9_-][A-Za-z0-9._-]{0,79})\.jsonl$/;

async function each<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const at = i++;
        out[at] = await fn(items[at]);
      }
    }),
  );
  return out;
}

/** Every conversation file of one account: names and sizes only, nothing is opened. Temp-dir folders only when asked for. */
export async function scanAccount(a: Account, withTemp: boolean): Promise<Entry[]> {
  let root: string;
  let dirs: string[];
  try {
    root = await realpath(join(accountHome(a), "projects"));
    // Real folders only: a link here could point anywhere.
    dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && /^[A-Za-z0-9-]{1,300}$/.test(d.name)).map((d) => d.name).slice(0, MAX_DIRS);
  } catch {
    return [];
  }
  const out: Entry[] = [];
  for (const slug of dirs) {
    if (!withTemp && isTempSlug(slug)) continue;
    let names: string[];
    try {
      names = (await readdir(join(root, slug))).filter((n) => FILE.test(n)).slice(0, MAX_FILES_PER_DIR);
    } catch {
      continue;
    }
    const found = await each(names, 32, async (n) => {
      const path = join(root, slug, n);
      const st = await lstat(path).catch(() => null);
      return st?.isFile() && inside(root, path) ? { account: a.id, id: n.slice(0, -6), slug, path, size: st.size, mtimeMs: st.mtimeMs, birthMs: st.birthtimeMs > 0 ? st.birthtimeMs : 0 } : null;
    });
    for (const e of found) if (e && e.size > 0) out.push(e);
  }
  return out;
}

const scans = new Map<string, { at: number; entries: Promise<Entry[]> }>();
/** The files of several accounts. The same question within three seconds gets the same answer. */
export function scan(accounts: Account[], withTemp: boolean): Promise<Entry[]> {
  const key = `${withTemp}\n${accounts.map((a) => `${a.id}=${accountHome(a)}`).join("\n")}`;
  const hit = scans.get(key);
  if (hit && Date.now() - hit.at < 3000) return hit.entries;
  const entries = Promise.all(accounts.map((a) => scanAccount(a, withTemp))).then((l) => l.flat());
  scans.set(key, { at: Date.now(), entries });
  if (scans.size > 8) scans.delete(scans.keys().next().value as string);
  return entries;
}

const metas = new Map<string, { size: number; mtimeMs: number; meta: Meta }>();
const META_CACHE = 8000;

/** One file's row. Read again only when the file's size or modification time changed. */
export async function metaFor(e: Entry): Promise<Meta | null> {
  const hit = metas.get(e.path);
  if (hit && hit.size === e.size && hit.mtimeMs === e.mtimeMs) return hit.meta;
  const tail = await readTail(e.path, TAIL_BYTES);
  if (!tail) return null;
  const whole = tail.size <= TAIL_BYTES;
  const head = whole ? tail.text : ((await readTail(e.path, HEAD_BYTES, "start"))?.text ?? "");
  const meta = metaOf(e.slug, head, tail.text, whole, tail.size);
  meta.startedAt ||= Math.round(e.birthMs || e.mtimeMs);
  meta.lastAt ||= Math.round(e.mtimeMs);
  metas.delete(e.path);
  metas.set(e.path, { size: tail.size, mtimeMs: tail.mtimeMs, meta });
  if (metas.size > META_CACHE) metas.delete(metas.keys().next().value as string);
  return meta;
}

// ---------- the list ----------
export type Query = { scope?: "all" | Scope; repo?: string; q?: string; automated?: boolean; hidden?: boolean; limit?: number; offset?: number };
export type World = {
  accounts: Account[];
  repos: Repo[];
  home: string;
  /** Titles given in Command Center, conversations hidden there, and the sessions running now, each by `<account>:<session id>`. */
  titleOf?: (key: string) => string | undefined;
  hidden?: Set<string>;
  live?: Map<string, string>;
};
export type Listing = { items: Conv[]; total: number; counts: { all: number; home: number; other: number; projects: Record<string, number> } };

/** Where a conversation belongs: the home folder, a project, or somewhere else. */
export function placeOf(cwd: string | null, slug: string, w: Pick<World, "repos" | "home">): { folder: string | null; where: string; scope: Scope; repo: string | null } {
  // Without a folder in the file, the folder name still tells the home folder and the projects apart.
  const folder = cwd ?? (slug === slugOf(w.home) ? w.home : (w.repos.find((r) => slugOf(r.path) === slug)?.path ?? null));
  if (!folder) return { folder: null, where: "Unknown folder", scope: "other", repo: null };
  if (samePath(folder, w.home)) return { folder, where: "Home", scope: "home", repo: null };
  const repo = w.repos.filter((r) => !samePath(r.path, w.home) && within(r.path, folder)).sort((a, b) => b.path.length - a.path.length)[0];
  if (repo) return { folder, where: samePath(folder, repo.path) ? repo.name : `${repo.name}/${clean(folder.slice(repo.path.length + 1), 60)}`, scope: "project", repo: repo.name };
  return { folder, where: clean(tilde(folder, w.home), 80), scope: "other", repo: null };
}

/** Past conversations, newest first, with what the filters leave and how many there are in each place. */
export async function listHistory(w: World, q: Query = {}): Promise<Listing> {
  const entries = await scan(w.accounts, !!q.automated);
  // Thousands of automated runs sit in the temp folders: only the newest are worth reading.
  const temp = entries.filter((e) => isTempSlug(e.slug)).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_AUTOMATED);
  const wanted = [...entries.filter((e) => !isTempSlug(e.slug)), ...temp];
  const rows = await each(wanted, 8, async (e) => ({ e, m: await metaFor(e).catch(() => null) }));
  const needles = (q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const all: Conv[] = [];
  for (const { e, m } of rows) {
    if (!m) continue;
    // Opened and closed with nothing said: not a conversation.
    if (!m.messages) continue;
    if (m.automated && !q.automated) continue;
    const key = `${e.account}:${e.id}`;
    const hidden = w.hidden?.has(key) ?? false;
    if (hidden && !q.hidden) continue;
    const given = w.titleOf?.(key);
    const place = placeOf(m.cwd, e.slug, w);
    const c: Conv = {
      account: e.account,
      id: e.id,
      title: given || m.title || "Untitled conversation",
      named: !!given,
      first: m.first,
      last: m.last,
      startedAt: m.startedAt,
      lastAt: m.lastAt,
      messages: m.messages,
      approx: m.approx,
      bytes: e.size,
      ...place,
      automated: m.automated,
      hidden,
      live: w.live?.get(key) ?? null,
    };
    if (needles.length) {
      const hay = `${c.title}\n${c.first}\n${c.last}\n${c.where}\n${c.id}`.toLowerCase();
      if (!needles.every((n) => hay.includes(n))) continue;
    }
    all.push(c);
  }
  const counts: Listing["counts"] = { all: all.length, home: 0, other: 0, projects: {} };
  for (const c of all) {
    if (c.scope === "home") counts.home++;
    else if (c.scope === "other") counts.other++;
    else counts.projects[c.repo!] = (counts.projects[c.repo!] ?? 0) + 1;
  }
  const scope = q.scope ?? "all";
  const shown = all.filter((c) => (scope === "all" || c.scope === scope) && (scope !== "project" || !q.repo || c.repo === q.repo)).sort((a, b) => b.lastAt - a.lastAt);
  const offset = Math.max(0, q.offset ?? 0);
  return { items: shown.slice(offset, offset + Math.min(200, Math.max(1, q.limit ?? 60))), total: shown.length, counts };
}

/** One conversation by account and session id, found among the files on disk and never from a path the page sent. */
export async function findConv(a: Account, id: string): Promise<{ entry: Entry; meta: Meta } | null> {
  if (!SAFE_ID.test(id) || id.startsWith(".")) return null;
  for (const withTemp of [false, true]) {
    const entry = (await scan([a], withTemp)).find((e) => e.id === id);
    if (!entry) continue;
    const meta = await metaFor(entry);
    return meta ? { entry, meta } : null;
  }
  return null;
}

// ---------- reading a conversation ----------
/** Many lines of text for the reader: control characters and direction overrides go, line breaks stay. */
export function block(v: unknown, max = MSG_CHARS): string {
  if (typeof v !== "string") return "";
  const s = v
    .slice(0, max * 2)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/**
 * The lines of a conversation file as the reader shows them: what the owner wrote, what Claude
 * answered, and Claude's tool calls as one-line steps under the answer they belong to. Tool
 * results, thinking and everything the machine added are left out.
 */
export function parseTranscript(text: string, cwd?: string): Msg[] {
  const out: Msg[] = [];
  let cur: Msg | null = null;
  const claude = (at: number) => (cur ??= (out.push({ role: "claude", at, text: "", steps: [] }), out[out.length - 1]));
  for (const line of text.split("\n")) {
    if (!line.startsWith('{"parentUuid"')) continue;
    const o = parse(line);
    if (!o || o.isSidechain) continue;
    const at = stamp(o);
    if (o.type === "assistant" && Array.isArray(o.message?.content)) {
      for (const b of o.message.content) {
        if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) {
          const m = claude(at);
          if (m.text.length < MSG_CHARS) m.text = block(m.text ? `${m.text}\n\n${b.text}` : b.text);
        } else if (b?.type === "tool_use" && typeof b.name === "string") {
          const m = claude(at);
          if (m.steps.length < MAX_STEPS) m.steps.push(describe(b.name, b.input, cwd).label);
        }
      }
    } else if (o.type === "user") {
      if (o.isCompactSummary) {
        cur = null;
        out.push({ role: "note", at, text: "Claude Code summed up the conversation so far to make room.", steps: [] });
        continue;
      }
      const said = humanText(o);
      if (said == null) continue;
      cur = null;
      out.push({ role: "you", at, text: block(said), steps: [] });
    }
  }
  return out;
}

/** `len` bytes of a regular file from `start`. Never through a link. */
async function readRange(path: string, start: number, len: number): Promise<{ buf: Buffer; size: number } | null> {
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    fh = await open(path, readNoLink(path));
    const st = await fh.stat();
    if (!st.isFile()) return null;
    const from = Math.min(Math.max(0, start), st.size);
    const want = Math.max(0, Math.min(len, st.size - from));
    const buf = Buffer.allocUnsafe(want);
    let got = 0;
    while (got < want) {
      const { bytesRead } = await fh.read(buf, got, want - got, from + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return { buf: buf.subarray(0, got), size: st.size };
  } catch {
    return null;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/**
 * One page of a conversation, read backwards from `before` (a byte position; the end when absent).
 * Each look takes 384 KB; a stretch with nothing to show (tool output, pictures) is skipped, up to
 * 3 MB in one request. The file is found by `locate()` of src/activity.ts, so its real path sits
 * inside the account's `projects` dir.
 */
export async function transcriptPage(a: Account, entry: Pick<Entry, "id" | "slug">, cwd: string | null, before?: number): Promise<TranscriptPage | null> {
  const where = await locate(a, { sessionId: entry.id, cwd: entry.slug });
  if (!where) return null;
  const probe = await readRange(where.file, 0, 0);
  if (!probe) return null;
  const size = probe.size;
  let end = Math.min(before ?? size, size);
  let messages: Msg[] = [];
  for (let looks = 0; looks < 8 && end > 0 && messages.length < 4; looks++) {
    const start = Math.max(0, end - PAGE_BYTES);
    const r = await readRange(where.file, start, end - start);
    if (!r) return null;
    // A page that starts mid-file starts mid-line: that line belongs to the page before.
    let skip = 0;
    if (start > 0) {
      const nl = r.buf.indexOf(0x0a);
      skip = nl < 0 ? r.buf.length : nl + 1;
    }
    messages = [...parseTranscript(r.buf.subarray(skip).toString("utf8"), cwd ?? undefined), ...messages];
    // A line longer than a whole page has no line break in it: step over it.
    end = start + (skip >= r.buf.length ? 0 : skip);
  }
  return { messages, prev: end > 0 ? end : null, size };
}

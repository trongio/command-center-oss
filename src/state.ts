import { release } from "node:os";
import { WIN } from "./platform";
import { loadConfig } from "./config";
import { reachable } from "./security";
import { listSessions, readUsage } from "./claude";
import { rcStatus } from "./services";
import { logoVersions } from "./logos";
import { titleOf } from "./titles";
import { demoState } from "./demo";
import { conductorInfo, ensureConductor } from "./conductor";
import { withForecasts } from "./usage-history";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HookEvent, State } from "./types";

export const DEMO = !!process.env.COMMAND_CENTER_DEMO;

const hookEvents: HookEvent[] = [];
let state: State = { accounts: [], repos: [], logos: {}, sessions: [], errors: {}, usage: [], rc: [], conductor: { enabled: false, account: null, id: null, status: "off", error: null }, chats: { repo: null, starters: [] }, events: [], updatedAt: 0 };
const sseClients = new Set<ReadableStreamDefaultController<string>>();

/** When this process started, and which build of the page it serves: a page that sees either change knows the server restarted. */
const BOOT = Date.now();
function pageBuild() {
  try {
    return readFileSync(join(import.meta.dir, "..", "web", "dist", ".cc-build"), "utf8").trim().slice(0, 16);
  } catch {
    return "";
  }
}
const BUILD = pageBuild();

/** True once the server was told to stop: terminals that die with it are a dropped connection, not an ended session. */
let stopping = false;
export const isStopping = () => stopping;
export const markStopping = () => void (stopping = true);

/** How main.ts stops the server cleanly; the updater asks for it. */
let stop: () => void = () => process.exit(0);
export const onStop = (fn: () => void) => void (stop = fn);
export const requestStop = () => stop();

/** Requests that change something and are still being answered: the updater waits for them. */
let writes = 0;
export const writesInFlight = () => writes;
export async function countWrite(next: () => Promise<void>) {
  writes++;
  try {
    await next();
  } finally {
    writes--;
  }
}

export const currentState = () => state;
export const sseClientCount = () => sseClients.size;

/** Extra messages for a client that just connected (session previews register one). */
const connectHooks: (() => string)[] = [];
export const onSseConnect = (fn: () => string) => void connectHooks.push(fn);

function send(msg: string) {
  for (const c of sseClients) {
    try {
      c.enqueue(msg);
    } catch {
      sseClients.delete(c);
    }
  }
}

export function broadcast(kind: "state" | "hook" | "preview", payload: unknown) {
  send(`event: ${kind}\ndata: ${JSON.stringify(payload)}\n\n`);
}

/** An SSE stream: `hello`, `state` and `previews` now, then `state` on every change, `hook` per hook event, `preview` per changed session preview, `ping` every 8 s. */
export function sseStream() {
  let ctl: ReadableStreamDefaultController<string>;
  return new ReadableStream<string>({
    start(c) {
      ctl = c;
      sseClients.add(c);
      c.enqueue(`event: hello\ndata: ${JSON.stringify({ boot: BOOT, build: BUILD })}\n\n`);
      c.enqueue(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
      for (const hook of connectHooks) c.enqueue(hook());
    },
    cancel() {
      sseClients.delete(ctl);
    },
  });
}

let refreshing = false;
let again = false;
let lastSent = "";
export async function refresh() {
  if (DEMO) {
    state = demoState() as State;
    broadcast("state", state);
    return;
  }
  if (refreshing) return void (again = true);
  refreshing = true;
  try {
    const cfg = loadConfig();
    const [{ sessions, errors }, rc] = await Promise.all([listSessions(cfg), rcStatus(cfg)]);
    // Keep the main chat alive. Not awaited: a start can take seconds and the next refresh shows it.
    void ensureConductor(sessions, Object.keys(errors).length === 0).then(() => undefined, () => undefined);
    const next: State = {
      hubUrl: cfg.hub ? `https://github.com/users/${cfg.hub.owner}/projects/${cfg.hub.project}` : null,
      reachable: reachable(cfg),
      ...(WIN ? { windows: Number(release().split(".")[2]) || 0 } : {}),
      accounts: cfg.accounts,
      repos: cfg.repos.map((r) => (r.name === cfg.chats.repo ? { ...r, chat: true } : r)),
      logos: logoVersions(cfg.repos),
      sessions: sessions.map((x) => ({ ...x, title: titleOf(x) })).sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.startedAt - a.startedAt),
      errors,
      usage: withForecasts(cfg.accounts.map(readUsage)),
      rc: rc.filter((r) => r.repo !== cfg.chats.repo),
      conductor: conductorInfo(sessions),
      chats: { repo: cfg.repos.some((r) => r.name === cfg.chats.repo) ? cfg.chats.repo : null, starters: cfg.chats.starters },
      events: hookEvents.slice(-30),
      updatedAt: Date.now(),
    };
    // Compared with what was last sent, as text: the state holds the cached config's own objects, and a route that
    // changes the config in place (a switch in Settings) changes the old state too, so comparing the two
    // objects would find nothing new and the page would keep the old value until something else changed.
    const sent = JSON.stringify({ ...next, updatedAt: 0 });
    state = next;
    if (sent !== lastSent) {
      lastSent = sent;
      broadcast("state", state);
    }
  } catch (e) {
    console.error("refresh failed", e);
  } finally {
    refreshing = false;
    // A save that asked for a refresh while this one ran gets its own, so the page shows it now, not on the next tick.
    if (again) {
      again = false;
      void refresh();
    }
  }
}

export const refreshSoon = (ms: number) => setTimeout(refresh, ms);

export function recordHook(ev: HookEvent) {
  hookEvents.push(ev);
  if (hookEvents.length > 200) hookEvents.splice(0, hookEvents.length - 200);
  broadcast("hook", ev);
  refreshSoon(300);
}

export function startLoops() {
  // Known from the first request on, so the main chat is protected before the first refresh is through.
  if (!DEMO) state = { ...state, conductor: conductorInfo([]) };
  // The loop skips a tick while a refresh runs; only a save asks for another one straight after.
  setInterval(() => !refreshing && void refresh(), 3000);
  // SSE keepalive: a `ping` event every 8 s stops Bun's idle timeout (10 s by default) and
  // proxies from dropping a quiet stream, so long-lived clients like the Android app stay connected.
  // It is a named event, not a comment, so the page can tell a silent, dead stream from a quiet one.
  setInterval(() => send("event: ping\ndata: 1\n\n"), 8000);
  refresh();
}

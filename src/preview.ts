import { loadConfig } from "./config";
import { type Session, run } from "./claude";
import { demoPreviews } from "./demo";
import { renderScreen } from "./screen";
import { SAFE_ID } from "./security";
import { DEMO, broadcast, currentState, onSseConnect, sseClientCount } from "./state";
import type { Preview } from "./types";

/**
 * Session previews: the last rows of each live background session's terminal, from
 * `claude logs <id>`, kept in memory and pushed to the page as `preview` SSE events.
 *
 * Cost control, in order: nothing runs unless a page is connected; only background sessions with
 * a live process are read; ended sessions are never read; at most MAX_RUNNING `claude logs`
 * processes exist at once; a session whose screen did not change is read less and less often;
 * a failing session backs off to once a minute.
 */
const MAX_RUNNING = 2;
/** How a screen is read for a preview. A quick answer is checked against a screen read the same way (src/reply.ts). */
export const RAW_TAIL = 64_000;
export const ROWS = 24;
const FETCH_TIMEOUT_MS = 8_000;
/** Shortest and longest gap between two reads of one session, by what it is doing. */
const CADENCE = { working: [3_000, 9_000], waiting: [4_000, 20_000], idle: [30_000, 120_000] } as const;

type Kind = keyof typeof CADENCE;
type Entry = { preview: Preview | null; kind: Kind; gap: number; nextAt: number; readAt: number; fails: number };

const entries = new Map<string, Entry>();
let running = 0;

export const previewKey = (s: Pick<Session, "account" | "id">) => `${s.account}:${s.id}`;

const ENDED = new Set(["done", "failed", "stopped"]);

/** How often a session's screen is worth reading, or null for never. */
function kindOf(s: Session): Kind | null {
  if (s.kind !== "background" || !s.id || !SAFE_ID.test(s.id) || !s.pid) return null;
  if (ENDED.has(s.state ?? "")) return null;
  if (s.needsYou || s.status === "waiting") return "waiting";
  if (s.state === "working" || s.status === "busy") return "working";
  return "idle";
}

export function previewSnapshot(): Record<string, Preview> {
  if (DEMO) return demoPreviews();
  const out: Record<string, Preview> = {};
  for (const [k, e] of entries) if (e.preview) out[k] = e.preview;
  return out;
}

async function read(s: Session, e: Entry) {
  running++;
  try {
    const cfg = loadConfig();
    const a = cfg.accounts.find((x) => x.id === s.account);
    if (!a) throw new Error("unknown account");
    const r = await run(a, ["logs", s.id!], undefined, FETCH_TIMEOUT_MS);
    if (r.code !== 0) throw new Error("claude logs failed");
    const lines = renderScreen(r.out.slice(-RAW_TAIL), ROWS);
    const [min, max] = CADENCE[e.kind];
    const same = !!e.preview && e.preview.lines.length === lines.length && e.preview.lines.every((l, i) => l === lines[i]);
    e.fails = 0;
    e.gap = same ? Math.min(max, Math.round(e.gap * 1.5)) : min;
    if (!same) {
      e.preview = { lines, at: Date.now() };
      broadcast("preview", { key: previewKey(s), ...e.preview });
    }
  } catch {
    e.fails++;
    e.gap = Math.min(60_000, 5_000 * 2 ** Math.min(e.fails, 4));
  } finally {
    running--;
    e.readAt = Date.now();
    e.nextAt = e.readAt + e.gap;
  }
}

function tick() {
  const sessions = currentState().sessions;
  const live = new Map<string, { s: Session; kind: Kind }>();
  for (const s of sessions) {
    const kind = kindOf(s);
    if (kind) live.set(previewKey(s), { s, kind });
  }
  // Forget sessions that are gone; keep the last preview of ones that only ended.
  const listed = new Set(sessions.filter((s) => s.id).map(previewKey));
  for (const k of entries.keys()) if (!listed.has(k)) entries.delete(k);
  if (!sseClientCount()) return;

  const now = Date.now();
  const due: { s: Session; e: Entry }[] = [];
  for (const [k, { s, kind }] of live) {
    let e = entries.get(k);
    if (!e) entries.set(k, (e = { preview: null, kind, gap: CADENCE[kind][0], nextAt: 0, readAt: 0, fails: 0 }));
    if (e.kind !== kind) {
      // It started working, or stopped to ask: read it again right away.
      e.kind = kind;
      e.gap = CADENCE[kind][0];
      e.nextAt = 0;
    }
    if (e.nextAt <= now) due.push({ s, e });
  }
  const rank = { waiting: 0, working: 1, idle: 2 };
  due.sort((x, y) => rank[x.e.kind] - rank[y.e.kind] || x.e.nextAt - y.e.nextAt);
  for (const { s, e } of due) {
    if (running >= MAX_RUNNING) break;
    e.nextAt = Number.POSITIVE_INFINITY; // claimed until read() settles
    void read(s, e);
  }
}

/**
 * One session's preview on demand (the page asks when a preview is opened). Returns the cached
 * one unless it is older than 2 s and a process slot is free; never queues more work.
 */
export async function previewNow(acct: string, id: string): Promise<Preview | null> {
  const key = `${acct}:${id}`;
  if (DEMO) return demoPreviews()[key] ?? null;
  const s = currentState().sessions.find((x) => x.account === acct && x.id === id);
  const kind = s ? kindOf(s) : null;
  let e = entries.get(key);
  if (!s || !kind) return e?.preview ?? null;
  if (!e) entries.set(key, (e = { preview: null, kind, gap: CADENCE[kind][0], nextAt: 0, readAt: 0, fails: 0 }));
  const fresh = Date.now() - e.readAt < 2_000;
  if (!fresh && running < MAX_RUNNING && e.nextAt !== Number.POSITIVE_INFINITY) {
    e.nextAt = Number.POSITIVE_INFINITY;
    await read(s, e);
  }
  return e.preview;
}

export function startPreviews() {
  onSseConnect(() => `event: previews\ndata: ${JSON.stringify(previewSnapshot())}\n\n`);
  if (!DEMO) setInterval(tick, 1_000);
}

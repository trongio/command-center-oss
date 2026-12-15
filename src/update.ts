import { WIN } from "./platform";
import { join } from "node:path";
import { CONFIG_DIR, loadConfig } from "./config";
import { runningJob } from "./projects";
import { openShells } from "./routes/shell";
import { DEMO, requestStop, writesInFlight } from "./state";
import { type Change, type Place, type check, confirm, git, notSetUp, readState, stage, writeState } from "./update-core";
import { UPDATE_SOURCE } from "./update-source";

/**
 * Updates while the server runs. A little after each launch it looks at the official branch once, builds a
 * newer version beside this one, and restarts into it when nothing would be lost: sessions live on
 * without the server, but a plain shell does not, so it never restarts by itself while one is open.
 * The switch itself happens at the start of the next launch (src/update-core.ts, `boot`).
 */
const place: Place = { root: join(import.meta.dir, ".."), configDir: CONFIG_DIR, source: UPDATE_SOURCE, bun: process.execPath };

/** systemd starts the server again when it stops (the unit sets this). Without it, a restart is the owner's to do. */
const supervised = process.env.COMMAND_CENTER_SUPERVISED === "1";

const CONFIRM_MS = 15_000;
const FIRST_CHECK_MS = 20_000;
/** After an update the next automatic one waits this long, so two commits in a row cannot keep the server restarting. */
const QUIET_MS = 10 * 60_000;
/** How long after a launch it may still restart by itself. Later, a ready update waits for the next launch or the button. */
const WINDOW_MS = 10 * 60_000;

export type UpdateStatus = {
  enabled: boolean;
  /** Why there is nothing to update from (no address or no key yet), or null. */
  notSetUp: string | null;
  source: string;
  supervised: boolean;
  version: { sha: string; date: string };
  phase: "idle" | "checking" | "preparing" | "restarting";
  lastCheck: { at: number; result: string; message: string } | null;
  ready: { sha: string; changes: Change[]; notes: string[] } | null;
  last: { at: number; result: "updated" | "rolled-back"; sha: string; changes: Change[]; notes: string[]; reason: string | null } | null;
  /** Plain shells open right now; a restart ends them. */
  shells: number;
};

let phase: UpdateStatus["phase"] = "idle";
let version: UpdateStatus["version"] = { sha: "", date: "" };

function readVersion() {
  const [sha = "", date = ""] = git(place, ["log", "-1", "--format=%h%n%cs"]).out.trim().split("\n");
  return { sha, date };
}

const short = (sha: string) => sha.slice(0, 9);

export function updateStatus(): UpdateStatus {
  const s = readState(place);
  return {
    enabled: loadConfig().updates.enabled,
    notSetUp: notSetUp(place),
    source: UPDATE_SOURCE.url,
    supervised,
    version,
    phase,
    lastCheck: s.lastCheck ?? null,
    ready: s.ready ? { sha: short(s.ready.to), changes: s.ready.changes, notes: s.ready.notes } : null,
    last: s.last ? { at: s.last.at, result: s.last.result, sha: short(s.last.to), changes: s.last.changes, notes: s.last.notes, reason: s.last.reason ?? null } : null,
    shells: openShells(),
  };
}

/** Sample status for demo mode: nothing is read, fetched or run. */
export function demoUpdateStatus(): UpdateStatus {
  const now = Date.now();
  return {
    enabled: true,
    notSetUp: null,
    source: "https://github.com/example/command-center.git",
    supervised: true,
    version: { sha: "4f1c9ab", date: "2026-12-14" },
    phase: "idle",
    lastCheck: { at: now - 42 * 60_000, result: "current", message: "This is the newest version." },
    ready: null,
    last: { at: now - 43 * 60_000, result: "updated", sha: "4f1c9ab", changes: [{ sha: "4f1c9ab", subject: "Terminals: keep the scroll position after a reconnect" }, { sha: "b07d2e1", subject: "History: search finds words in the last message" }], notes: [], reason: null },
    shells: 0,
  };
}

/** The look itself runs in a process of its own: git waits on the network, and this process has terminals to serve. */
async function look(again: boolean): Promise<ReturnType<typeof check>> {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "update-boot.ts"), "--check", ...(again ? ["--again"] : [])], { env: process.env, stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const out = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error("the check stopped");
  return JSON.parse(out.trim().split("\n").pop() ?? "");
}

/** Looks for a newer version and builds it beside this one. One run at a time. */
async function lookAndPrepare(asked: boolean) {
  if (phase !== "idle") return;
  phase = "checking";
  const note = (result: "current" | "ready" | "skipped" | "offline" | "failed", message: string) => writeState(place, { ...readState(place), lastCheck: { at: Date.now(), result, message } });
  try {
    const f = await look(asked);
    if (f.result !== "ready" || !f.to || !f.from) return note(f.result, f.message);
    const had = readState(place).ready;
    if (had?.to === f.to) {
      if (asked) writeState(place, { ...readState(place), ready: { ...had, asked } });
      return note("ready", "A newer version is ready.");
    }
    phase = "preparing";
    const built = await stage(place, f.to);
    const s = readState(place);
    if (!built.ok) return writeState(place, { ...s, ready: undefined, failed: { sha: f.to, at: Date.now(), reason: built.reason }, lastCheck: { at: Date.now(), result: "failed", message: `The newest version did not pass its check (${built.reason}). This version keeps running.` } });
    writeState(place, { ...s, ready: { from: f.from, to: f.to, changes: f.changes ?? [], notes: f.notes ?? [], at: Date.now(), ...(asked ? { asked } : {}) }, lastCheck: { at: Date.now(), result: "ready", message: "A newer version is ready." } });
  } catch (e) {
    console.error("update check failed", e);
    note("failed", `The check for a newer version failed. The log has the details (${WIN ? "bun scripts/win.ts logs" : "just logs"}).`);
  } finally {
    phase = "idle";
  }
}

/** Switched off: whatever was waiting goes, also what Update now had prepared. */
export function dropReady() {
  const { ready, ...rest } = readState(place);
  if (ready) writeState(place, rest);
}

const idle = () => openShells() === 0 && !runningJob() && writesInFlight() === 0;

/** Stops the server so systemd starts it again, which is when the ready version is taken. */
function restart() {
  if (!supervised || !readState(place).ready) return;
  phase = "restarting";
  console.log("update: restarting into the version that is ready");
  setTimeout(requestStop, 400);
}

/** "Update now": look, build, and restart unless that would end an open shell the owner did not agree to. */
export async function updateNow(endShells: boolean) {
  await lookAndPrepare(true);
  if (phase === "idle" && readState(place).ready && !runningJob() && (endShells || openShells() === 0)) restart();
}

export function startUpdates() {
  if (DEMO) return;
  version = readVersion();
  setTimeout(() => {
    if (confirm(place)) console.log(`update: ${version.sha} is up and stays`);
  }, CONFIRM_MS);
  const started = Date.now();
  setTimeout(async () => {
    if (!loadConfig().updates.enabled || notSetUp(place)) return;
    const last = readState(place).last;
    if (last && Date.now() - last.at < QUIET_MS) return;
    await lookAndPrepare(false);
    const wait = setInterval(() => {
      if (Date.now() - started > WINDOW_MS || !loadConfig().updates.enabled || !readState(place).ready) return clearInterval(wait);
      if (phase === "idle" && idle()) (clearInterval(wait), restart());
    }, 5_000);
  }, FIRST_CHECK_MS);
}

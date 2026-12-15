import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { samePath } from "./platform";
import { type Account, type Config, expand, loadConfig } from "./config";
import { type Session, bgArgs, chosenAccount, run, startedId } from "./claude";
import type { ConductorInfo } from "./types";

/**
 * The main chat is a background session named `conductor`. While it is switched on
 * (Settings, Main chat; off by default) the server keeps it alive: after every refresh it checks that
 * one exists, starts it when it does not (`claude --bg --name conductor` in the conductor folder, no
 * prompt, with permission prompts unless `conductor.bypass` is set), and when its
 * process is gone resumes its conversation. At most one attempt a
 * minute. It never runs in demo mode (src/state.ts does not call it there).
 */
export const CONDUCTOR = "conductor";
const RETRY_MS = 60_000;

let busy = false;
let lastTry = 0;
let lastError: string | null = null;
let startedAs: { account: string; id: string | null } | null = null;

export const isConductor = (s: Session) => s.kind === "background" && s.name === CONDUCTOR;

/** The conductor on any account: named `conductor`, in the conductor folder. The newest wins. */
function find(cfg: Config, sessions: Session[]): Session | undefined {
  const dir = resolve(expand(cfg.conductor.dir));
  return sessions.filter((s) => isConductor(s) && samePath(resolve(s.cwd), dir)).sort((a, b) => b.startedAt - a.startedAt)[0];
}

/** The configured account, or the only one there is. */
function accountFor(cfg: Config): Account | undefined {
  const id = chosenAccount(cfg, cfg.conductor.account);
  return cfg.accounts.find((a) => a.id === id);
}

const oneLine = (s: string) => s.trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);

async function start(cfg: Config) {
  const a = accountFor(cfg);
  if (!a) return void (lastError = "Choose the account for the main chat in Settings.");
  const dir = expand(cfg.conductor.dir);
  mkdirSync(dir, { recursive: true });
  const r = await run(a, bgArgs({ name: CONDUCTOR, bypass: cfg.conductor.bypass }), dir, 60_000);
  if (r.code === 0) {
    startedAs = { account: a.id, id: startedId(r.out + r.err) };
    lastError = null;
  } else lastError = oneLine(r.out + r.err) || "claude --bg failed";
}

/** Bring a listed conductor back: resume its conversation, else start a fresh one. */
async function revive(cfg: Config, s: Session) {
  const a = cfg.accounts.find((x) => x.id === s.account);
  if (a && s.id) {
    // Not `claude respawn`: it would keep the old start's options, so switching permission prompts back on would not take.
    if (s.sessionId) {
      const again = await run(a, bgArgs({ resume: s.sessionId, name: CONDUCTOR, bypass: cfg.conductor.bypass }), expand(cfg.conductor.dir), 60_000);
      if (again.code === 0) {
        startedAs = { account: a.id, id: startedId(again.out + again.err) };
        return void (lastError = null);
      }
    }
  }
  await start(cfg);
}

/**
 * Called after each refresh. `listed` is false when any account failed to list its sessions:
 * then nothing is started, because a conductor may exist that we cannot see.
 */
export async function ensureConductor(sessions: Session[], listed: boolean, force = false) {
  const cfg = loadConfig();
  if (!cfg.conductor.enabled || busy || !listed) return;
  const s = find(cfg, sessions);
  if (s?.pid) return void (lastError = null);
  const now = Date.now();
  if (!force && now - lastTry < RETRY_MS) return;
  lastTry = now;
  busy = true;
  try {
    if (s) await revive(cfg, s);
    else await start(cfg);
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
  } finally {
    busy = false;
  }
}

export function conductorInfo(sessions: Session[]): ConductorInfo {
  const cfg = loadConfig();
  return { ...infoOf(cfg, sessions), wants: { account: cfg.conductor.account, bypass: cfg.conductor.bypass } };
}

function infoOf(cfg: Config, sessions: Session[]): ConductorInfo {
  if (!cfg.conductor.enabled) return { enabled: false, account: null, id: null, status: "off", error: null };
  const s = find(cfg, sessions);
  if (s?.id) return { enabled: true, account: s.account, id: s.id, status: s.pid ? "running" : busy ? "starting" : "stopped", error: s.pid ? null : lastError };
  // Started a moment ago but not listed yet.
  if (busy || (startedAs && Date.now() - lastTry < 15_000 && !lastError)) return { enabled: true, account: startedAs?.account ?? null, id: startedAs?.id ?? null, status: "starting", error: null };
  return { enabled: true, account: null, id: null, status: lastError ? "error" : "starting", error: lastError };
}

/** Restart on request: resume the conductor if it is listed, else start one now. */
export async function restartConductor(sessions: Session[]): Promise<{ ok: boolean; output: string }> {
  const cfg = loadConfig();
  if (!cfg.conductor.enabled) return { ok: false, output: "The main chat is switched off in Settings." };
  if (busy) return { ok: false, output: "The main chat is already starting." };
  busy = true;
  lastTry = Date.now();
  try {
    const s = find(cfg, sessions);
    if (s) await revive(cfg, s);
    else await start(cfg);
    return { ok: !lastError, output: lastError ?? "Main chat restarted." };
  } finally {
    busy = false;
  }
}

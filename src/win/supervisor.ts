// Windows has no systemd. This small program does its job: a scheduled task starts it when the owner signs in
// (scripts/win.ts), it keeps the server running, and one Remote Control host per project that has it switched on.
// Claude's own sessions are not its children, so stopping it does not end them.
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG_DIR, type Config, expand } from "../config";
import { HOME, command, moveInto, plainEnv, withLocalBin } from "../platform";
import { type Ask, type Part, type Status, logDir, readStatus, runDir, takeAsks, writeStatus } from "./control";

const ROOT = join(import.meta.dir, "..", "..");
const LOG_MAX = 5 * 1024 * 1024;
const STEADY_MS = 60_000;

/** How long to wait before the next start, after `exits` ends in a row: 2 s, 4 s, ... up to 5 minutes. */
export const pause = (exits: number) => Math.min(2_000 * 2 ** Math.max(0, exits - 1), 300_000);

/** `claude remote-control` for one project, the same as bin/cc-rc. */
export function hostCommand(cfg: Config, name: string, env: Record<string, string | undefined>): { argv: string[]; cwd: string; configDir: string | null } | null {
  const repo = cfg.repos.find((r) => r.name === name);
  const acct = repo && cfg.accounts.find((a) => a.id === repo.account);
  if (!repo || !acct) return null;
  const spawn = (repo as { rcSpawn?: string }).rcSpawn || env.CC_RC_SPAWN || "same-dir";
  return {
    argv: ["claude", "remote-control", "--no-create-session-in-dir", "--spawn", spawn, "--capacity", env.CC_RC_CAPACITY || "6", "--name", name, "--permission-mode", env.CC_RC_MODE || "default"],
    cwd: repo.path,
    configDir: acct.configDir ? expand(acct.configDir) : null,
  };
}

export type Child = { pid: number; exited: Promise<number>; stop(): void };
export type World = {
  now(): number;
  /** The config as it is in the file now; null while it cannot be read. */
  config(): Config | null;
  startServer(): Child;
  startHost(cfg: Config, name: string): Child;
  asks(): Ask[];
  report(s: Status): void;
  log(line: string): void;
};

class Keeper {
  child: Child | null = null;
  exits = 0;
  next = 0;
  since = 0;
  constructor(
    private w: World,
    readonly what: string,
    private start: () => Child,
  ) {}
  /** Starts it when it is time. One that stayed up for a minute begins counting anew. */
  tick() {
    if (this.child || this.w.now() < this.next) return;
    try {
      const c = this.start();
      this.child = c;
      this.since = this.w.now();
      this.w.log(`${this.what}: started (${c.pid})`);
      void c.exited.then((code) => this.ended(c, code));
    } catch (e) {
      this.ended(null, (e as Error).message);
    }
  }
  private ended(c: Child | null, why: number | string) {
    if (c && this.child !== c) return;
    if (c && this.w.now() - this.since > STEADY_MS) this.exits = 0;
    this.child = null;
    this.exits++;
    this.since = this.w.now();
    this.next = this.since + pause(this.exits);
    this.w.log(`${this.what}: ended (${why}), again in ${Math.round(pause(this.exits) / 1000)} s`);
  }
  /** Ends it and lets it start again at once. */
  again() {
    const c = this.child;
    this.child = null;
    this.exits = 0;
    this.next = 0;
    c?.stop();
    return c;
  }
  part(): Part {
    return { state: this.child ? "running" : "waiting", pid: this.child?.pid ?? null, since: this.since, exits: this.exits };
  }
}

/** The whole loop, with everything it touches passed in. `step()` runs every two seconds. */
export function supervisor(w: World) {
  const server = new Keeper(w, "server", () => w.startServer());
  const hosts = new Map<string, Keeper>();
  let leaving: Promise<unknown>[] = [];
  let over = false;
  const settle = async () => {
    await Promise.race([Promise.all(leaving), Bun.sleep(6_000)]);
    leaving = [];
  };
  const drop = (k: Keeper) => {
    const c = k.again();
    if (c) leaving.push(c.exited);
  };
  return {
    get over() {
      return over;
    },
    async step() {
      if (over) return;
      for (const a of w.asks()) {
        if (a === "stop") {
          over = true;
          w.log("asked to stop");
          for (const k of [server, ...hosts.values()]) drop(k);
          await settle();
          w.report({ pid: process.pid, at: 0, server: { ...server.part(), state: "stopped" }, hosts: {} });
          return;
        }
        const k = a === "server" ? server : hosts.get(a.slice(3));
        if (k) drop(k);
      }
      // A part that was told to end has to be gone before it starts again: two would want the same port or name.
      await settle();
      server.tick();
      const cfg = w.config();
      if (cfg) {
        const wanted = new Set(cfg.repos.filter((r) => r.remoteControl).map((r) => r.name));
        for (const [name, k] of hosts)
          if (!wanted.has(name)) {
            drop(k);
            hosts.delete(name);
            w.log(`rc-${name}: switched off`);
          }
        for (const name of wanted) {
          if (!hosts.has(name)) hosts.set(name, new Keeper(w, `rc-${name}`, () => w.startHost(w.config() ?? cfg, name)));
          hosts.get(name)!.tick();
        }
      }
      w.report({ pid: process.pid, at: w.now(), server: server.part(), hosts: Object.fromEntries([...hosts].map(([n, k]) => [n, k.part()])) });
    },
  };
}

/** A log to append to. One that has grown past 5 MB becomes `.1` first. */
function openLog(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  try {
    if (existsSync(file) && statSync(file).size > LOG_MAX) moveInto(file, `${file}.1`);
  } catch {}
  return openSync(file, "a", 0o600);
}

/** Starts a program with its output in a log. `stop` closes its stdin, which the server takes as "end now", then ends it. */
export function launch(argv: string[], o: { cwd: string; env: Record<string, string>; log: string; patience: number }): Child {
  const fd = openLog(o.log);
  try {
    const p = Bun.spawn(argv, { cwd: o.cwd, env: o.env, stdin: "pipe", stdout: fd, stderr: fd, windowsHide: true });
    return {
      pid: p.pid,
      exited: p.exited,
      stop() {
        try {
          void p.stdin.end();
        } catch {}
        setTimeout(() => p.exitCode === null && p.kill(), o.patience);
      },
    };
  } finally {
    closeSync(fd);
  }
}

/** The environment of a Remote Control host: Claude Code's own variables gone, the account's folder set (see envFor()). */
export function hostEnv(configDir: string | null, from = process.env): Record<string, string> {
  const env = Object.fromEntries(Object.entries(plainEnv(from)).filter(([k]) => k !== "CLAUDECODE" && k !== "CLAUDE_CONFIG_DIR" && !k.startsWith("CLAUDE_CODE_") && !k.startsWith("COMMAND_CENTER_")));
  if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
  env.PATH = withLocalBin(env.PATH);
  return env;
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

export const realWorld = (): World => ({
  now: Date.now,
  config() {
    try {
      const c = JSON.parse(readFileSync(join(CONFIG_DIR, "config.json"), "utf8")) as Config;
      return Array.isArray(c.repos) && Array.isArray(c.accounts) ? c : null;
    } catch {
      return null;
    }
  },
  startServer: () => launch([process.execPath, join(ROOT, "src", "server.ts")], { cwd: ROOT, env: { ...plainEnv(), PATH: withLocalBin(plainEnv().PATH), COMMAND_CENTER_SUPERVISED: "1", COMMAND_CENTER_PARENT_PIPE: "1" }, log: join(logDir(), "server.log"), patience: 4_000 }),
  startHost(cfg, name) {
    const h = hostCommand(cfg, name, process.env);
    if (!h) throw new Error(`${name} is not in the config`);
    const env = hostEnv(h.configDir);
    return launch(command(h.argv, env.PATH), { cwd: h.cwd, env, log: join(logDir(), `rc-${name}.log`), patience: 500 });
  },
  asks: () => takeAsks(),
  report: (s) => writeStatus(s),
  log(line) {
    console.log(line);
    const file = join(logDir(), "supervisor.log");
    mkdirSync(logDir(), { recursive: true });
    if (existsSync(file) && statSync(file).size > LOG_MAX) rmSync(file, { force: true });
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  },
});

/** One at a time: a file only one of two starting at once can make, with its number in it. */
const lockFile = () => join(runDir(), "lock");
const holder = () => {
  try {
    return Number(readFileSync(lockFile(), "utf8")) || 0;
  } catch {
    return 0;
  }
};
/** Takes the lock. One that a dead supervisor left is taken over; a fresh one, or one whose owner lives, is not. */
export async function only(settle = 1_000): Promise<boolean> {
  mkdirSync(runDir(), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(lockFile(), String(process.pid), { flag: "wx" });
    } catch {
      const pid = holder();
      const fresh = existsSync(lockFile()) && Date.now() - statSync(lockFile()).mtimeMs < 15_000;
      if (pid === process.pid) return true;
      // After sleep the status is old although its writer lives: look again once it had time to write.
      if (pid && alive(pid)) {
        if (fresh || readStatus()) return false;
        await Bun.sleep(settle * 5);
        if (readStatus()) return false;
      } else if (!pid && fresh) return false;
      rmSync(lockFile(), { force: true });
      continue;
    }
    // Two can have thrown out the same old lock, the second one the first one's new file: the last to write has it.
    await Bun.sleep(settle);
    return holder() === process.pid;
  }
  return false;
}

export async function main() {
  const other = readStatus();
  if (other && other.pid !== process.pid && alive(other.pid)) {
    console.error("Command Center is already running.");
    process.exit(0);
  }
  if (!(await only())) process.exit(0);
  process.chdir(HOME);
  // What was asked of an earlier run does not count for this one.
  takeAsks();
  const w = realWorld();
  w.log(`started (${process.pid})`);
  const s = supervisor(w);
  while (!s.over) {
    // Another one has the lock: it looks after everything from here on.
    if (holder() !== process.pid) {
      w.log("another supervisor took over");
      process.exit(0);
    }
    try {
      await s.step();
    } catch (e) {
      w.log(`supervisor: ${(e as Error).stack ?? e}`);
    }
    await Bun.sleep(2_000);
  }
  rmSync(lockFile(), { force: true });
  process.exit(0);
}

if (import.meta.main) await main();

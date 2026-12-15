import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type Account, type Config, type Repo, accountHome, expand } from "./config";
import { type StatusLine, readStatusLine } from "./statusline";
import { HOME, command, plainEnv, samePath, within, withLocalBin } from "./platform";
import { type Via, viaOf } from "./procs";
import type { Forecast } from "./usage-history";

/** Variables a session or a shell must not inherit: Claude Code's own, and the mark that says systemd restarts this server. */
export const dropFromChild = (k: string) => k === "CLAUDECODE" || k === "CLAUDE_CONFIG_DIR" || k.startsWith("CLAUDE_CODE_") || k.startsWith("COMMAND_CENTER_");

/**
 * Environment for running the real `claude` binary as a given account.
 * The default account must run with CLAUDE_CONFIG_DIR unset: setting it to ~/.claude
 * makes the CLI look for ~/.claude/.claude.json and start from an empty config.
 */
export function envFor(a: Account): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(plainEnv())) if (!dropFromChild(k)) env[k] = v;
  if (a.configDir) env.CLAUDE_CONFIG_DIR = expand(a.configDir);
  env.PATH = withLocalBin(env.PATH);
  return env;
}

export async function run(a: Account, args: string[], cwd?: string, timeoutMs = 20000) {
  const env = envFor(a);
  const proc = Bun.spawn(command(["claude", ...args], env.PATH), {
    cwd: cwd ?? HOME,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), timeoutMs);
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  clearTimeout(timer);
  return { out, err, code };
}

export type Session = {
  account: string;
  id?: string;
  sessionId?: string;
  name?: string;
  /** A title given in Command Center (src/titles.ts); shown instead of the name. */
  title?: string;
  cwd: string;
  kind: "interactive" | "background";
  state?: "working" | "blocked" | "done" | "failed" | "stopped";
  status?: "busy" | "waiting" | "idle";
  waitingFor?: string;
  pid?: number;
  /** How its process runs, read from /proc: a background session, one a Remote Control host started, or one in a terminal window. */
  via?: Via;
  /** The Remote Control host (its project) that started it, when `via` is `remote-control`. */
  rcHost?: string;
  startedAt: number;
  needsYou: boolean;
  /** Model, context, cost and branch from the account's status line script, when it writes snapshots. */
  line?: StatusLine;
};

/** One account's sessions, read fresh from `claude agents --json --all`. */
export async function listAccount(a: Account): Promise<{ sessions: Session[]; error?: string }> {
  const { out, err, code } = await run(a, ["agents", "--json", "--all"]);
  if (code !== 0) return { sessions: [], error: (err || out).trim().slice(0, 300) };
  try {
    return {
      sessions: (JSON.parse(out) as any[]).map((s) => ({
        ...s,
        account: a.id,
        ...viaOf(s.kind, s.pid ?? undefined),
        line: readStatusLine(a, typeof s.sessionId === "string" ? s.sessionId : undefined),
        // Old blocked sessions with no live process are leftovers, not something waiting on you now.
        // A blocked session that is idle is a new terminal nobody has typed in yet: ready, not asking.
        needsYou: s.status === "waiting" || (s.state === "blocked" && s.status !== "idle" && (!!s.pid || Date.now() - s.startedAt < 3 * 86400_000)),
      })) as Session[],
    };
  } catch {
    return { sessions: [], error: "could not parse claude agents --json" };
  }
}

export async function listSessions(cfg: Config): Promise<{ sessions: Session[]; errors: Record<string, string> }> {
  const errors: Record<string, string> = {};
  const lists = await Promise.all(
    cfg.accounts.map(async (a) => {
      const r = await listAccount(a);
      if (r.error) errors[a.id] = r.error;
      return r.sessions;
    }),
  );
  return { sessions: lists.flat(), errors };
}

/** The short id `claude --bg` prints ("backgrounded · 1a2b3c4d ..."), or null. With --resume of a running session it is the copy's id. */
export function startedId(output: string): string | null {
  const ids = [...output.matchAll(/backgrounded · ([A-Za-z0-9._-]{1,80})/g)];
  return ids.length ? ids[ids.length - 1][1] : null;
}

export type Usage = {
  account: string;
  updatedAt: number | null;
  fiveHour: number | null;
  sevenDay: number | null;
  fiveHourResetsAt: number | null;
  sevenDayResetsAt: number | null;
  /** When the limit runs out at the current pace (src/usage-history.ts); null or missing: nothing to say. */
  fiveHourForecast?: Forecast | null;
  sevenDayForecast?: Forecast | null;
};

const num = (s?: string) => (s && s !== "-" && !Number.isNaN(Number(s)) ? Number(s) : null);

/** Reads the file statusline.sh writes: epoch, 5h%, 7d%, 5h reset, 7d reset; "-" is a limit the account does not have (null). Never touches credentials. */
export function readUsage(a: Account): Usage {
  const f = join(accountHome(a), "usage-limits.tsv");
  const u: Usage = { account: a.id, updatedAt: null, fiveHour: null, sevenDay: null, fiveHourResetsAt: null, sevenDayResetsAt: null };
  if (!existsSync(f)) return u;
  let text = "";
  try {
    text = readFileSync(f, "utf8").slice(0, 400);
  } catch {
    return u; // one unreadable file must not stop the others' refresh
  }
  const [at, five, week, fiveReset, weekReset] = text.trim().split("\t");
  u.updatedAt = num(at);
  u.fiveHour = num(five);
  u.sevenDay = num(week);
  u.fiveHourResetsAt = num(fiveReset);
  u.sevenDayResetsAt = num(weekReset);
  const now = Date.now() / 1000;
  if (u.fiveHour != null && u.fiveHourResetsAt && u.fiveHourResetsAt < now) u.fiveHour = 0;
  if (u.sevenDay != null && u.sevenDayResetsAt && u.sevenDayResetsAt < now) u.sevenDay = 0;
  return u;
}

/** The account a request asked for, or the only one there is. Null: there are several and none was chosen. Nothing here ever picks one by how much it was used. */
export function chosenAccount(cfg: Config, id: string | null | undefined): string | null {
  return id || (cfg.accounts.length === 1 ? cfg.accounts[0].id : null);
}

/**
 * Where a background session edits. Claude Code makes a `--bg` session move into a git worktree before
 * its first edit unless the setting `worktree.bgIsolation` is `none`. Sessions here work in the project
 * folder itself unless the project asks for worktrees, so the setting is passed for that one session
 * (`--settings`, inline): no settings file of the project or of Claude is written.
 */
export const isolationArgs = (repo?: Pick<Repo, "rcSpawn"> | null): string[] => (repo?.rcSpawn === "worktree" ? [] : ["--settings", '{"worktree":{"bgIsolation":"none"}}']);

/** The configured project a folder belongs to (the folder itself, or one inside it). The innermost, when one project sits in another. A home folder listed as the chats folder holds only itself: every other folder under it has to pass the folder rules. */
export const repoAt = (cfg: Pick<Config, "repos">, path: string): Repo | undefined => cfg.repos.filter((r) => samePath(path, r.path) || (!samePath(r.path, HOME) && within(r.path, path))).sort((a, b) => b.path.length - a.path.length)[0];

export type BgStart = { repo?: Pick<Repo, "rcSpawn"> | null; name?: string; resume?: string; /** Skip every permission prompt. Only when it was asked for. */ bypass?: boolean; prompt?: string };

/** The argv (after `claude`) for every background session this server starts. */
export function bgArgs(o: BgStart): string[] {
  const args = ["--bg"];
  if (o.resume) args.push("--resume", o.resume);
  if (o.name) args.push("--name", o.name);
  if (o.bypass === true) args.push("--dangerously-skip-permissions");
  args.push(...isolationArgs(o.repo));
  // A prompt that starts with a dash would be read as an option ("--mcp-config=..."): a leading space keeps it text.
  if (o.prompt) args.push(o.prompt.startsWith("-") ? ` ${o.prompt}` : o.prompt);
  return args;
}

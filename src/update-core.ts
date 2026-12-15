// The updater's moving parts: look for a newer commit, check it, build it beside the running version,
// switch to it at the start of a launch, and go back when it does not start. Only builtins are imported:
// src/update-boot.ts runs this before dependencies are known to be installed.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, win32 } from "node:path";
import { WIN, command, moveInto, plainEnv, realSync, samePath, system32, windowsExe } from "./platform";
import type { Source } from "./update-source";

export type Change = { sha: string; subject: string };
export type Ready = { from: string; to: string; changes: Change[]; notes: string[]; at: number; /** The owner pressed Update now: taken even with automatic updates off. */ asked?: boolean };
export type CheckResult = "current" | "ready" | "skipped" | "offline" | "failed";
export type UpdateState = {
  lastCheck?: { at: number; result: CheckResult; message: string };
  /** Built and tested beside the running version; taken at the start of the next launch. */
  ready?: Ready;
  /** Switched to, but not yet seen running. `boots` counts the launches since. */
  pending?: Ready & { boots: number };
  /** How the last switch ended. */
  last?: { from: string; to: string; at: number; result: "updated" | "rolled-back"; changes: Change[]; notes: string[]; reason?: string };
  /** A commit that did not work here. It is not tried again by itself. */
  failed?: { sha: string; at: number; reason: string };
};

export type Place = {
  /** The checkout that runs. */
  root: string;
  /** Command Center's config dir: the state file lives there, and a copy of config.json is used for the health check. */
  configDir: string;
  source: Source;
  bun: string;
};

/** Launches a switched-to version gets before the old one comes back. */
export const MAX_BOOTS = 2;
const STAGE_TIMEOUT = 10 * 60_000;

export const stateFile = (p: Pick<Place, "configDir">) => join(p.configDir, "update.json");
const work = (p: Pick<Place, "root">, ...rest: string[]) => join(p.root, ".update", ...rest);

/** Deletes a folder. On Windows something may still hold a file in it for a moment. */
const drop = (dir: string) => rmSync(dir, { recursive: true, force: true, ...(WIN ? { maxRetries: 8, retryDelay: 150 } : {}) });

export function readState(p: Pick<Place, "configDir">): UpdateState {
  try {
    const s = JSON.parse(readFileSync(stateFile(p), "utf8"));
    return s && typeof s === "object" && !Array.isArray(s) ? s : {};
  } catch {
    return {};
  }
}

export function writeState(p: Pick<Place, "configDir">, s: UpdateState) {
  mkdirSync(p.configDir, { recursive: true, mode: 0o700 });
  const tmp = `${stateFile(p)}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
  moveInto(tmp, stateFile(p));
}

/** One line of printable text: commit subjects and command output end up on the page. */
const clean = (s: string, max = 160) => s.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const lastLines = (s: string) => clean(s.trim().split("\n").filter((l) => l.trim()).slice(-3).join(" | "), 400);

/** Git's own ssh-keygen first: the one of an older Windows 10 cannot check signatures. */
function keygen(): string {
  const path = plainEnv().PATH ?? "";
  const exe = windowsExe("git", path);
  const own = exe ? win32.join(win32.dirname(exe), "..", "usr", "bin", "ssh-keygen.exe") : "";
  if (own && existsSync(own)) return own;
  const windows = system32("OpenSSH\\ssh-keygen.exe");
  return existsSync(windows) ? windows : (windowsExe("ssh-keygen", path) ?? windows);
}

/**
 * Where git is sent for what it must not find. On Windows `/dev/null` and `/bin/false` are folders on the current
 * drive, and any user of the computer may make those and put a program in: there it is a folder of our own, in the
 * private config folder.
 */
export function deadEnds(configDir: string, win = WIN) {
  if (!win) return { hooks: "/dev/null", program: "/bin/false", askpass: "/bin/false", config: "/dev/null", sshKeygen: "ssh-keygen" };
  const dir = win32.join(configDir, "git-none");
  return { hooks: win32.join(dir, "hooks"), program: win32.join(dir, "none.exe"), askpass: "", config: win32.join(dir, "config"), sshKeygen: keygen() };
}

/**
 * git with nothing of the user's or the machine's git settings (an `insteadOf` could send the fetch
 * elsewhere), no hooks, no prompts, and only the transports the source allows. PGP programs are pointed at
 * /bin/false, so only an SSH signature by a pinned key can ever count as good.
 */
export function git(p: Place, args: string[], timeout = 20_000, extraEnv: Record<string, string> = {}): { code: number; out: string; err: string } {
  const no = deadEnds(p.configDir);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(plainEnv())) if (!k.startsWith("GIT_") && !k.startsWith("SSH_")) env[k] = v;
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: no.config, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: no.askpass, LC_ALL: "C" }, extraEnv);
  const c = [
    `core.hooksPath=${no.hooks}`, "core.fsmonitor=false", "core.askPass=", "protocol.allow=never", ...p.source.protocols.map((x) => `protocol.${x}.allow=always`),
    "http.followRedirects=false", "http.sslVerify=true", "credential.helper=", "merge.autoStash=false", "submodule.recurse=false",
    `gpg.program=${no.program}`, `gpg.x509.program=${no.program}`, `gpg.ssh.program=${no.sshKeygen}`, `gpg.ssh.allowedSignersFile=${join(p.root, p.source.signersFile)}`, "gpg.ssh.revocationFile=",
    // Files as they are in the repository (.gitattributes says so too), and paths over 260 characters.
    // With the system settings off, git has to be told to use Windows' own certificates.
    ...(WIN ? ["core.autocrlf=false", "core.longpaths=true", "http.sslBackend=schannel"] : []),
  ].flatMap((x) => ["-c", x]);
  if (WIN) {
    mkdirSync(no.hooks, { recursive: true });
    writeFileSync(no.config, "");
  }
  let exe: string[];
  try {
    exe = command(["git"], env.PATH);
  } catch (e) {
    return { code: 127, out: "", err: (e as Error).message };
  }
  const r = Bun.spawnSync([...exe, ...c, "-C", p.root, ...args], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout });
  return { code: r.exitCode ?? 124, out: r.stdout.toString(), err: r.stderr.toString() };
}

const head = (p: Place) => git(p, ["rev-parse", "--verify", "HEAD"]).out.trim();
/** Changes to files git tracks. Files it does not know are left alone, and a fast-forward never writes over them. */
const dirty = (p: Place) => git(p, ["status", "--porcelain", "--untracked-files=no"]);
const isAncestor = (p: Place, a: string, b: string) => git(p, ["merge-base", "--is-ancestor", a, b]).code === 0;

/** The keys in the installed signers file, comments aside. */
export function signers(p: Place): string[] {
  try {
    return readFileSync(join(p.root, p.source.signersFile), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  } catch {
    return [];
  }
}

/** Why the updater has nothing to do on this copy, or null: the maintainer has not filled in update-source.ts and update-signers. */
export function notSetUp(p: Place): string | null {
  if (/\/OWNER\//.test(p.source.url)) return "This copy has no update address yet, so it does not look for updates.";
  if (!p.source.protocols.some((x) => p.source.url.startsWith(`${x}://`))) return "The update address is not an https address, so it is not used.";
  if (p.source.requireSigned && !signers(p).length) return "This copy has no key to check updates with, so it does not look for updates.";
  return null;
}

/** Why this checkout cannot be updated as it stands, or null. Nothing is changed to make it possible. */
export function blocked(p: Place): string | null {
  if (!existsSync(join(p.root, ".git"))) return "This copy is not a git checkout, so it cannot update itself.";
  const top = git(p, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return `git cannot read this checkout: ${lastLines(top.err)}`;
  if (!samePath(realSync(top.out.trim()), realSync(p.root))) return "This copy sits inside another git repository, so it cannot update itself.";
  const branch = git(p, ["symbolic-ref", "--quiet", "--short", "HEAD"]).out.trim();
  if (branch !== p.source.branch) return `This copy is on ${branch ? `the branch ${clean(branch, 60)}` : "no branch"}, not ${p.source.branch}, so it was left alone.`;
  const d = dirty(p);
  if (d.code !== 0) return `git cannot read this checkout: ${lastLines(d.err)}`;
  if (d.out.trim()) return "Files in the Command Center folder were changed on this computer, so it was left alone. Commit or undo the changes to get updates.";
  return null;
}

/** Null when the commit may run here: signed, by SSH key, by a key in the installed signers file. */
export function signatureProblem(p: Place, sha: string): string | null {
  if (!p.source.requireSigned) return null;
  // %G? is G only for a good signature by a listed key; U is a good signature by a key nobody listed.
  const [verdict, key] = git(p, ["log", "-1", "--format=%G?%n%GF", sha]).out.trim().split("\n");
  if (verdict === "G" && key?.startsWith("SHA256:")) return null;
  return verdict === "N" || !verdict ? "The newest version is not signed, so it was not installed." : "The newest version is not signed with the key this copy trusts, so it was not installed.";
}

export type Found = { result: CheckResult; message: string; to?: string };

/** Looks at the official branch. Downloads commits into .git and changes nothing else. `again` also takes a version that failed before. */
export function check(p: Place, again = false): Found & { changes?: Change[]; notes?: string[]; from?: string } {
  const no = notSetUp(p) ?? blocked(p);
  if (no) return { result: "skipped", message: no };
  const ref = "refs/command-center/update";
  const f = git(p, ["-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=15", "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-maintenance", p.source.url, `+refs/heads/${p.source.branch}:${ref}`], 45_000);
  if (f.code !== 0) return { result: "offline", message: `Could not reach ${new URL(p.source.url).host || "the update address"}. This version keeps running.` };
  const from = head(p);
  const to = git(p, ["rev-parse", "--verify", `${ref}^{commit}`]).out.trim();
  if (!/^[0-9a-f]{40,64}$/.test(from) || !/^[0-9a-f]{40,64}$/.test(to)) return { result: "failed", message: "git gave an answer that is not a commit." };
  if (from === to) return { result: "current", message: "This is the newest version." };
  if (isAncestor(p, to, from)) return { result: "current", message: "This copy is newer than the official version." };
  if (!isAncestor(p, from, to)) return { result: "skipped", message: "This copy has commits that are not in the official version, so it was left alone." };
  const bad = signatureProblem(p, to);
  if (bad) return { result: "failed", message: bad, to };
  const failed = readState(p).failed;
  if (!again && failed?.sha === to) return { result: "skipped", message: `The newest version did not work here (${failed.reason}). It is tried again when there is a newer one, or when you press Update now.`, to };
  const changes = git(p, ["log", "--format=%h%x09%s", "-n", "30", `${from}..${to}`]).out.split("\n").filter(Boolean).map((l) => ({ sha: clean(l.split("\t")[0], 16), subject: clean(l.slice(l.indexOf("\t") + 1)) }));
  const files = git(p, ["diff", "--name-only", from, to]).out.split("\n");
  const notes = [
    ...(files.some((x) => x.startsWith("android/")) ? ["The Android app changed: build it again (cd android && ./gradlew assembleRelease) and the phone will offer it."] : []),
    ...(!WIN && files.some((x) => x === "desktop/package.json" || x === "desktop/bun.lock") ? ["The desktop app needs a newer Electron: run bash scripts/install-desktop.sh."] : []),
    ...(!WIN && files.some((x) => x.startsWith("systemd/")) ? ["The service files changed: run bash scripts/install-services.sh."] : []),
    ...(WIN && files.some((x) => x.startsWith("src/win/") || x === "scripts/win.ts") ? ["The part that keeps Command Center running changed: it is used after you sign out and in again."] : []),
  ];
  return { result: "ready", message: "A newer version is there.", from, to, changes, notes };
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

/**
 * Puts the commit in `.update/stage` and starts it there in demo mode: its own startup installs its
 * dependencies (frozen lockfile) and builds its page, and it has to answer. Demo mode runs no `claude`,
 * and it gets a config dir of its own with a copy of config.json, never the token or the real folder.
 */
export async function stage(p: Place, to: string, timeout = STAGE_TIMEOUT): Promise<{ ok: true } | { ok: false; reason: string }> {
  const dir = work(p, "stage");
  const conf = work(p, "check");
  for (const d of [dir, conf, work(p, "index")]) drop(d);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(conf, { recursive: true, mode: 0o700 });
  const index = { GIT_INDEX_FILE: work(p, "index") };
  const tree = git(p, ["read-tree", to], 60_000, index);
  const files = tree.code === 0 ? git(p, ["checkout-index", "--all", "--force", `--prefix=${dir}/`], 120_000, index) : tree;
  rmSync(work(p, "index"), { force: true });
  if (files.code !== 0) return { ok: false, reason: `its files could not be unpacked: ${lastLines(files.err)}` };

  let mine: Record<string, unknown> = {};
  try {
    mine = JSON.parse(readFileSync(join(p.configDir, "config.json"), "utf8"));
  } catch {}
  const [port, hookPort] = [await freePort(), await freePort()];
  writeFileSync(join(conf, "config.json"), JSON.stringify({ ...mine, port, hookPort, bind: "127.0.0.1", allowedNets: ["127.0.0.0/8"], allowedHosts: [], updates: { enabled: false } }), { mode: 0o600 });
  const keep = ["PATH", "HOME", "LANG", "TMPDIR", "http_proxy", "https_proxy", "no_proxy", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS"];
  // Windows programs do not start without knowing where Windows and the owner's folders are.
  if (WIN) keep.push("SystemRoot", "SystemDrive", "windir", "ComSpec", "PATHEXT", "USERPROFILE", "USERNAME", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "TEMP", "TMP");
  const has = plainEnv();
  const env = Object.fromEntries(keep.flatMap((k) => (has[k] ? [[k, has[k]]] : [])));
  const log = join(conf, "log");
  // Its own process group, so a build that hangs can be ended with everything it started.
  const proc = Bun.spawn([p.bun, "src/server.ts"], { cwd: dir, env: { ...env, COMMAND_CENTER_DEMO: "1", COMMAND_CENTER_DIR: conf }, stdin: "ignore", stdout: Bun.file(log), stderr: Bun.file(`${log}.err`), detached: !WIN, windowsHide: true } as Parameters<typeof Bun.spawn>[1]);
  const said = () => [log, `${log}.err`].map((f) => (existsSync(f) ? readFileSync(f, "utf8") : "")).join("\n");
  let exited = false;
  void proc.exited.then(() => (exited = true));
  const until = Date.now() + timeout;
  let reason = "it did not start in time";
  let ok = false;
  try {
    while (Date.now() < until) {
      if (exited) {
        const step = /startup: (.+) failed/.exec(said())?.[1];
        reason = `${step ? `${step} failed` : "it stopped at startup"}: ${lastLines(said())}`;
        break;
      }
      ok = await answers(port, conf);
      if (ok) break;
      await Bun.sleep(300);
    }
  } finally {
    for (const sig of ["SIGTERM", "SIGKILL"] as const) {
      try {
        if (WIN) {
          // Once, and only while it runs: its number may belong to another program right after.
          if (!exited && sig === "SIGTERM") Bun.spawnSync([system32("taskkill.exe"), "/T", "/F", "/PID", String(proc.pid)], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
        } else process.kill(-proc.pid, sig);
      } catch {}
      if (sig === "SIGTERM") await Promise.race([proc.exited, Bun.sleep(2_000)]);
    }
    drop(conf);
  }
  return ok ? { ok } : { ok, reason };
}

/** The staged server serves its page and its state, and refuses a request without the token. */
async function answers(port: number, conf: string): Promise<boolean> {
  try {
    const token = readFileSync(join(conf, "token"), "utf8").trim();
    const at = `http://127.0.0.1:${port}`;
    const auth = { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3_000) };
    const [page, state, out] = await Promise.all([fetch(`${at}/`, auth), fetch(`${at}/api/state`, auth), fetch(`${at}/api/state`, { signal: AbortSignal.timeout(3_000) })]);
    return page.status === 200 && (await page.text()).includes('id="root"') && state.status === 200 && Array.isArray(((await state.json()) as { sessions?: unknown }).sessions) && out.status === 401;
  } catch {
    return false;
  }
}

/** What moves with a version besides its tracked files. */
const BUILT = ["node_modules", "web/dist"];

function swapIn(p: Place, fromDir: string, asideDir: string | null) {
  for (const b of BUILT) {
    const next = join(fromDir, b);
    if (!existsSync(next)) continue;
    const here = join(p.root, b);
    if (existsSync(here)) {
      if (asideDir) {
        mkdirSync(join(asideDir, b, ".."), { recursive: true });
        drop(join(asideDir, b));
        moveInto(here, join(asideDir, b), 12);
      } else drop(here);
    }
    mkdirSync(join(here, ".."), { recursive: true });
    moveInto(next, here, 12);
  }
}

/** Switches to the version that is ready. Runs before the server starts, never under a running one. */
export function apply(p: Place): string {
  const s = readState(p);
  const r = s.ready;
  if (!r) return "nothing is ready";
  delete s.ready;
  const refuse = (message: string) => {
    writeState(p, { ...s, lastCheck: { at: Date.now(), result: "skipped", message } });
    return message;
  };
  const no = notSetUp(p) ?? blocked(p) ?? (head(p) !== r.from ? "This copy moved on since the update was prepared, so the update was dropped." : null) ?? signatureProblem(p, r.to);
  if (no) return refuse(no);
  if (!BUILT.every((b) => existsSync(work(p, "stage", b)))) return refuse("The prepared update is incomplete, so it was dropped.");
  // Written first: whatever interrupts the switch, the next launch knows where it was going and where it came from.
  writeState(p, { ...s, pending: { ...r, boots: 1 } });
  const m = git(p, ["merge", "--ff-only", "--no-overwrite-ignore", "--quiet", r.to], 60_000);
  if (m.code !== 0) {
    const reason = `git could not move to it: ${lastLines(m.err)}`;
    writeState(p, { ...s, failed: { sha: r.to, at: Date.now(), reason }, last: { ...r, at: Date.now(), result: "rolled-back", reason } });
    return reason;
  }
  try {
    swapIn(p, work(p, "stage"), work(p, "prev"));
  } catch (e) {
    return rollback(p, `its files could not be moved into place: ${clean(String(e))}`);
  }
  return `updated to ${r.to.slice(0, 9)}`;
}

/**
 * Goes back to the version before the last switch. `git reset --keep` undoes only the fast-forward this
 * updater made, and itself refuses to touch a file that was changed since.
 */
export function rollback(p: Place, why: string): string {
  const s = readState(p);
  const r = s.pending;
  if (!r) return "nothing to go back from";
  const reason = clean(why, 400);
  delete s.pending;
  const at = head(p);
  let said = reason;
  if (at !== r.from) {
    const k = at === r.to && !dirty(p).out.trim() ? git(p, ["reset", "--keep", "--quiet", r.from], 60_000) : { code: 1, err: "files were changed since" };
    if (k.code !== 0) said = `${reason}. It could not go back by itself (${lastLines(k.err)}). In the Command Center folder run: git reset --keep ${r.from}`;
    else swapIn(p, work(p, "prev"), null);
  } else swapIn(p, work(p, "prev"), null);
  const { boots: _boots, ...info } = r;
  writeState(p, { ...s, lastCheck: { at: Date.now(), result: "failed", message: "The newest version did not work here." }, failed: { sha: r.to, at: Date.now(), reason }, last: { ...info, at: Date.now(), result: "rolled-back", reason: said } });
  return said;
}

/** The owner's switch, read from the file: this runs before the server does. */
function enabled(p: Pick<Place, "configDir">): boolean {
  try {
    return JSON.parse(readFileSync(join(p.configDir, "config.json"), "utf8")).updates?.enabled !== false;
  } catch (e) {
    // No settings file yet: the default, on. One that cannot be read may say off, so it counts as off.
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** The start of every launch: finish or undo a switch, or make the one that is ready. Returns what happened, for the log. */
export function boot(p: Place): string | null {
  const s = readState(p);
  if (s.pending) {
    if (s.pending.boots >= MAX_BOOTS) return `went back to ${s.pending.from.slice(0, 9)}: ${rollback(p, "it did not stay up after the update")}`;
    writeState(p, { ...s, pending: { ...s.pending, boots: s.pending.boots + 1 } });
    return null;
  }
  if (!s.ready) return null;
  if (!s.ready.asked && !enabled(p)) {
    delete s.ready;
    writeState(p, { ...s, lastCheck: { at: Date.now(), result: "skipped", message: "Automatic updates are off. Press Update now for the newest version." } });
    return "dropped the prepared update: automatic updates are off";
  }
  return apply(p);
}

/** The new version is up: keep it, and clear what was kept for going back. */
export function confirm(p: Place): boolean {
  const s = readState(p);
  if (!s.pending) return false;
  const { boots: _boots, ...info } = s.pending;
  delete s.pending;
  // Interrupted before git moved: this is still the old version, so there is nothing to confirm.
  if (head(p) !== info.to) return writeState(p, s), false;
  delete s.failed;
  writeState(p, { ...s, lastCheck: { at: Date.now(), result: "current", message: "This is the newest version." }, last: { ...info, at: Date.now(), result: "updated" } });
  drop(work(p));
  return true;
}

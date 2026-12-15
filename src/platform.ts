// What differs between Linux and native Windows, in one place. Only builtins are imported: the updater and the
// start scripts use this before packages are installed. The rules take `win` as an argument, so the Windows ones
// are tested on any system (src/platform.test.ts).
import { constants, existsSync, lstatSync, realpathSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { deviceName } from "./names";

export const WIN = process.platform === "win32";
export const HOME = homedir();
const pathOf = (win: boolean) => (win ? win32 : posix);

// ---------- paths ----------

/**
 * Why a path as typed may not be used on Windows, or null. Only plain drive paths (`C:\x`) and relative ones pass:
 * no network shares (Windows would sign in to them), no device paths, no path relative to a drive's own current
 * folder (`C:x`), no second colon (an alternate data stream), and no names Windows reads as another one
 * (`x.`, `x `, `nul`).
 */
export function windowsPathProblem(input: string): string | null {
  const p = input.replace(/\//g, "\\");
  if (p.startsWith("\\\\")) return "Network folders cannot be used here.";
  if (p.startsWith("\\")) return "Start the path with a drive, like C:\\.";
  const drive = /^[A-Za-z]:/.test(p);
  if (drive && p[2] !== "\\") return "Start the path with a drive and a backslash, like C:\\.";
  const parts = p.slice(drive ? 3 : 0).split("\\").filter(Boolean);
  for (const part of parts) {
    if (part === "." || part === "..") continue;
    if (/[<>:"|?*\u0000-\u001f]/.test(part)) return "That folder name has a character Windows does not allow.";
    if (/[. ]$/.test(part)) return "A folder name cannot end with a dot or a space.";
    if (deviceName(part)) return `Windows keeps the name ${part} for itself.`;
  }
  return null;
}

/** How Windows compares names: without case, one character at a time ("\u00df" is not "SS" there). */
const fold = (p: string, win: boolean) => (win ? p.replace(/[^\u0000-\u0060]/g, (c) => (c.toUpperCase().length === 1 ? c.toUpperCase() : c)) : p);
export const samePath = (a: string, b: string, win = WIN) => fold(a, win) === fold(b, win);
/** True when `p` is `root` or inside it. Both must be real paths already (links followed). */
export function within(root: string, p: string, win = WIN): boolean {
  const sep = pathOf(win).sep;
  const r = fold(root, win), q = fold(p, win);
  return q === r || q.startsWith(r.endsWith(sep) ? r : r + sep);
}
/** An absolute path of this system, as Claude Code writes it into a conversation. */
export const isFullPath = (p: string, win = WIN) => (win ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith("/"));

/** The real path: links and junctions followed, and on Windows short names (`PROGRA~1`) written out. */
export const realSync = (p: string) => (WIN ? realpathSync.native(p) : realpathSync(p));

/**
 * The spellings of a folder under which Claude Code may keep it in `.claude.json`. On Windows both kinds of
 * slash have been seen, so both are read and both are written.
 */
export const projectKeys = (path: string, win = WIN) => (win ? [path.replace(/\\/g, "/"), path.replace(/\//g, "\\")] : [path]);

// ---------- files ----------

/**
 * Puts a finished file or folder in its place. On Windows a virus scanner or a reader can hold the old one for a
 * moment, so a refusal is tried again before it counts: for under a second, or longer with more `tries` (nothing else
 * runs meanwhile).
 */
export function moveInto(from: string, to: string, tries = 6, win = WIN, rename: (a: string, b: string) => void = renameSync, wait: (ms: number) => void = Bun.sleepSync) {
  for (let i = 0; ; i++) {
    try {
      return rename(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (!win || i >= tries || !["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes(code)) throw e;
      wait(Math.min(25 * 2 ** i, 1000));
    }
  }
}

/**
 * The flags to read a file that must not be a link. Windows has no flag for that, so there the file is looked at
 * first; its folder has been resolved and checked by the caller either way.
 */
export function readNoLink(path: string): number {
  if (WIN && lstatSync(path).isSymbolicLink()) throw new Error("a link");
  return constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
}

// ---------- programs ----------

/** A copy of the environment. Windows does not care about the case of a name but a copy does, so `Path` becomes `PATH`. */
export function plainEnv(from: Record<string, string | undefined> = process.env, win = WIN): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) if (v !== undefined) env[win && k.toUpperCase() === "PATH" ? "PATH" : k] = v;
  return env;
}

/** PATH with the folder Claude Code installs itself into in front. */
export function withLocalBin(path: string | undefined, home = (WIN ? null : process.env.HOME) ?? HOME, win = WIN) {
  const p = pathOf(win);
  return [p.join(home, ".local", "bin"), ...(path ? [path] : win ? [] : ["/usr/bin:/bin"])].join(p.delimiter);
}

/**
 * The full path of a program on Windows: a real `.exe` from an absolute folder on PATH. Never a `.cmd` or `.bat`
 * (cmd.exe would read the arguments again, and a prompt or a file name in them could run something) and never
 * one from the current folder, which can be a cloned project.
 */
export function windowsExe(name: string, path: string, isFile: (p: string) => boolean = (p) => existsSync(p) && statSync(p).isFile()): string | null {
  if (!/^[A-Za-z0-9._+-]+$/.test(name)) return null;
  const file = /\.exe$/i.test(name) ? name : `${name}.exe`;
  for (const dir of path.split(";").map((d) => d.trim().replace(/^"(.*)"$/, "$1"))) {
    if (!/^[A-Za-z]:[\\/]/.test(dir)) continue;
    const at = win32.join(dir, file);
    if (isFile(at)) return at;
  }
  return null;
}

/** The command as it can be started here. On Linux it stays as it is; on Windows the program becomes a full path. */
export function command(argv: string[], path: string = plainEnv().PATH ?? "", win = WIN, find = windowsExe): string[] {
  const [name, ...rest] = argv;
  if (!win || /[\\/]/.test(name)) return argv;
  const at = find(name, path);
  if (!at) throw new Error(`${name}.exe was not found on PATH. Command Center starts only .exe programs, so a version installed as ${name}.cmd (with npm) does not count.`);
  return [at, ...rest];
}

/** A program that comes with Windows, by its full path. */
export const system32 = (file: string) => win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", file);
export const powershellExe = () => win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

/**
 * The environment for a powershell.exe. One that comes from PowerShell 7 names that one's modules, with which Windows
 * PowerShell cannot load its own; without the name it finds them.
 */
export const powershellEnv = (from: Record<string, string | undefined> = process.env) => Object.fromEntries(Object.entries(plainEnv(from)).filter(([k]) => k.toUpperCase() !== "PSMODULEPATH"));
/** A script as `-EncodedCommand` takes it, so no shell reads anything in it on the way. */
export const powershellCommand = (script: string) => [powershellExe(), "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];

/** The owner's shell for a plain terminal: a bash login shell, or PowerShell (7 when it is there). */
export function shellCommand(win = WIN, path: string = plainEnv().PATH ?? "", find = windowsExe): string[] {
  return win ? [find("pwsh", path) ?? powershellExe(), "-NoLogo"] : ["bash", "-l"];
}

/** Started by the service (systemd, or src/win/supervisor.ts on Windows), which starts it again when it stops. */
export const supervised = () => process.env.COMMAND_CENTER_SUPERVISED === "1";

type Pty = { terminal?: { close(): void }; kill(): void };
/**
 * Ends a program that runs in a terminal of ours. Before Windows 11 24H2 closing the terminal waits for a program
 * that still runs, so there the program goes first.
 */
export function endPty(proc: Pty | undefined, win = WIN) {
  for (const step of win ? ["kill", "close"] : ["close", "kill"])
    try {
      if (step === "kill") proc?.kill();
      else proc?.terminal?.close();
    } catch {}
}

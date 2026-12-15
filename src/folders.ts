import { type Dirent, existsSync, readFileSync } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, resolve, sep, win32 } from "node:path";
import { type Config, CONFIG_DIR, accountHome } from "./config";
import { deviceName } from "./names";
import { HOME, WIN, projectKeys, realSync, samePath, windowsPathProblem, within } from "./platform";

/**
 * Folders the page may browse and start a terminal in: the owner's home folder and what is under
 * it, links resolved, minus the places that hold sign-ins and keys. Every path the page sends goes
 * through `safeFolder()`. Nothing here opens a file other than an account's `.claude.json`, and
 * that only to read one trust flag.
 */

/** Under the home folder, never listed and never started in. */
const DENIED = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".password-store",
  ".pki",
  ".mozilla",
  ".thunderbird",
  ".local/share/keyrings",
  ".config/command-center",
  ".config/sops",
  ".config/age",
  ".config/git",
  ".config/hub",
  ".config/gh",
  ".config/gcloud",
  ".config/op",
  ".config/rclone",
  ".config/google-chrome",
  ".config/chromium",
  ".config/BraveSoftware",
  ".config/microsoft-edge",
  ".config/vivaldi",
  ".config/Bitwarden",
  ".config/1Password",
  ".config/Signal",
  ".config/systemd",
  ".config/autostart",
  ".local/bin",
  ".terraform.d",
  ".gem",
  ".cargo",
  ".npm",
  ".minikube",
  ".vault-token",
  ".android",
  "snap/firefox",
  "snap/chromium",
];
/**
 * On Windows also: all of AppData (browser profiles, gh, cloud tools, password stores, Windows' own sign-ins, and the
 * Startup folder), OneDrive's vault, and where programs the owner runs by name sit.
 */
const DENIED_WINDOWS = ["AppData", "Application Data", "Local Settings", "OneDrive\\Personal Vault", ".bun", ".dotnet", ".nuget", "scoop", "Documents\\WindowsPowerShell", "Documents\\PowerShell", "OneDrive\\Documents\\WindowsPowerShell", "OneDrive\\Documents\\PowerShell"];
/** A folder with one of these names is refused wherever it is. */
const DENIED_NAMES = new Set([".ssh", ".gnupg", ".git", "secrets", ".secrets"]);
export const MAX_ENTRIES = 400;

export type Guard = { home: string; denied: string[] };
export type Refusal = { error: string; status: 400 | 403 | 404 };

const real = (p: string) => {
  try {
    return realSync(p);
  } catch {
    return resolve(p);
  }
};

/** The home folder and the refused folders, links resolved. `extra` adds more (the config dir, each account's dir). */
export function guardFor(home: string, extra: string[] = [], win = WIN): Guard {
  const h = real(home);
  const list = win ? [...DENIED, ...DENIED_WINDOWS] : DENIED;
  return { home: h, denied: [...new Set([...list.map((d) => real(win ? win32.join(h, d) : join(h, d))), ...extra.map(real)])] };
}

export const guardOf = (cfg: Config): Guard => guardFor(HOME, [CONFIG_DIR, ...cfg.accounts.map(accountHome)]);

/** Why a real path is off limits, or null when it is fine. */
export function refusal(path: string, g: Guard, win = WIN): Refusal | null {
  if (!within(g.home, path, win)) return { error: "That folder is outside your home folder.", status: 403 };
  const parts = path.slice(g.home.length).split(win ? "\\" : sep).filter(Boolean);
  // Every Claude login folder, whatever it is called: ~/.claude, ~/.claude-work, ...
  // PowerShell runs what is in these at each start, and Documents can have been moved (OneDrive, another name).
  if (win && (parts.some((x) => /^windowspowershell$/i.test(x)) || parts.some((x, i) => /^powershell$/i.test(x) && /^documents$/i.test(parts[i - 1] ?? "")))) return { error: "That folder holds sign-ins or keys, so it is off limits here.", status: 403 };
  if (/^\.claude/i.test(parts[0] ?? "") || parts.some((x) => DENIED_NAMES.has(win ? x.toLowerCase() : x)) || g.denied.some((d) => within(d, path, win))) return { error: "That folder holds sign-ins or keys, so it is off limits here.", status: 403 };
  return null;
}

/**
 * The real path of a folder the page named (`~`, `~/x`, an absolute path, or a path under home),
 * or why not. Links are resolved before anything is checked, so `..` and a link pointing out of
 * the home folder end up refused like any other outside path.
 */
export async function safeFolder(input: string, g: Guard): Promise<{ path: string } | Refusal> {
  if (!input || input.length > 1024 || /[\u0000-\u001f\u007f]/.test(input)) return { error: "That is not a folder path.", status: 400 };
  const odd = WIN ? windowsPathProblem(input) : null;
  if (odd) return { error: odd, status: 400 };
  const typed = resolve(input === "~" ? g.home : input.startsWith("~/") || (WIN && input.startsWith("~\\")) ? join(g.home, input.slice(2)) : isAbsolute(input) ? input : join(g.home, input));
  let path: string;
  try {
    path = WIN ? realSync(typed) : await realpath(typed);
  } catch {
    // Outside the home folder the answer is the same whether or not the folder exists.
    return within(g.home, typed) ? { error: "That folder does not exist.", status: 404 } : { error: "That folder is outside your home folder.", status: 403 };
  }
  const no = refusal(path, g);
  if (no) return no;
  try {
    if (!(await stat(path)).isDirectory()) return { error: "That is a file, not a folder.", status: 400 };
  } catch {
    return { error: "That folder does not exist.", status: 404 };
  }
  return { path };
}

export type FolderEntry = { name: string; git: boolean };

/** The folders inside a checked folder: names only, never files, never one that `safeFolder()` would refuse. */
export async function listFolder(path: string, g: Guard, hidden = false): Promise<{ dirs: FolderEntry[]; truncated: boolean }> {
  let entries: Dirent[];
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return { dirs: [], truncated: false };
  }
  const names = entries
    .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && (hidden || !e.name.startsWith(".")) && e.name.length <= 255 && !/[\u0000-\u001f\u007f]/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const dirs: FolderEntry[] = [];
  let truncated = false;
  for (const e of names) {
    if (dirs.length >= MAX_ENTRIES) {
      truncated = true;
      break;
    }
    let target = join(path, e.name);
    if (e.isSymbolicLink()) {
      // A link is shown only when it leads to a folder that is itself allowed.
      try {
        target = await realpath(target);
        if (!(await stat(target)).isDirectory()) continue;
      } catch {
        continue;
      }
    }
    if (refusal(target, g)) continue;
    dirs.push({ name: e.name, git: existsSync(join(target, ".git")) });
  }
  return { dirs, truncated };
}

/** The path as the owner would say it: `~/code/x`. */
export const tilde = (path: string, home: string) => (samePath(path, home) ? "~" : within(home, path) ? `~${path.slice(home.length)}` : path);

/** The folder and each folder above it, up to the home folder, for the picker's trail. */
export function crumbs(path: string, home: string): { name: string; path: string }[] {
  const out = [{ name: "Home", path: home }];
  let at = home;
  for (const part of path.slice(home.length).split(sep).filter(Boolean)) {
    at = join(at, part);
    out.push({ name: part, path: at });
  }
  return out;
}

/**
 * Whether an account already lets Claude work in a folder: the folder or one above it carries
 * `hasTrustDialogAccepted` in that account's `.claude.json`. `no-file`: the account never signed in.
 */
export function trustState(file: string, path: string): "trusted" | "untrusted" | "no-file" {
  if (!existsSync(file)) return "no-file";
  let projects: Record<string, { hasTrustDialogAccepted?: unknown }> = {};
  try {
    projects = (JSON.parse(readFileSync(file, "utf8")) as { projects?: typeof projects }).projects ?? {};
  } catch {
    return "untrusted";
  }
  for (let at = path; ; ) {
    if (projectKeys(at).some((k) => projects[k]?.hasTrustDialogAccepted === true)) return "trusted";
    // Claude Code does not let a repository inherit the yes of a folder above it.
    if (existsSync(join(at, ".git", "HEAD"))) return "untrusted";
    const up = resolve(at, "..");
    if (up === at) return "untrusted";
    at = up;
  }
}

/**
 * A folder a conversation or a session names, right before Claude starts in it: links resolved, then either in a
 * configured project or past the same rules as the folder picker.
 */
export async function startFolder(cfg: Config, folder: string): Promise<{ path: string } | Refusal> {
  const path = WIN && windowsPathProblem(folder) ? null : await realpath(folder).catch(() => null);
  if (!path) return { error: `The folder ${folder} is gone.`, status: 404 };
  return cfg.repos.some((r) => samePath(path, r.path) || (!samePath(r.path, HOME) && within(r.path, path))) ? { path } : safeFolder(path, guardOf(cfg));
}

/** The folder name Claude Code keeps a folder's conversations under: every other character a dash. */
export const slugOf = (path: string) => path.replace(/[^A-Za-z0-9]/g, "-");

/**
 * The name a folder gets as a project: its own, made safe for an id, a systemd unit and a file name. When
 * that is taken, the folder above it goes in front ("work-site"), then a number.
 */
export function projectName(path: string, taken: string[]): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);
  const parts = path.split(sep).filter(Boolean);
  const plain = clean(parts.at(-1) ?? "") || "project";
  const own = deviceName(plain) ? `project-${plain}` : plain;
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const free = (n: string) => !used.has(n.toLowerCase());
  if (free(own)) return own;
  const above = clean(`${parts.at(-2) ?? ""}-${own}`);
  if (above && free(above)) return above;
  for (let i = 2; ; i++) if (free(`${own}-${i}`)) return `${own}-${i}`;
}

const SKIP = new Set(["node_modules", "vendor", "target", "dist", "build", "Library", "snap"]);

/**
 * Git repositories under the home folder, to offer when the first projects are added: folder names only,
 * at most three levels down, no hidden folders, no links, nothing `safeFolder()` would refuse, and not
 * the inside of a repository. Stops at `most` found or `looks` folders read.
 */
export async function findRepos(g: Guard, most = 40, looks = 1500): Promise<string[]> {
  const found: string[] = [];
  let level = [g.home];
  for (let depth = 0; depth < 3 && level.length; depth++) {
    const next: string[] = [];
    for (const at of level) {
      if (looks-- <= 0 || found.length >= most) return found.slice(0, most);
      let entries: Dirent[];
      try {
        entries = await readdir(at, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || SKIP.has(e.name) || /[\u0000-\u001f\u007f]/.test(e.name)) continue;
        const path = join(at, e.name);
        if (refusal(path, g)) continue;
        if (existsSync(join(path, ".git"))) found.push(path);
        else next.push(path);
      }
    }
    level = next;
  }
  return found.slice(0, most);
}

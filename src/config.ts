import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHmac, randomBytes } from "node:crypto";
import { HOME, WIN, moveInto } from "./platform";
import { lockDown } from "./win/acl";

export type Account = {
  id: string;
  label: string;
  /** null = default account (CLAUDE_CONFIG_DIR stays unset, config in ~/.claude.json). */
  configDir: string | null;
  color?: string;
};

export type Repo = {
  name: string;
  path: string;
  account: string;
  remoteControl: boolean;
  /**
   * Where Claude edits: `same-dir` (the default, also when unset) is the project folder itself, `worktree`
   * gives each session a git worktree of its own. bin/cc-rc passes it to Remote Control's `--spawn`, and
   * `isolationArgs()` in src/claude.ts applies the same choice to background sessions.
   */
  rcSpawn?: "same-dir" | "worktree";
  /** Identity colour as #rrggbb. Unset: the page picks one from the name. */
  color?: string;
  /** How strongly the repo colour washes its terminals. Unset means subtle. */
  tint?: Tint;
  /** Set by the server on the chats folder (`chats.repo`); never stored. */
  chat?: boolean;
  /** Logo file inside the repo, relative to its path. Unset: an uploaded logo, then common logo files, are tried (src/logos.ts). */
  logo?: string;
};

export const TINTS = ["off", "subtle", "strong"] as const;
export type Tint = (typeof TINTS)[number];

/**
 * The main chat: one long-lived background session named `conductor` that the page keeps one
 * click away. Off until it is switched on in Settings: it uses the account's limits for as long as it
 * runs. `account` null means the only account there is; with several, one has to be chosen.
 * `bypass` starts it without permission prompts.
 */
export type ConductorConfig = { enabled: boolean; account: string | null; dir: string; bypass: boolean };

/** Updates from the project's main branch (src/update.ts). Where they come from is in src/update-source.ts, not here. */
export type UpdatesConfig = { enabled: boolean };

/**
 * Chats: general conversations that belong to no code project. They are sessions started in one
 * configured repo entry (`repo`, by name), which the page lists under Chats instead of Projects.
 * `starters` are the one-click openers: each starts a chat and types its text for you to finish;
 * nothing is sent until you press Enter.
 */
export type ChatStarter = { label: string; prompt: string; name?: string };
export type ChatsConfig = { repo: string; starters: ChatStarter[] };

export type GhProject = { owner: string; number: number; label: string };

export type Config = {
  port: number;
  hookPort: number;
  reposRoot: string;
  allowedHosts: string[];
  /** Interface to listen on. 0.0.0.0 = all, filtered by allowedNets. */
  bind: string;
  /** Source networks allowed to connect (IPv4 CIDR). */
  allowedNets: string[];
  accounts: Account[];
  repos: Repo[];
  githubProjects: GhProject[];
  /** Optional cross-project queue used by the `hub` CLI: a GitHub Project plus a repo for non-code issues. */
  hub: HubConfig;
  conductor: ConductorConfig;
  chats: ChatsConfig;
  updates: UpdatesConfig;
  /** The Android APK the phone app updates itself from. Unset: the release build under `android/`. */
  androidApk?: string | null;
};

export const CONFIG_DIR = process.env.COMMAND_CENTER_DIR ?? join(HOME, ".config", "command-center");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");
const TOKEN_FILE = join(CONFIG_DIR, "token");

export const expand = (p: string) => (p.startsWith("~/") || (WIN && p.startsWith("~\\")) ? join(HOME, p.slice(2)) : p);

/** The config folder, readable by the owner only: mode 0700, and on Windows an access list, set when it is made and once per start. */
let locked = false;
function configDir() {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  if (!WIN || locked) return;
  const why = lockDown(CONFIG_DIR, ["token", "config.json"]);
  if (why) throw new Error(`The folder ${CONFIG_DIR} could not be made private, so Command Center does not start: ${why}`);
  locked = true;
}

export type HubConfig = { owner: string; project: number; repo: string } | null;

function defaults(): Config {
  return {
    port: 8420,
    hookPort: 8421,
    reposRoot: join(HOME, "code"),
    allowedHosts: [],
    bind: "127.0.0.1",
    allowedNets: ["127.0.0.0/8"],
    accounts: [{ id: "main", label: "Main", configDir: null, color: "#6aa5ff" }],
    repos: [],
    githubProjects: [],
    hub: null,
    conductor: { enabled: false, account: null, dir: "~/conductor", bypass: false },
    chats: {
      repo: "general",
      starters: [
        { label: "Research", name: "research", prompt: "Research this and write up what you find: " },
        { label: "Fix this computer", name: "computer", prompt: "Something is wrong with this computer: " },
        { label: "Write", name: "write", prompt: "Help me write this: " },
        { label: "Just chat", prompt: "" },
      ],
    },
    updates: { enabled: true },
  };
}

let cache: Config | null = null;

export function loadConfig(): Config {
  if (cache) return cache;
  configDir();
  if (!existsSync(CONFIG_FILE)) saveConfig(defaults());
  const d = defaults();
  const file = JSON.parse(readFileSync(CONFIG_FILE, "utf8")) as Partial<Config>;
  cache = { ...d, ...file, conductor: { ...d.conductor, ...(file.conductor ?? {}) }, chats: { ...d.chats, ...(file.chats ?? {}) }, updates: { ...d.updates, ...(file.updates ?? {}) } } as Config;
  return cache;
}

export function saveConfig(cfg: Config) {
  configDir();
  const tmp = CONFIG_FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  moveInto(tmp, CONFIG_FILE);
  cache = cfg;
}

export function token(): string {
  configDir();
  // A file that does not hold a whole token (the disk was full, the power went) is replaced: an empty one must
  // never become a token that a request without any would match.
  const now = existsSync(TOKEN_FILE) ? readFileSync(TOKEN_FILE, "utf8").trim() : "";
  if (/^[a-f0-9]{32,}$/.test(now)) return now;
  const made = randomBytes(24).toString("hex");
  const tmp = `${TOKEN_FILE}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeFileSync(fd, made + "\n");
    fsyncSync(fd);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  } finally {
    closeSync(fd);
  }
  moveInto(tmp, TOKEN_FILE);
  return made;
}

/**
 * The hook listener's own secret, made from the token. It sits in every account's settings.json and goes to
 * whatever answers on the hook port, so it must not be the token: from it nobody can work out the token.
 */
export const hookToken = (tok: string) => createHmac("sha256", tok).update("command-center hooks").digest("hex");

/** Proof that a server holds the token, without saying it: whoever sent `nonce` and has the token too can check (scripts/win.ts). */
export const helloOf = (tok: string, nonce: string) => createHmac("sha256", tok).update(`command-center hello ${nonce}`).digest("hex");

/** The host name of this install's page (see LOCAL_NAME in src/security.ts). scripts/url.sh works out the same one. */
export const localName = (tok: string) => `cc-${createHmac("sha256", tok).update("command-center name").digest("hex").slice(0, 16)}.localhost`;

export function account(cfg: Config, id: string): Account {
  const a = cfg.accounts.find((x) => x.id === id);
  if (!a) throw new Error(`unknown account ${id}`);
  return a;
}

/** Config dir that actually holds this account's files (usage-limits.tsv, settings.json). */
export function accountHome(a: Account): string {
  return a.configDir ? expand(a.configDir) : join(HOME, ".claude");
}

// Shapes shared by the server and the page. The page imports these as types only.
import type { Account, ChatStarter, Repo } from "./config";
import type { Session, Usage } from "./claude";
import type { Forecast } from "./usage-history";
import type { Card, GhItem } from "./tasks";
import type { StatusLine } from "./statusline";

export type { Account, ChatStarter, Forecast, Repo, Session, Usage, Card, GhItem, StatusLine };

export type HookEvent = { at: number; account: string; event: string; type?: string; message?: string; cwd?: string; sessionId?: string };

/**
 * A session's process as it stands now, read fresh (not from the cached list) before anything is stopped.
 * `blocked` says why it may not be stopped from here (the main chat, Command Center itself).
 */
export type LiveProcess = {
  listed: boolean;
  kind: "interactive" | "background" | null;
  alive: boolean;
  pid: number | null;
  via: "background" | "remote-control" | "terminal" | null;
  rcHost: string | null;
  blocked: string | null;
};

export type RcHost ={ repo: string; account: string; wanted: boolean; active: boolean; state: string };

/** What /api/state returns and every SSE `state` event carries. */
export type State = {
  demo?: boolean;
  hubUrl?: string | null;
  /** The server listens on more than this computer (`bind`), over plain HTTP. Settings says so. */
  reachable?: boolean;
  /** The server runs on Windows: its build number, for the terminals. */
  windows?: number;
  accounts: Account[];
  repos: Repo[];
  /** Repos that have a logo: name to a version string for the image URL (`u...` when it was uploaded). */
  logos: Record<string, string>;
  sessions: Session[];
  errors: Record<string, string>;
  usage: Usage[];
  rc: RcHost[];
  conductor: ConductorInfo;
  /** The chats folder (a repo entry, by name) when one is configured, and the one-click openers. */
  chats: { repo: string | null; starters: ChatStarter[] };
  events: HookEvent[];
  updatedAt: number;
};

/** The last rows of a session's terminal: printable text plus SGR colour sequences only. `at` is when they last changed. */
export type Preview = { lines: string[]; at: number };

/** Where the main chat session stands. `id` and `account` point at it in `sessions` once it is listed. */
export type ConductorInfo = { /** The settings behind it: the account it is set to and whether it skips permission prompts. */ wants?: { account: string | null; bypass: boolean }; enabled: boolean; account: string | null; id: string | null; status: "off" | "starting" | "running" | "stopped" | "error"; error: string | null };

export type Tasks = { cards: Card[]; github: GhItem[]; githubErrors: string[] };

import { createContext, useContext } from "react";
import type { Session, State } from "../../../src/types";
import type { Conn } from "./live";

export type Preset = { repo?: string; prompt?: string; name?: string };
export type Density = "comfortable" | "compact";
export type Docked = { acct: string; id: string };
/** A tile of the Terminals view: a session's terminal, or a plain shell in a project folder. */
export type Tile = (Docked & { /** Its project, remembered so an ended tile can offer a new terminal there. */ repo?: string }) | { shell: string; key: string; cmd?: string };
export const isShell = (t: Tile): t is { shell: string; key: string; cmd?: string } => "shell" in t;
export const tileKey = (t: Tile) => (isShell(t) ? `shell:${t.key}` : `${t.acct}:${t.id}`);

export type AppCtx = {
  st: State;
  conn: Conn;
  /** Opens the live terminal: a tile of the Terminals view there and on very wide screens, over the page elsewhere. */
  attach: (s: Session) => void;
  /** Starts a session in a repo (no prompt: a terminal ready to type in) and opens its terminal. */
  openTerminal: (repo: string, prompt?: string) => Promise<void>;
  /** Continues a conversation that runs in a terminal window as a session here, and opens it. */
  continueHere: (s: Session) => Promise<void>;
  /** Presses one numbered choice in a waiting session. */
  answer: (s: Session, question: string, choice: { key: string; label: string }, screen: string) => Promise<void>;
  logs: (s: Session) => void;
  /** `stop` reads the live process first, asks, stops, and offers Force kill only when that did not end it. */
  act: (s: Session, action: "stop" | "respawn" | "rm") => void;
  /** Switches off the Remote Control host that started this session, after asking. */
  stopRemote: (s: Session) => void;
  newSession: (preset?: Preset) => void;
  /** True on very wide screens (3xl and up), where opening a session goes to the Terminals view. */
  docking: boolean;
  /** Identity colour of a repo (its own, or one derived from its name). */
  repoColor: (name: string) => string;
  /** Row density on this device. */
  density: Density;
  setDensity: (d: Density) => void;
  /** The Terminals view: what is open in it, in order. */
  tiles: Tile[];
  setTiles: (next: Tile[] | ((list: Tile[]) => Tile[])) => void;
  /** The tile that should take the keyboard next (`n` changes on every request). */
  wanted: { key: string; n: number } | null;
  /** Opens a plain shell in a project's folder as a tile, with `cmd` typed but not run. */
  openShell: (repo: string, cmd?: string) => void;
  /** Opens a file of a project in the editor on the PC. */
  openInEditor: (repo: string, path: string, line?: number) => void;
  /** Puts text in the main chat's input box without sending it. */
  sendToChat: (text: string) => void;
  /** Opens the New chat box, filled in from a starter when there is one. The chat starts when the box is sent. */
  newChat: (starter?: { prompt?: string; name?: string }) => void;
  /** Gives a session a title, or clears it with an empty one. */
  rename: (s: Session, title: string, auto?: boolean) => Promise<void>;
  /** The logo image of a repo, when it has one. */
  logoUrl: (repo: string) => string | undefined;
  openPalette: () => void;
  /** Puts the keyboard in the main chat (on a phone: opens its tab). */
  focusChat: () => void;
  openShortcuts: () => void;
};

export const Ctx = createContext<AppCtx | null>(null);

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside the app");
  return c;
}

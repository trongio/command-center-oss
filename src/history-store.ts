import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "./config";
import { moveInto } from "./platform";

// What Command Center itself remembers about past conversations and folders, in
// `<config dir>/history.json`: which conversations the owner hid from the list, and the folders a
// terminal was last started in. Display titles live with the other titles (src/titles.ts).
// Nothing here is ever written into a conversation file or an account's folder.

export type RecentFolder = { path: string; account: string; at: number };
type Store = { hidden: string[]; recent: RecentFolder[] };

const MAX_HIDDEN = 5000;
const MAX_RECENT = 12;

export const storeFile = () => join(CONFIG_DIR, "history.json");
const cache = new Map<string, Store>();

function load(file: string): Store {
  const hit = cache.get(file);
  if (hit) return hit;
  let s: Store = { hidden: [], recent: [] };
  try {
    const raw = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    s = {
      hidden: Array.isArray(raw?.hidden) ? raw.hidden.filter((x: unknown) => typeof x === "string").slice(-MAX_HIDDEN) : [],
      recent: Array.isArray(raw?.recent) ? raw.recent.filter((x: any) => x && typeof x.path === "string" && typeof x.account === "string" && typeof x.at === "number").slice(0, MAX_RECENT) : [],
    };
  } catch {}
  cache.set(file, s);
  return s;
}

function save(file: string, s: Store) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
  moveInto(tmp, file);
  cache.set(file, s);
}

export const hiddenKeys = (file = storeFile()): Set<string> => new Set(load(file).hidden);

/** Hides a conversation (`<account>:<session id>`) from the list, or shows it again. */
export function setHidden(key: string, hidden: boolean, file = storeFile()) {
  const s = load(file);
  const rest = s.hidden.filter((k) => k !== key);
  save(file, { ...s, hidden: (hidden ? [...rest, key] : rest).slice(-MAX_HIDDEN) });
}

export const recentFolders = (file = storeFile()): RecentFolder[] => load(file).recent;

/** Remembers the folder a terminal was just started in, newest first. */
export function noteFolder(path: string, account: string, file = storeFile(), at = Date.now()) {
  const s = load(file);
  save(file, { ...s, recent: [{ path, account, at }, ...s.recent.filter((r) => r.path !== path)].slice(0, MAX_RECENT) });
}

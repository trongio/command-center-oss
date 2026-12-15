import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "./config";
import { moveInto } from "./platform";

// Titles the owner (or the page, from a chat's first message) gave to sessions. Claude Code has
// no rename from outside a session, so they live here: `<config dir>/titles.json`, keyed by
// account and conversation id. At most MAX entries; the oldest go first.

const FILE = join(CONFIG_DIR, "titles.json");
const MAX = 500;

let cache: Record<string, string> | null = null;

function load(): Record<string, string> {
  if (cache) return cache;
  try {
    const raw = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
    cache = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  } catch {
    cache = {};
  }
  return cache;
}

export const titleKey = (s: { account: string; sessionId?: string; id?: string }) => `${s.account}:${s.sessionId ?? s.id ?? ""}`;

export const titleOf = (s: { account: string; sessionId?: string; id?: string }): string | undefined => load()[titleKey(s)] || undefined;

/** Printable text on one line, at most 80 characters. */
export const cleanTitle = (t: string) => t.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

/** Sets a title, or clears it with an empty one. With `keep`, an existing title wins. Returns whether anything changed. */
export function setTitle(key: string, title: string, keep = false): boolean {
  const all = load();
  const next = cleanTitle(title);
  if (keep && all[key]) return false;
  if ((all[key] ?? "") === next) return false;
  if (next) {
    delete all[key];
    all[key] = next;
  } else delete all[key];
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX))) delete all[k];
  const tmp = FILE + ".tmp";
  writeFileSync(tmp, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  moveInto(tmp, FILE);
  return true;
}

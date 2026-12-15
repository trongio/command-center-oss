// Changes an account's Claude Code settings.json for the two installers beside this file: reads it, applies the
// change, keeps a copy of what was there, and replaces it with a rename. Writes nothing when nothing changes.
import { chmodSync, copyFileSync, existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Account, accountHome } from "../src/config";
import { moveInto } from "../src/platform";

export type Settings = { hooks?: Record<string, any[]>; statusLine?: { type?: string; command?: string }; [k: string]: unknown };

/** What happened, in words for the terminal. `change` returns a reason to leave the file alone, or nothing. */
export function editSettings(a: Account, change: (s: Settings) => string | void, done: string): string {
  const dir = accountHome(a);
  // The file itself, when it is a link (kept with other dotfiles): the link stays.
  const link = join(dir, "settings.json");
  const file = existsSync(link) ? realpathSync(link) : link;
  if (!existsSync(dir)) return `${a.label}: skipped, ${dir} does not exist (sign that account in first)`;
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  let s: Settings;
  try {
    s = before.trim() ? JSON.parse(before) : {};
  } catch {
    return `${a.label}: skipped, ${file} is not valid JSON`;
  }
  const was = JSON.stringify(s);
  const why = change(s);
  if (why) return `${a.label}: ${why}`;
  if (JSON.stringify(s) === was) {
    if (was.includes("/hooks/")) chmodSync(file, statSync(file).mode & 0o700);
    return `${a.label}: nothing to change`;
  }
  let mode = 0o600;
  let kept = "";
  if (before) {
    // The file now holds a secret for the hook port, so nobody else on the machine keeps read access.
    mode = statSync(file).mode & 0o700;
    const copy = `${file}.cc-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    copyFileSync(file, copy);
    chmodSync(copy, mode);
    kept = ` (before: ${copy})`;
  }
  writeFileSync(`${file}.cc-tmp`, JSON.stringify(s, null, 2) + "\n", { mode });
  moveInto(`${file}.cc-tmp`, file);
  return `${a.label}: ${done} ${file}${kept}`;
}

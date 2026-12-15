// Points every account's status line at bin/cc-statusline, which shows the usage meters and each session's model,
// context and cost on the page. An account that already has a status line keeps it.
// Usage: bun scripts/install-statusline.ts [--remove]
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { WIN } from "../src/platform";
import { oursOnWindows, statuslineCommand } from "../src/win/task";
import { editSettings } from "./claude-settings";

const remove = process.argv.includes("--remove");
const script = join(import.meta.dir, "..", "bin", "cc-statusline");
// Claude Code runs the command in a shell. On Windows there may be no bash, so another script does the same there.
const command = WIN ? statuslineCommand(process.execPath, join(import.meta.dir, "statusline.ts")) : `'${script.replaceAll("'", `'\\''`)}'`;
/** Exactly what this writes, from this folder or an earlier one: never a longer command of your own that uses the script. */
const ours = (c: string | undefined) => /^'[^']*\/bin\/cc-statusline'$/.test(c ?? "") || oursOnWindows(c) || (!!c && c === command);

for (const a of loadConfig().accounts)
  console.log(
    editSettings(
      a,
      (s) => {
        const has = s.statusLine;
        if (remove) {
          if (ours(has?.command)) delete s.statusLine;
          return;
        }
        if (has && !ours(has.command)) return "has a status line of its own, which was left alone. docs/STATUSLINE.md says how to add Command Center to it.";
        if (!command) return "was left alone: the path of Bun or of this folder has a character that cannot be put in a command safely.";
        s.statusLine = { type: "command", command };
      },
      remove ? "status line taken out of" : "status line set in",
    ),
  );

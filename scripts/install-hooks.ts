// Adds one HTTP hook per event to every account's settings.json, so a session that starts waiting or ends
// shows on the page at once. Hooks that are already there stay. Safe to run again.
// Usage: bun scripts/install-hooks.ts [--remove]
import { hookToken, loadConfig, token } from "../src/config";
import { editSettings } from "./claude-settings";

const remove = process.argv.includes("--remove");
const cfg = loadConfig();
// Not the page's token: this one only opens the hook listener.
const tok = hookToken(token());
const EVENTS = ["Notification", "Stop", "SessionStart", "SessionEnd"];
/** Ours: on the hook port, or carrying our secret (the port may have changed since). Anyone else's hook is never touched. */
const mine = (h: any) => h?.type === "http" && (String(h.url ?? "").startsWith(`http://127.0.0.1:${cfg.hookPort}/hooks/`) || h.headers?.Authorization === `Bearer ${tok}`);

for (const a of cfg.accounts)
  console.log(
    editSettings(
      a,
      (s) => {
        s.hooks ??= {};
        for (const ev of EVENTS) {
          const groups: any[] = (s.hooks[ev] ?? []).map((g: any) => ({ ...g, hooks: (g.hooks ?? []).filter((h: any) => !mine(h)) })).filter((g: any) => g.hooks.length > 0);
          if (!remove) groups.push({ hooks: [{ type: "http", url: `http://127.0.0.1:${cfg.hookPort}/hooks/${a.id}`, timeout: 3, headers: { Authorization: `Bearer ${tok}` } }] });
          if (groups.length) s.hooks[ev] = groups;
          else delete s.hooks[ev];
        }
        if (Object.keys(s.hooks).length === 0) delete s.hooks;
      },
      remove ? "hooks taken out of" : "hooks added to",
    ),
  );

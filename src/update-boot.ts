// Run by src/server.ts before anything else, as a process of its own, so a switch to another version
// never leaves half of each in one process.
//   bun src/update-boot.ts            finish, undo or make a switch
//   bun src/update-boot.ts --check    look for a newer version and print what was found as JSON (src/update.ts)
//   bun src/update-boot.ts --failed   the version just switched to could not be loaded: go back
import { join } from "node:path";
import { homedir } from "node:os";
import { boot, check, rollback } from "./update-core";
import { UPDATE_SOURCE } from "./update-source";

const place = {
  root: join(import.meta.dir, ".."),
  configDir: process.env.COMMAND_CENTER_DIR ?? join(homedir(), ".config", "command-center"),
  source: UPDATE_SOURCE,
  bun: process.execPath,
};
if (process.argv.includes("--check")) {
  console.log(JSON.stringify(check(place, process.argv.includes("--again"))));
  process.exit(0);
}
try {
  const said = process.argv.includes("--failed") ? rollback(place, "it could not be loaded") : boot(place);
  if (said && said !== "nothing to go back from") console.log(`update: ${said}`);
} catch (e) {
  // An update never stands in the way of a launch.
  console.error("update:", e);
}

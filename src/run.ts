// Loads the server. src/server.ts starts this after its preparations; nothing else imports it.
import { join } from "node:path";

try {
  await import("./main");
} catch (e) {
  console.error("startup: could not load the server", e);
  // After an update: back to the version before it, which systemd then starts. A port that is taken is not
  // the new version's fault.
  if (!process.env.COMMAND_CENTER_DEMO && (e as { code?: string }).code !== "EADDRINUSE") Bun.spawnSync([process.execPath, join(import.meta.dir, "update-boot.ts"), "--failed"], { stdout: "inherit", stderr: "inherit", stdin: "ignore" });
  process.exit(1);
}

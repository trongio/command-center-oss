import { networkInterfaces } from "node:os";
import { websocket } from "@hono/bun";
import { loadConfig } from "./config";
import { WIN } from "./platform";
import { reachable } from "./security";
import { app } from "./app";
import { hooks } from "./hooks";
import { markStopping, onStop, startLoops } from "./state";
import { startUpdates } from "./update";
import { startPreviews } from "./preview";
import { FILE_MAX_BYTES, MB } from "./upload-rules";

const cfg = loadConfig();
startLoops();
startPreviews();

const listen = (hostname: string) => Bun.serve({
  hostname,
  port: cfg.port,
  development: false,
  // Said aloud: without it Windows lets another program, also another user's, listen on the same port.
  reusePort: false,
  // A little over the largest file, so a file just over the limit gets a plain answer from the route. Bun checks
  // this against Content-Length only; a body without one is counted as it arrives (src/uploads.ts).
  maxRequestBodySize: FILE_MAX_BYTES + MB,
  fetch: app.fetch,
  websocket,
});

const server = listen(cfg.bind);
// A browser takes a *.localhost name to [::1] first. Left free, another user of this computer could listen there
// and be sent the sign-in cookie, so it is taken too, and so is 127.0.0.1 when `bind` is one other address. Only
// a machine without IPv6 goes on without [::1] (Bun gives the same error for a missing address and a taken one).
const mine = Object.values(networkInterfaces()).flatMap((i) => i ?? []).map((i) => i.address);
const loopback = [...(["127.0.0.1", "0.0.0.0", "::"].includes(cfg.bind) ? [] : ["127.0.0.1"]), ...(mine.includes("::1") && !["::1", "::"].includes(cfg.bind) ? ["::1"] : [])];
const others = loopback.map((host) => {
  try {
    return listen(host);
  } catch {
    const at = host === "::1" ? "[::1]" : host;
    console.error(`Another program listens on ${at}:${cfg.port}. Your browser could send it the sign-in cookie, so Command Center does not start. Find it with: ${WIN ? `netstat -ano | findstr :${cfg.port}` : `ss -ltnp "sport = :${cfg.port}"`}`);
    return process.exit(1);
  }
});

Bun.serve({ hostname: "127.0.0.1", port: cfg.hookPort, development: false, reusePort: false, maxRequestBodySize: 256 * 1024, fetch: hooks.fetch });

if (reachable(cfg)) console.warn(`WARNING: listening on ${cfg.bind}, over plain HTTP. Anyone on ${cfg.allowedNets.filter((n) => !n.startsWith("127.")).join(", ") || "no other network (allowedNets)"} who gets the login link can run commands as you. See docs/KNOWN-RISKS.md.`);
console.log(`Command Center on http://127.0.0.1:${server.port}  (hooks on 127.0.0.1:${cfg.hookPort})`);

// A restart (systemd sends SIGTERM to the whole group) kills every `claude attach` with the server.
// Say so first, so those terminals close as a dropped connection the page reconnects, never as "ended".
function stop() {
  markStopping();
  void server.stop(true);
  for (const o of others) void o.stop(true);
  setTimeout(() => process.exit(0), 150);
}
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, stop);
onStop(stop);
// Windows sends no signal to ask for an end: the supervisor closes this pipe instead. It also closes when the supervisor is gone.
if (process.env.COMMAND_CENTER_PARENT_PIPE === "1") process.stdin.on("end", stop).on("error", stop).resume();
startUpdates();

// Entry point: `bun src/server.ts` (what the systemd unit runs, and src/win/supervisor.ts on Windows).
// Before loading the app it makes sure dependencies match bun.lock and web/dist matches the
// page sources, so `systemctl --user restart command-center` after a pull needs no manual steps.
// Only node builtins are imported here: the app's own imports may not be installed yet.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;

function hashOf(paths: string[]) {
  const h = createHash("sha256");
  const walk = (p: string) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) for (const n of readdirSync(p).sort()) walk(join(p, n));
    else h.update(p.slice(ROOT.length)).update(readFileSync(p));
  };
  paths.forEach((p) => walk(join(ROOT, p)));
  return h.digest("hex");
}

function step(what: string, cmd: string[]) {
  console.log(`startup: ${what}`);
  const r = Bun.spawnSync(cmd, { cwd: ROOT, stdout: "inherit", stderr: "inherit", stdin: "ignore" });
  if (r.exitCode !== 0) {
    console.error(`startup: ${what} failed (exit ${r.exitCode})`);
    process.exit(1);
  }
}

/** Runs `fn` when the stamp file does not hold the current hash of `inputs`, then records it. */
function whenChanged(stamp: string, inputs: string[], fn: () => void) {
  const want = hashOf(inputs);
  const file = join(ROOT, stamp);
  if (existsSync(file) && readFileSync(file, "utf8").trim() === want) return;
  fn();
  writeFileSync(file, want + "\n");
}

/** The updater's step, in a process of its own (src/update-boot.ts). Demo mode never updates anything. */
const updateStep = (...args: string[]) => process.env.COMMAND_CENTER_DEMO || Bun.spawnSync([BUN, join(ROOT, "src", "update-boot.ts"), ...args], { cwd: ROOT, stdout: "inherit", stderr: "inherit", stdin: "ignore" });
updateStep();

whenChanged("node_modules/.cc-deps", ["package.json", "bun.lock"], () => step("installing dependencies", [BUN, "install", "--frozen-lockfile"]));
whenChanged("web/dist/.cc-build", ["web/index.html", "web/src", "web/public", "vite.config.ts", "package.json", "bun.lock"], () =>
  step("building the page", [BUN, join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build"]),
);

// The app runs in a fresh process with the same PID: this one has already looked at the folder, and Bun
// remembers what was missing then (packages installed a moment ago would not be found).
const RUN = join(ROOT, "src", "run.ts");
if (typeof process.execve === "function" && process.platform !== "win32") process.execve(BUN, [BUN, RUN], process.env as Record<string, string>);
// Windows cannot replace a process: there it runs as a child, with the same stdin (how the supervisor says stop).
if (process.platform === "win32") process.exit(await Bun.spawn([BUN, RUN], { cwd: ROOT, stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited);
await import("./run");

// Command Center on Windows, from a terminal in its folder: bun scripts/win.ts <what>
//   setup [--no-updates]   start it at sign-in and now (install.ps1 does this)
//   start | stop | restart
//   status | logs [server|supervisor|rc-<project>]
//   url [host:port]        the sign-in link
//   updates [on|off]
//   hooks                  after adding an account
//   uninstall [--config] [--delete]
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { CONFIG_DIR, helloOf, loadConfig, localName, saveConfig, token } from "../src/config";
import { HOME, WIN, system32 } from "../src/platform";
import { readState, writeState } from "../src/update-core";
import { elevated, mySid } from "../src/win/acl";
import { ask, logDir, readStatus, runDir, tail } from "../src/win/control";
import { RUN_VALUE, programLine, taskName, taskXml } from "../src/win/task";
import { untouched } from "../src/win/untouched";

const ROOT = join(import.meta.dir, "..");
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const START = join(ROOT, "src", "win", "start.ts");
// Whole, and without a backslash at its end, which would swallow the quote after it.
const conf = process.env.COMMAND_CENTER_DIR ? resolve(process.env.COMMAND_CENTER_DIR) : undefined;
const line = programLine(process.execPath, START, conf);
const TASK = taskName(mySid() ?? "");
const [what = "", ...rest] = process.argv.slice(2);

const sh = (argv: string[]) => {
  const r = Bun.spawnSync(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, said: (r.stderr.toString() + r.stdout.toString()).trim() };
};
const script = (name: string, ...a: string[]) => Bun.spawnSync([process.execPath, join(ROOT, "scripts", name), ...a], { stdin: "ignore", stdout: "inherit", stderr: "inherit" }).exitCode === 0;
/** Our task: its name carries this user's number, and it starts Command Center. */
const hasTask = () => {
  const r = sh([system32("schtasks.exe"), "/Query", "/TN", TASK, "/XML"]);
  return r.ok && r.said.includes("start.ts");
};

function register() {
  const sid = mySid();
  if (!sid) return "Windows did not say who you are.";
  mkdirSync(runDir(), { recursive: true });
  const file = join(runDir(), "task.xml");
  writeFileSync(file, Buffer.from(`﻿${taskXml({ sid, ...line, cwd: ROOT })}`, "utf16le"));
  const r = sh([system32("schtasks.exe"), "/Create", "/TN", TASK, "/XML", file, "/F"]);
  rmSync(file, { force: true });
  return r.ok ? null : r.said;
}

async function start() {
  if (readStatus()) return;
  if (hasTask() && sh([system32("schtasks.exe"), "/Run", "/TN", TASK]).ok) for (let i = 0; i < 30; i++) if (readStatus()) return; else await Bun.sleep(500);
  if (readStatus()) return;
  Bun.spawn([line.exe, "--headless", process.execPath, START, ...(conf ? [conf] : [])], { cwd: ROOT, stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true, windowsHide: true }).unref();
}

async function stop() {
  if (!readStatus()) return true;
  ask("stop");
  for (let i = 0; i < 60 && readStatus(); i++) await Bun.sleep(500);
  return !readStatus();
}

const url = (host?: string) => `http://${host ?? `${localName(token())}:${loadConfig().port}`}/?token=${token()}`;

/**
 * Waits until our own server answers. The first start installs packages and builds the page. Another program on the
 * port cannot know the answer to /hello, and the sign-in link must not lead to it.
 */
async function ready(ms = 300_000) {
  for (const until = Date.now() + ms; Date.now() < until; await Bun.sleep(1000)) {
    const n = randomBytes(16).toString("hex");
    if (await fetch(`http://127.0.0.1:${loadConfig().port}/hello?n=${n}`, { signal: AbortSignal.timeout(2000) }).then(async (r) => (await r.text()) === helloOf(token(), n), () => false)) return true;
  }
  return false;
}

/** Deletes the program's folder. Links and junctions are taken away, never followed. */
function remove(dir: string) {
  for (const e of readdirSync(dir)) {
    const at = join(dir, e);
    const s = lstatSync(at);
    if (s.isDirectory()) remove(at);
    else {
      // git keeps its objects read-only, and Windows does not delete such a file.
      if (!s.isSymbolicLink()) chmodSync(at, 0o666);
      rmSync(at, { force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

async function main() {
  if (!WIN) return console.error("This is for Windows. On Linux see the justfile."), 2;
  if (conf && /^[A-Za-z]:\\?$/.test(conf)) return console.error("COMMAND_CENTER_DIR has to be a folder, not a whole drive."), 2;
  if (what === "setup") {
    if (elevated()) return console.error("Do not run this as administrator: Command Center runs as you. Open a normal window."), 1;
    const cfg = loadConfig();
    token();
    if (rest.includes("--no-updates")) saveConfig({ ...cfg, updates: { enabled: false } });
    await stop();
    const why = register();
    if (why) {
      console.log(`The scheduled task could not be made (${why}). It starts from your sign-in programs instead.`);
      const r = sh([system32("reg.exe"), "add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", `"${line.exe}" ${line.args}`, "/f"]);
      if (!r.ok) return console.error(`That did not work either: ${r.said}`), 1;
    } else sh([system32("reg.exe"), "delete", RUN_KEY, "/v", RUN_VALUE, "/f"]);
    await start();
    console.log("Starting. The first start installs packages and builds the page, which can take a few minutes.");
    if (!(await ready())) return console.error(`It did not answer in time. Look at the log: bun scripts/win.ts logs\n${tail(join(logDir(), "server.log"), 15)}`), 1;
    console.log(`\nAutomatic updates are ${loadConfig().updates.enabled ? "ON" : "off"} (docs/UPDATES.md; bun scripts/win.ts updates off).`);
    console.log(`\nOpen this link once in your browser. It holds the key to this computer's Claude sessions: do not share it.\n  ${url()}`);
    return 0;
  }
  if (what === "start") return await start(), (await ready()) ? (console.log("Running."), 0) : (console.error("It did not answer. See: bun scripts/win.ts logs"), 1);
  if (what === "stop") return (await stop()) ? (console.log("Stopped. Claude sessions keep running."), 0) : (console.error("It did not stop."), 1);
  if (what === "restart") return readStatus() ? (ask("server"), console.log("Restarting."), 0) : (await start(), console.log("It was not running. Starting."), 0);
  if (what === "status") {
    const s = readStatus();
    console.log(s ? `Running (supervisor ${s.pid}, server ${s.server.state} ${s.server.pid ?? ""}).` : "Not running.");
    for (const [n, h] of Object.entries(s?.hosts ?? {})) console.log(`  Claude app service ${n}: ${h.state}`);
    return 0;
  }
  if (what === "logs") {
    const name = rest[0] ?? "server";
    if (!/^(server|supervisor|rc-[A-Za-z0-9][A-Za-z0-9._-]{0,79})$/.test(name)) return console.error("logs: server, supervisor or rc-<project>"), 2;
    console.log(tail(join(logDir(), `${name}.log`), 100) || "Nothing yet.");
    return 0;
  }
  if (what === "url") return console.log(url(rest[0])), 0;
  if (what === "hooks") return script("install-hooks.ts") ? 0 : 1;
  if (what === "updates") {
    if (rest[0] !== "on" && rest[0] !== "off") return console.log(`Automatic updates are ${loadConfig().updates.enabled ? "on" : "off"}. Use: updates on|off`), 0;
    saveConfig({ ...loadConfig(), updates: { enabled: rest[0] === "on" } });
    if (rest[0] === "off") {
      const { ready: _ready, ...state } = readState({ configDir: CONFIG_DIR });
      writeState({ configDir: CONFIG_DIR }, state);
    }
    if (readStatus()) ask("server");
    console.log(`Automatic updates are ${rest[0]}.`);
    return 0;
  }
  if (what === "uninstall") {
    script("install-statusline.ts", "--remove") || console.error("The status line could not be taken out; see docs/KNOWN-RISKS.md, Undo.");
    script("install-hooks.ts", "--remove") || console.error("The hooks could not be taken out; see docs/KNOWN-RISKS.md, Undo.");
    if (!(await stop())) return console.error("It did not stop. Sign out of Windows and in again, then run this once more."), 1;
    sh([system32("schtasks.exe"), "/Delete", "/TN", TASK, "/F"]);
    sh([system32("reg.exe"), "delete", RUN_KEY, "/v", RUN_VALUE, "/f"]);
    const free = untouched(ROOT);
    if (rest.includes("--config")) rmSync(CONFIG_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    console.log("Taken out. Claude Code, its sessions, your projects and your accounts stay as they are.\nFolders you said Claude may work in stay trusted in each account's .claude.json.");
    if (!free) console.log(`${ROOT} may hold work of yours (changed files, commits or a stash), so it was kept.`);
    else if (rest.includes("--delete") && existsSync(join(ROOT, "src", "update-source.ts"))) {
      process.chdir(HOME);
      remove(ROOT);
      console.log(`Deleted ${ROOT}.`);
    }
    return 0;
  }
  console.log("Use: bun scripts/win.ts setup | start | stop | restart | status | logs | url | updates | hooks | uninstall");
  return what ? 2 : 0;
}
process.exit(await main());

// How the server, the command line and the supervisor talk on Windows: small files in `run/` inside the private
// config folder. No port is opened for it, and whoever may write there owns everything else already.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR } from "../config";
import { moveInto } from "../platform";

export const runDir = (config = CONFIG_DIR) => join(config, "run");
export const logDir = (config = CONFIG_DIR) => join(config, "logs");

export type Part = { state: "running" | "waiting" | "stopped"; pid: number | null; since: number; exits: number };
export type Status = { pid: number; at: number; server: Part; hosts: Record<string, Part> };
/** What can be asked: `stop` ends everything, `server` and `rc-<project>` start one part again. */
export type Ask = "stop" | "server" | `rc-${string}`;
const ASK = /^(stop|server|rc-(?!-)[A-Za-z0-9._-]{1,80})\.ask$/;

export function writeStatus(s: Status, config = CONFIG_DIR) {
  mkdirSync(runDir(config), { recursive: true });
  const tmp = join(runDir(config), `status.${s.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(s));
  moveInto(tmp, join(runDir(config), "status.json"));
}

/** What the supervisor last wrote, or null when it has been silent for fifteen seconds (it writes every two). */
export function readStatus(config = CONFIG_DIR, now = Date.now()): Status | null {
  try {
    const s = JSON.parse(readFileSync(join(runDir(config), "status.json"), "utf8")) as Status;
    return s && typeof s.at === "number" && now - s.at < 15_000 ? s : null;
  } catch {
    return null;
  }
}

export function ask(what: Ask, config = CONFIG_DIR) {
  mkdirSync(runDir(config), { recursive: true });
  writeFileSync(join(runDir(config), `${what}.ask`), "");
}

/** Takes the requests that are there. */
export function takeAsks(config = CONFIG_DIR): Ask[] {
  if (!existsSync(runDir(config))) return [];
  const out: Ask[] = [];
  for (const f of readdirSync(runDir(config))) {
    const m = ASK.exec(f);
    if (!m) continue;
    rmSync(join(runDir(config), f), { force: true });
    out.push(m[1] as Ask);
  }
  return out;
}

/** The end of a log file. */
export function tail(file: string, lines: number): string {
  try {
    return readFileSync(file, "utf8").slice(-64_000).split(/\r?\n/).filter(Boolean).slice(-lines).join("\n");
  } catch {
    return "";
  }
}

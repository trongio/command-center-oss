import { join } from "node:path";
import type { Config } from "./config";
import { WIN } from "./platform";
import { ask, logDir, readStatus, tail } from "./win/control";

/**
 * Remote Control hosts: systemd user units, claude-rc@<repo>.service (see systemd/). On Windows the supervisor
 * (src/win/supervisor.ts) runs one for every project whose switch is on in the config.
 */
export const unitName = (repo: string) => `claude-rc@${repo}.service`;

async function sh(args: string[]) {
  const p = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out: out.trim(), err: err.trim(), code };
}

const NO_SUPERVISOR = { out: "", err: "Command Center was not started by its scheduled task, which also runs the Claude app services. Sign out and in, or run: bun scripts/win.ts start", code: 1 };
const done = { out: "", err: "", code: 0 };

export async function rcStatus(cfg: Config) {
  if (WIN) {
    const s = readStatus();
    return cfg.repos.map((r) => {
      const state = s ? (s.hosts[r.name]?.state ?? "inactive") : "unknown";
      return { repo: r.name, account: r.account, wanted: r.remoteControl, active: state === "running", state };
    });
  }
  return Promise.all(
    cfg.repos.map(async (r) => {
      const { out } = await sh(["systemctl", "--user", "is-active", unitName(r.name)]);
      return { repo: r.name, account: r.account, wanted: r.remoteControl, active: out === "active", state: out || "unknown" };
    }),
  );
}

/** On Windows the switch in the config, which the caller has just saved, is all the supervisor needs. */
export async function rcApply(repo: string, wanted: boolean) {
  if (WIN) return readStatus() ? done : NO_SUPERVISOR;
  const unit = unitName(repo);
  return wanted ? sh(["systemctl", "--user", "enable", "--now", unit]) : sh(["systemctl", "--user", "disable", "--now", unit]);
}

export async function rcRestart(repo: string) {
  if (WIN) return readStatus() ? (ask(`rc-${repo}`), done) : NO_SUPERVISOR;
  return sh(["systemctl", "--user", "restart", unitName(repo)]);
}

export async function rcLogs(repo: string) {
  if (WIN) return { out: tail(join(logDir(), `rc-${repo}.log`), 60), err: "", code: 0 };
  return sh(["journalctl", "--user", "-u", unitName(repo), "-n", "60", "--no-pager", "-o", "cat"]);
}

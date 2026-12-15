// bin/cc-statusline for Windows, where there may be no bash and no jq: the same line, the same two files. Claude Code runs
// it and passes JSON on stdin. It sends nothing anywhere. docs/STATUSLINE.md has the details.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { HOME, WIN, moveInto, windowsPathProblem } from "../src/platform";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const text = (v: unknown) => (v == null ? "" : String(v).replace(/[\x00-\x1f]/g, " "));
const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The branch checked out in a folder, read from its `.git` (a file in a worktree), without starting git. */
export function branchOf(dir: string): string {
  // On Windows a path can lead to another computer, which Windows would then sign in to.
  const odd = (p: string) => WIN && windowsPathProblem(p) !== null;
  try {
    if (odd(dir)) return "";
    for (let at = resolve(dir); ; at = dirname(at)) {
      let git = join(at, ".git");
      if (existsSync(git)) {
        if (statSync(git).isFile()) {
          const to = /^gitdir: (.+)$/m.exec(readFileSync(git, "utf8"))?.[1].trim() ?? "";
          if (odd(to)) return "";
          git = isAbsolute(to) ? to : join(at, to);
        }
        return /^ref: refs\/heads\/(.+)$/m.exec(readFileSync(join(git, "HEAD"), "utf8"))?.[1].trim() ?? "";
      }
      if (dirname(at) === at) return "";
    }
  } catch {
    return "";
  }
}

export function statusline(input: any, home: string, now = Date.now()): string {
  const model = text(input?.model?.display_name);
  const ctx = number(input?.context_window?.used_percentage);
  const cost = number(input?.cost?.total_cost_usd);
  const dir = text(input?.workspace?.current_dir);
  const five = input?.rate_limits?.five_hour, week = input?.rate_limits?.seven_day;
  const branch = dir ? branchOf(dir) : "";
  const whole = (n: number | null) => (n === null ? null : `${Math.trunc(n)}%`);
  const line = [model || "Claude", ctx === null ? null : `ctx ${whole(ctx)}`, number(week?.used_percentage) === null ? null : `wk ${whole(week.used_percentage)}`, cost === null ? null : `$${cost.toFixed(2)}`, dir.split(/[\\/]/).pop() || null, branch || null].filter((x) => x !== null).join(" | ");
  // From here on nothing may show or fail: this is only for Command Center.
  try {
    const id = text(input?.session_id);
    if (ID.test(id)) {
      const out = join(home, "session-status");
      mkdirSync(out, { recursive: true, mode: 0o700 });
      const tmp = join(out, `.${id}.${process.pid}.tmp`);
      writeFileSync(tmp, JSON.stringify({ sessionId: id, model, ctxPct: ctx, cost, cwd: dir, branch: branch || null, updatedAt: now / 1000 }) + "\n", { mode: 0o600 });
      moveInto(tmp, join(out, `${id}.json`));
      if (Math.random() < 1 / 64) for (const f of readdirSync(out)) if (/\.(json|tmp)$/.test(f) && now - statSync(join(out, f)).mtimeMs > 7 * 86_400_000) rmSync(join(out, f), { force: true });
    }
    if (number(five?.used_percentage) !== null || number(week?.used_percentage) !== null) {
      const tmp = join(home, `.usage-limits.${process.pid}.tmp`);
      const cell = (v: unknown) => text(v) || "-";
      writeFileSync(tmp, [Math.floor(now / 1000), cell(five?.used_percentage), cell(week?.used_percentage), cell(five?.resets_at), cell(week?.resets_at)].join("\t") + "\n", { mode: 0o600 });
      moveInto(tmp, join(home, "usage-limits.tsv"));
    }
  } catch {}
  return line;
}

if (import.meta.main) {
  let input: unknown = null;
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {}
  console.log(statusline(input, process.env.CLAUDE_CONFIG_DIR || join(HOME, ".claude")));
}

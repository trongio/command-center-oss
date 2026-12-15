import { describe, expect, test } from "bun:test";
import { type Proc, ancestors, checkTarget, isClaudeArgv, isClaudeExe, isRcChild, rcHostName, sameProcAlive } from "./procs";
import { protectedReason } from "./end";
import type { Session } from "./claude";
import type { ConductorInfo } from "./types";

const ME = { uid: 1000, protectedPids: new Set([500, 400, 1]) };
const host: Proc = { pid: 8884, ppid: 3802, uid: 1000, start: "100", argv: ["claude", "remote-control", "--spawn", "worktree", "--capacity", "6", "--name", "storefront", "--permission-mode", "bypassPermissions"] };
const rcChild: Proc = {
  pid: 9081,
  ppid: 8884,
  uid: 1000,
  start: "200",
  argv: ["/home/dev/.local/share/claude/versions/2.1.333", "--print", "--sdk-url", "wss://example.invalid/x", "--session-id", "cse_abc", "--input-format", "stream-json", "--resume=https://example.invalid/cse_abc"],
};
const terminal: Proc = { pid: 7001, ppid: 6000, uid: 1000, start: "300", argv: ["claude"] };
const shell: Proc = { pid: 6000, ppid: 1, uid: 1000, start: "50", argv: ["/bin/zsh"] };

describe("argv rules", () => {
  test("the Claude binary, on the PATH or as a version file", () => {
    expect(isClaudeArgv(["claude", "--resume", "x"])).toBe(true);
    expect(isClaudeArgv(["/home/dev/.local/bin/claude"])).toBe(true);
    expect(isClaudeArgv(["/home/dev/.local/share/claude/versions/2.1.333", "--print"])).toBe(true);
    expect(isClaudeArgv(["/bin/zsh", "-c", "claude"])).toBe(false);
    expect(isClaudeArgv(["node", "/x/claude"])).toBe(false);
    expect(isClaudeArgv(["vim", "claude.md"])).toBe(false);
    expect(isClaudeArgv([])).toBe(false);
  });
  test("a Remote Control host and its name", () => {
    expect(rcHostName(host.argv)).toBe("storefront");
    expect(rcHostName(["claude", "remote-control", "--name=mobile-app"])).toBe("mobile-app");
    expect(rcHostName(rcChild.argv)).toBeNull();
    expect(rcHostName(["bash", "remote-control", "--name", "x"])).toBeNull();
  });
  test("a session a host spawned", () => {
    expect(isRcChild(rcChild.argv, host.argv)).toBe(true);
    expect(isRcChild(rcChild.argv, shell.argv)).toBe(false);
    expect(isRcChild(rcChild.argv, null)).toBe(false);
    expect(isRcChild(terminal.argv, host.argv)).toBe(false);
  });
});

describe("isClaudeExe", () => {
  test("a version file, also after an update removed it", () => {
    expect(isClaudeExe("/home/dev/.local/share/claude/versions/2.1.333")).toBe(true);
    expect(isClaudeExe("/home/dev/.local/share/claude/versions/2.1.333 (deleted)")).toBe(true);
    expect(isClaudeExe("/usr/bin/python3")).toBe(false);
    expect(isClaudeExe("/tmp/claude/versions/x/evil")).toBe(false);
    expect(isClaudeExe(undefined)).toBe(false);
  });
});

describe("checkTarget: which PID may be signalled", () => {
  test("a background session from a spare renames itself; its binary still counts", () => {
    const spare: Proc = { ...terminal, argv: ["claude bg-spare", "--bg-spare", "/tmp/x.sock"], exe: "/home/dev/.local/share/claude/versions/2.1.333" };
    expect(checkTarget({ pid: 7001, kind: "background" }, spare, shell, ME)).toMatchObject({ ok: true, via: "background" });
    expect(checkTarget({ pid: 7001, kind: "background" }, { ...spare, exe: "/usr/bin/python3" }, shell, ME).ok).toBe(false);
  });

  test("a Remote Control session resolves to its own PID and host", () => {
    expect(checkTarget({ pid: 9081, kind: "interactive" }, rcChild, host, ME)).toEqual({ ok: true, pid: 9081, start: "200", via: "remote-control", rcHost: "storefront" });
  });
  test("a Claude in a terminal window", () => {
    expect(checkTarget({ pid: 7001, kind: "interactive" }, terminal, shell, ME)).toMatchObject({ ok: true, via: "terminal", rcHost: null });
  });
  test("a background session", () => {
    expect(checkTarget({ pid: 7001, kind: "background" }, terminal, shell, ME)).toMatchObject({ ok: true, via: "background" });
  });
  test("the host itself is never a session", () => {
    expect(checkTarget({ pid: 8884, kind: "interactive" }, host, shell, ME).ok).toBe(false);
  });
  test("a PID that is no longer Claude (reused) is left alone", () => {
    expect(checkTarget({ pid: 7001, kind: "interactive" }, { ...terminal, argv: ["/usr/bin/python3", "x.py"] }, shell, ME)).toMatchObject({ ok: false });
  });
  test("another user's process is left alone", () => {
    expect(checkTarget({ pid: 7001, kind: "interactive" }, { ...terminal, uid: 0 }, shell, ME).ok).toBe(false);
  });
  test("Command Center and its parents are left alone", () => {
    expect(checkTarget({ pid: 500, kind: "interactive" }, { ...terminal, pid: 500 }, shell, ME)).toMatchObject({ ok: false, error: expect.stringContaining("Command Center") });
  });
  test("a process that has ended", () => {
    expect(checkTarget({ pid: 7001, kind: "interactive" }, null, null, ME)).toMatchObject({ ok: false, error: expect.stringContaining("ended") });
  });
});

describe("ancestors and liveness", () => {
  const table: Record<number, Proc> = { 500: { ...terminal, pid: 500, ppid: 400 }, 400: { ...terminal, pid: 400, ppid: 1 } };
  const read = (pid: number) => table[pid] ?? null;
  test("Command Center's chain up to init", () => {
    expect([...ancestors(500, read)]).toEqual([500, 400]);
  });
  test("same PID with another start time counts as gone", () => {
    expect(sameProcAlive(500, "300", read)).toBe(true);
    expect(sameProcAlive(500, "999", read)).toBe(false);
    expect(sameProcAlive(77, "300", read)).toBe(false);
  });
});

describe("protected sessions", () => {
  const base: Session = { account: "work", kind: "background", cwd: "/x", startedAt: 0, needsYou: false };
  const cond: ConductorInfo = { enabled: true, account: "work", id: "abc12345", status: "running", error: null };
  test("the main chat is never stopped from here", () => {
    expect(protectedReason({ ...base, id: "abc12345" }, cond)).not.toBeNull();
    expect(protectedReason({ ...base, id: "other", name: "conductor" }, cond)).not.toBeNull();
    expect(protectedReason({ ...base, id: "abc12345", account: "home" }, cond)).toBeNull();
    expect(protectedReason({ ...base, id: "zzz" }, cond)).toBeNull();
    // Switched off: what still runs may be ended like any other.
    expect(protectedReason({ ...base, id: "other", name: "conductor" }, { ...cond, enabled: false, id: null, account: null })).toBeNull();
  });
});

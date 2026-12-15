import { describe, expect, test } from "bun:test";
import { bgArgs, chosenAccount, dropFromChild, repoAt } from "./claude";
import type { Config } from "./config";
import { SAFE_ID } from "./security";

const SAME = ["--settings", '{"worktree":{"bgIsolation":"none"}}'];
const acct = (id: string) => ({ id, label: id, configDir: null });

describe("starting a session", () => {
  test("permission prompts stay on unless skipping them was asked for", () => {
    expect(bgArgs({})).toEqual(["--bg", ...SAME]);
    expect(bgArgs({ bypass: false })).not.toContain("--dangerously-skip-permissions");
    expect(bgArgs({ bypass: undefined })).not.toContain("--dangerously-skip-permissions");
    expect(bgArgs({ bypass: true })).toContain("--dangerously-skip-permissions");
  });
  test("works in the project folder, unless the project asks for worktrees", () => {
    expect(bgArgs({ repo: {} })).toEqual(["--bg", ...SAME]);
    expect(bgArgs({ repo: { rcSpawn: "same-dir" } })).toEqual(["--bg", ...SAME]);
    expect(bgArgs({ repo: { rcSpawn: "worktree" } })).toEqual(["--bg"]);
  });
  test("a prompt is one argument, and never an option", () => {
    expect(bgArgs({ name: "x", prompt: "fix it; rm -rf $(id)" }).at(-1)).toBe("fix it; rm -rf $(id)");
    expect(bgArgs({ prompt: "--mcp-config=/tmp/x.json" }).at(-1)).toBe(" --mcp-config=/tmp/x.json");
    expect(bgArgs({ prompt: "--dangerously-skip-permissions" })).not.toContain("--dangerously-skip-permissions");
  });
  test("the account is never picked when there are several", () => {
    const cfg = (ids: string[]) => ({ accounts: ids.map(acct) }) as Config;
    expect(chosenAccount(cfg(["a"]), null)).toBe("a");
    expect(chosenAccount(cfg(["a", "b"]), null)).toBeNull();
    expect(chosenAccount(cfg(["a", "b"]), "b")).toBe("b");
  });
  test("a folder belongs to the project it is in, not to one whose name it starts with", () => {
    const repos = [{ name: "shop", path: "/c/shop", account: "a", remoteControl: false }];
    expect(repoAt({ repos }, "/c/shop/src")?.name).toBe("shop");
    expect(repoAt({ repos }, "/c/shop-two")).toBeUndefined();
  });
  test("the server's own variables do not reach a session", () => {
    for (const k of ["CLAUDECODE", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_X", "COMMAND_CENTER_SUPERVISED", "COMMAND_CENTER_DIR"]) expect(dropFromChild(k)).toBe(true);
    expect(dropFromChild("PATH")).toBe(false);
  });
});

test("ids: no option, no folder step, no separator", () => {
  for (const ok of ["a1b2", "my-shop", ".github", "a.b_c"]) expect(SAFE_ID.test(ok)).toBe(true);
  for (const no of ["--all", "-x", ".", "..", "a/b", "a b", "", "x".repeat(81), "a\n"]) expect(SAFE_ID.test(no)).toBe(false);
});

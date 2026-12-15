import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, lstatSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sameSecret } from "./security";

const home = mkdtempSync(join(tmpdir(), "cc-token-"));
const dir = join(home, "conf");
afterAll(() => rmSync(home, { recursive: true, force: true }));
const env = { PATH: process.env.PATH!, HOME: home, COMMAND_CENTER_DIR: dir };
const ROOT = join(import.meta.dir, "..");
const token = () => Bun.spawnSync([process.execPath, "-e", `console.log((await import(${JSON.stringify(join(ROOT, "src/config.ts"))})).token())`], { env }).stdout.toString().trim();

test("an empty or damaged token file is replaced, never accepted", () => {
  const first = token();
  expect(first).toMatch(/^[a-f0-9]{48}$/);
  expect(token()).toBe(first);
  for (const bad of ["", "\n", "abc", first.slice(0, 20)]) {
    writeFileSync(join(dir, "token"), bad);
    const next = token();
    expect(next).toMatch(/^[a-f0-9]{48}$/);
    expect(readFileSync(join(dir, "token"), "utf8").trim()).toBe(next);
  }
  expect(statSync(join(dir, "token")).mode & 0o777).toBe(0o600);
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
});
test("no secret matches a missing or empty one", () => {
  expect(sameSecret(undefined, "")).toBe(false);
  expect(sameSecret("", "")).toBe(false);
  expect(sameSecret("a", "b")).toBe(false);
  expect(sameSecret("a", "a")).toBe(true);
});

test("hooks and status line: added beside the owner's own, kept private, taken out again, links followed", () => {
  const acct = join(home, ".claude");
  mkdirSync(acct);
  const real = join(home, "dotfiles-settings.json");
  const mine = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }, { hooks: [{ type: "http", url: "http://127.0.0.1:9999/hooks/x" }] }] } };
  writeFileSync(real, JSON.stringify(mine), { mode: 0o644 });
  symlinkSync(real, join(acct, "settings.json"));
  const script = (name: string, ...a: string[]) => Bun.spawnSync([process.execPath, join(ROOT, "scripts", name), ...a], { env }).exitCode;
  const now = () => JSON.parse(readFileSync(real, "utf8"));
  expect(script("install-hooks.ts")).toBe(0);
  expect(script("install-statusline.ts")).toBe(0);
  expect(lstatSync(join(acct, "settings.json")).isSymbolicLink()).toBe(true);
  expect(statSync(real).mode & 0o077).toBe(0);
  expect(now().hooks.Stop).toHaveLength(3);
  expect(now().statusLine.command).toEndWith("/bin/cc-statusline'");
  expect(JSON.stringify(now())).not.toContain(readFileSync(join(dir, "token"), "utf8").trim());
  const copies = readdirSync(home).filter((f) => f.includes(".cc-backup-"));
  expect(JSON.parse(readFileSync(join(home, copies.sort()[0]), "utf8"))).toEqual(mine);
  expect(script("install-hooks.ts")).toBe(0);
  expect(readdirSync(home).filter((f) => f.includes(".cc-backup-")).sort()).toEqual(copies);
  script("install-hooks.ts", "--remove");
  script("install-statusline.ts", "--remove");
  expect(now()).toEqual(mine);
  writeFileSync(real, JSON.stringify({ statusLine: { type: "command", command: "cat | /x/bin/cc-statusline" } }));
  script("install-statusline.ts");
  script("install-statusline.ts", "--remove");
  expect(now().statusLine.command).toBe("cat | /x/bin/cc-statusline");
});

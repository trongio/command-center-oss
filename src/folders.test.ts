import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Guard, MAX_ENTRIES, crumbs, findRepos, guardFor, listFolder, projectName, safeFolder, slugOf, tilde, trustState } from "./folders";
import { trustFolder } from "./projects";

let base: string;
let home: string;
let g: Guard;

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "cc-folders-")));
  home = join(base, "home", "dev");
  for (const d of ["code/shop/.git", "code/shop/src", "code/notes", "Documents", ".ssh", ".gnupg", ".claude/projects", ".claude-work", ".config/command-center", ".config/sops/age", ".config/tool/secrets", ".config/tool/notes", ".config/app", ".cache", "accounts/second/projects", "many"]) mkdirSync(join(home, d), { recursive: true });
  mkdirSync(join(base, "outside", "deep"), { recursive: true });
  writeFileSync(join(home, "a-file.txt"), "x");
  writeFileSync(join(base, "outside", "secret.txt"), "x");
  symlinkSync(join(base, "outside"), join(home, "link-out"));
  symlinkSync(join(home, "code", "shop"), join(home, "link-in"));
  symlinkSync(join(home, ".ssh"), join(home, "link-keys"));
  symlinkSync(join(home, "a-file.txt"), join(home, "link-file"));
  symlinkSync(join(home, "nowhere"), join(home, "link-broken"));
  for (let i = 0; i < MAX_ENTRIES + 5; i++) mkdirSync(join(home, "many", `d${String(i).padStart(4, "0")}`));
  g = guardFor(home, [join(home, "accounts", "second")]);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const ok = async (p: string) => {
  const r = await safeFolder(p, g);
  return "path" in r ? r.path : `${r.status}`;
};

describe("which folders may be used", () => {
  test("the home folder and folders under it, however they are written", async () => {
    expect(await ok("~")).toBe(home);
    expect(await ok("~/code/shop")).toBe(join(home, "code", "shop"));
    expect(await ok(join(home, "code", "shop"))).toBe(join(home, "code", "shop"));
    expect(await ok("code/shop/")).toBe(join(home, "code", "shop"));
    expect(await ok("~/code/../code/./shop")).toBe(join(home, "code", "shop"));
    expect(await ok("~/.config/app")).toBe(join(home, ".config", "app"));
    expect(await ok("~/.config/tool/notes")).toBe(join(home, ".config", "tool", "notes"));
  });
  test("going up and out is refused", async () => {
    for (const p of ["~/..", "~/../..", "~/../../etc", "~/code/../../..", "../outside", "/", "/etc", "/tmp", join(base, "outside"), join(base, "outside", "deep"), `${home}/../dev-other`, join(base, "home")]) expect(await ok(p)).toBe("403");
  });
  test("a link is followed first: out of home is refused, inside home gives the real folder", async () => {
    expect(await ok("~/link-out")).toBe("403");
    expect(await ok("~/link-out/deep")).toBe("403");
    expect(await ok("~/link-in")).toBe(join(home, "code", "shop"));
    expect(await ok("~/link-in/src")).toBe(join(home, "code", "shop", "src"));
    expect(await ok("~/link-keys")).toBe("403");
    expect(await ok("~/link-broken")).toBe("404");
  });
  test("folders with sign-ins and keys are refused, and so is everything inside them", async () => {
    for (const p of ["~/.ssh", "~/.gnupg", "~/.claude", "~/.claude/projects", "~/.claude-work", "~/.config/command-center", "~/.config/sops", "~/.config/sops/age", "~/.config/tool/secrets", "~/accounts/second", "~/accounts/second/projects", "~/code/shop/.git"]) expect(await ok(p)).toBe("403");
  });
  test("missing folders, files and odd input", async () => {
    expect(await ok("~/nope")).toBe("404");
    expect(await ok("~/a-file.txt")).toBe("400");
    expect(await ok("~/link-file")).toBe("400");
    expect(await ok("")).toBe("400");
    expect(await ok("~/code\u0000/shop")).toBe("400");
    expect(await ok("~/code\nshop")).toBe("400");
    expect(await ok("x".repeat(2000))).toBe("400");
    // Outside home the answer does not say whether the folder exists.
    expect(await ok("/no/such/folder")).toBe("403");
    expect(await ok(join(base, "outside", "secret.txt"))).toBe("403");
  });
});

describe("the folder list", () => {
  test("folder names only: no files, no hidden ones, no link that leads out or to a file", async () => {
    const l = await listFolder(home, g);
    expect(l.dirs.map((d) => d.name)).toEqual(["accounts", "code", "Documents", "link-in", "many"]);
    expect(l.truncated).toBe(false);
    expect(l.dirs.find((d) => d.name === "link-in")?.git).toBe(true);
  });
  test("hidden folders when asked for, still without the refused ones", async () => {
    const names = (await listFolder(home, g, true)).dirs.map((d) => d.name);
    expect(names).toContain(".config");
    expect(names).toContain(".cache");
    for (const n of [".ssh", ".gnupg", ".claude", ".claude-work", "link-keys", "link-out", "link-file", "link-broken", "a-file.txt"]) expect(names).not.toContain(n);
    expect((await listFolder(join(home, ".config"), g, true)).dirs.map((d) => d.name)).toEqual(["app", "tool"]);
    expect((await listFolder(join(home, ".config", "tool"), g, true)).dirs.map((d) => d.name)).toEqual(["notes"]);
    expect((await listFolder(join(home, "accounts"), g, true)).dirs).toEqual([]);
    expect((await listFolder(join(home, "code", "shop"), g, true)).dirs.map((d) => d.name)).toEqual(["src"]);
  });
  test("git folders are marked, and a long list is cut", async () => {
    expect((await listFolder(join(home, "code"), g)).dirs).toEqual([{ name: "notes", git: false }, { name: "shop", git: true }]);
    const many = await listFolder(join(home, "many"), g);
    expect(many.dirs).toHaveLength(MAX_ENTRIES);
    expect(many.truncated).toBe(true);
    expect(await listFolder(join(home, "nope"), g)).toEqual({ dirs: [], truncated: false });
  });
  test("words for a path", () => {
    expect(tilde(home, home)).toBe("~");
    expect(tilde(join(home, "code", "shop"), home)).toBe("~/code/shop");
    expect(crumbs(join(home, "code", "shop"), home).map((c) => c.name)).toEqual(["Home", "code", "shop"]);
    expect(crumbs(home, home)).toEqual([{ name: "Home", path: home }]);
    expect(slugOf("/home/dev/my_app.v2")).toBe("-home-dev-my-app-v2");
  });
});

describe("trust", () => {
  test("a folder is trusted when it or a folder above it is, for that account only", () => {
    const one = join(base, "one.json");
    const two = join(base, "two.json");
    const before = { userID: "keep", projects: { "/home/dev": { hasTrustDialogAccepted: true, allowedTools: ["x"] }, "/srv/app": { hasTrustDialogAccepted: false } } };
    writeFileSync(one, JSON.stringify(before), { mode: 0o600 });
    writeFileSync(two, JSON.stringify({ projects: {} }), { mode: 0o600 });
    expect(trustState(one, "/home/dev")).toBe("trusted");
    expect(trustState(one, "/home/dev/code/shop")).toBe("trusted");
    expect(trustState(one, "/home/developer")).toBe("untrusted");
    expect(trustState(one, "/srv/app")).toBe("untrusted");
    expect(trustState(two, "/home/dev/code/shop")).toBe("untrusted");
    expect(trustState(join(base, "missing.json"), "/home/dev")).toBe("no-file");
    writeFileSync(join(base, "bad.json"), "{not json");
    expect(trustState(join(base, "bad.json"), "/home/dev")).toBe("untrusted");

    // Saying yes writes one flag into one account's file, after a copy, and nothing else changes.
    expect(trustFolder(two, "/home/dev/code/shop")).toBe("trusted");
    expect(trustState(two, "/home/dev/code/shop")).toBe("trusted");
    expect(trustState(two, "/home/dev/code/shop/src")).toBe("trusted");
    expect(trustState(two, "/home/dev/code")).toBe("untrusted");
    expect(JSON.parse(readFileSync(two, "utf8"))).toEqual({ projects: { "/home/dev/code/shop": { hasTrustDialogAccepted: true } } });
    expect(JSON.parse(readFileSync(`${two}.cc-backup`, "utf8"))).toEqual({ projects: {} });
    expect(statSync(two).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(one, "utf8"))).toEqual(before);
    expect(trustFolder(two, "/home/dev/code/shop")).toBe("already");
  });
});

describe("folders as projects", () => {
  test("a name that is free, safe and recognisable", () => {
    expect(projectName("/h/code/site", [])).toBe("site");
    expect(projectName("/h/work/site", ["site"])).toBe("work-site");
    expect(projectName("/h/work/site", ["Site", "work-site"])).toBe("site-2");
    expect(projectName("/h/My Café Site", [])).toBe("My-Cafe-Site");
    expect(projectName("/h/--all", [])).toBe("all");
    expect(projectName("/h/...", [])).toBe("project");
    expect(projectName("/h/x".padEnd(300, "x"), [])).toHaveLength(60);
  });
  test("the repositories it offers: not hidden, not behind links, not where keys live", async () => {
    mkdirSync(join(home, ".hidden", ".git"), { recursive: true });
    mkdirSync(join(home, "code", "shop", "packages", "inner", ".git"), { recursive: true });
    mkdirSync(join(home, "code", "node_modules", "dep", ".git"), { recursive: true });
    mkdirSync(join(home, "accounts", "second", "repo", ".git"), { recursive: true });
    mkdirSync(join(home, "a", "b", "c", "d", ".git"), { recursive: true });
    expect(await findRepos(g)).toEqual([join(home, "code", "shop")]);
  });
});

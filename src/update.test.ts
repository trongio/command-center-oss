import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Place, apply, boot, check, confirm, readState, rollback, stage, writeState } from "./update-core";
import { UPDATE_SOURCE } from "./update-source";

// A bare repository on disk stands in for the public one, and a ten line server for Command Center.
// `file` is allowed as a transport here only: the shipped source allows https and nothing else.

const root = realpathSync(mkdtempSync(join(tmpdir(), "cc-update-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sh = (cwd: string, ...argv: string[]) => {
  const r = Bun.spawnSync(argv, { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH!, HOME: root, TMPDIR: tmpdir(), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" } });
  if (r.exitCode !== 0) throw new Error(`${argv.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
};

const SERVER = (v: string) => `import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
for (const d of ["node_modules", "web/dist"]) { mkdirSync(d, { recursive: true }); writeFileSync(d + "/v", "${v}"); }
const dir = process.env.COMMAND_CENTER_DIR;
const cfg = JSON.parse(readFileSync(dir + "/config.json", "utf8"));
writeFileSync(dir + "/token", "abc");
Bun.serve({ hostname: "127.0.0.1", port: cfg.port, fetch(r) {
  if (r.headers.get("authorization") !== "Bearer abc") return new Response("no", { status: 401 });
  return new URL(r.url).pathname === "/" ? new Response('<div id="root"></div>') : Response.json({ sessions: [] });
} });
`;
const BROKEN = `console.log("startup: building the page"); console.error("startup: building the page failed (exit 1)"); process.exit(1);\n`;

type World = { place: Place; dev: string; url: string; commit: (v: string, o?: { key?: string | null; files?: Record<string, string> }) => string; at: () => string; built: () => string };
let n = 0;
const key = (name: string) => join(root, name);

function world(over: Partial<Place["source"]> = {}): World {
  const base = join(root, `w${++n}`);
  const bare = join(base, "public.git");
  const dev = join(base, "dev");
  const here = join(base, "install");
  mkdirSync(dev, { recursive: true });
  sh(base, "git", "init", "-q", "--bare", "-b", "main", bare);
  sh(dev, "git", "init", "-q", "-b", "main");
  sh(dev, "git", "remote", "add", "origin", bare);
  const commit: World["commit"] = (v, o = {}) => {
    mkdirSync(join(dev, "src"), { recursive: true });
    const files = { "src/server.ts": SERVER(v), version: v, ".gitignore": "node_modules\nweb/dist\n.update\n", "update-signers": `owner namespaces="git" ${readFileSync(`${key("good")}.pub`, "utf8")}`, ...o.files };
    for (const [f, text] of Object.entries(files)) (mkdirSync(join(dev, f, ".."), { recursive: true }), writeFileSync(join(dev, f), text));
    sh(dev, "git", "add", "-A");
    const sign = o.key === undefined ? key("good") : o.key;
    sh(dev, "git", ...(sign ? ["-c", "gpg.format=ssh", "-c", `user.signingkey=${sign}`] : []), "commit", "-q", ...(sign ? ["-S"] : []), "-m", `version ${v}`);
    sh(dev, "git", "push", "-q", "origin", "main");
    return sh(dev, "git", "rev-parse", "HEAD");
  };
  commit("one");
  sh(base, "git", "clone", "-q", bare, here);
  for (const d of ["node_modules", "web/dist"]) (mkdirSync(join(here, d), { recursive: true }), writeFileSync(join(here, d, "v"), "one"));
  const configDir = join(base, "config");
  mkdirSync(configDir);
  writeFileSync(join(configDir, "config.json"), JSON.stringify({ port: 1, accounts: [], mine: "kept" }));
  const url = `file://${bare}`;
  return { place: { root: here, configDir, bun: process.execPath, source: { ...UPDATE_SOURCE, url, protocols: ["file"], ...over } }, dev, url, commit, at: () => readFileSync(join(here, "version"), "utf8"), built: () => readFileSync(join(here, "node_modules", "v"), "utf8") + readFileSync(join(here, "web/dist", "v"), "utf8") };
}

/** Check, build and mark ready, as src/update.ts does. */
async function prepare(p: Place) {
  const f = check(p);
  if (f.result !== "ready") throw new Error(`${f.result}: ${f.message}`);
  const b = await stage(p, f.to!, 20_000);
  if (b.ok) writeState(p, { ...readState(p), ready: { from: f.from!, to: f.to!, changes: f.changes!, notes: f.notes!, at: 1 } });
  return b;
}

beforeAll(() => {
  for (const k of ["good", "other"]) sh(root, "ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", k, "-f", key(k));
});

describe("looking for an update", () => {
  test("nothing new, then something new", () => {
    const w = world();
    expect(check(w.place)).toMatchObject({ result: "current" });
    const to = w.commit("two");
    expect(check(w.place)).toMatchObject({ result: "ready", to, changes: [{ subject: "version two" }] });
    expect(w.at()).toBe("one");
  });
  test("changed files: left alone, untouched", () => {
    const w = world();
    w.commit("two");
    writeFileSync(join(w.place.root, "version"), "mine");
    expect(check(w.place)).toMatchObject({ result: "skipped", message: expect.stringContaining("were changed on this computer") });
    expect(w.at()).toBe("mine");
  });
  test("commits of its own: diverged, left alone", () => {
    const w = world();
    w.commit("two");
    writeFileSync(join(w.place.root, "note"), "x");
    sh(w.place.root, "git", "add", "note");
    sh(w.place.root, "git", "commit", "-qm", "mine");
    expect(check(w.place)).toMatchObject({ result: "skipped", message: expect.stringContaining("not in the official version") });
  });
  test("another branch", () => {
    const w = world();
    sh(w.place.root, "git", "checkout", "-qb", "work");
    expect(check(w.place)).toMatchObject({ result: "skipped", message: expect.stringContaining("branch work") });
  });
  test("offline: says so and changes nothing", () => {
    const w = world();
    w.place.source.url = "file:///nowhere/at/all.git";
    expect(check(w.place).result).toBe("offline");
    expect(boot(w.place)).toBeNull();
  });
  test("only the allowed transport, whatever the address says", () => {
    const w = world({ protocols: ["https"] });
    expect(check(w.place)).toMatchObject({ result: "skipped", message: expect.stringContaining("not an https address") });
  });
  test("the user's own git settings cannot send it elsewhere", () => {
    const w = world();
    w.commit("two");
    writeFileSync(join(root, ".gitconfig"), `[url "file:///nowhere/"]\n\tinsteadOf = ${w.url.slice(0, 20)}\n`);
    const home = process.env.HOME;
    process.env.HOME = root;
    try {
      expect(check(w.place).result).toBe("ready");
    } finally {
      process.env.HOME = home;
      rmSync(join(root, ".gitconfig"));
    }
  });
  test("the shipped source: https only, signed only, and nothing until the maintainer fills it in", () => {
    expect(UPDATE_SOURCE).toMatchObject({ protocols: ["https"], requireSigned: true, branch: "main" });
    const w = world({ url: "https://github.com/OWNER/command-center.git", protocols: ["https"] });
    expect(check(w.place)).toMatchObject({ result: "skipped", message: expect.stringContaining("no update address") });
  });
});

describe("signatures", () => {
  test("unsigned and signed by someone else are both refused", () => {
    const a = world();
    a.commit("two", { key: null });
    expect(check(a.place)).toMatchObject({ result: "failed", message: expect.stringContaining("not signed") });
    const b = world();
    b.commit("two", { key: key("other") });
    expect(check(b.place)).toMatchObject({ result: "failed", message: expect.stringContaining("not signed with the key") });
  });
  test("an update cannot bring its own key", () => {
    const w = world();
    w.commit("two", { key: key("other"), files: { "update-signers": `owner namespaces="git" ${readFileSync(`${key("other")}.pub`, "utf8")}` } });
    expect(check(w.place).result).toBe("failed");
  });
  test("a new key arrives in a commit signed with the old one", async () => {
    const w = world();
    const both = ["good", "other"].map((k) => `${k} namespaces="git" ${readFileSync(`${key(k)}.pub`, "utf8")}`).join("");
    w.commit("two", { files: { "update-signers": both } });
    expect(await prepare(w.place)).toEqual({ ok: true });
    boot(w.place);
    confirm(w.place);
    w.commit("three", { key: key("other"), files: { "update-signers": both } });
    expect(check(w.place).result).toBe("ready");
  });
  test("no key installed: no updates", () => {
    const w = world();
    writeFileSync(join(w.place.root, "update-signers"), "# none\n");
    expect(check(w.place)).toMatchObject({ result: "skipped", message: expect.stringContaining("no key") });
  });
  test("checked again at the switch", async () => {
    const w = world();
    w.commit("two");
    await prepare(w.place);
    const s = readState(w.place);
    const bad = w.commit("three", { key: key("other") });
    check(w.place);
    writeState(w.place, { ...s, ready: { ...s.ready!, to: bad } });
    expect(apply(w.place)).toContain("not signed with the key");
    expect(w.at()).toBe("one");
  });
});

describe("switching", () => {
  test("a normal update: built beside, switched at launch, kept once it is up", async () => {
    const w = world();
    const to = w.commit("two");
    expect(await prepare(w.place)).toEqual({ ok: true });
    expect([w.at(), w.built()]).toEqual(["one", "oneone"]);
    expect(boot(w.place)).toContain(to.slice(0, 9));
    expect([w.at(), w.built()]).toEqual(["two", "twotwo"]);
    expect(confirm(w.place)).toBe(true);
    expect(readState(w.place)).toMatchObject({ last: { result: "updated", to } });
    expect(existsSync(join(w.place.root, ".update"))).toBe(false);
    expect(JSON.parse(readFileSync(join(w.place.configDir, "config.json"), "utf8"))).toEqual({ port: 1, accounts: [], mine: "kept" });
    expect(sh(w.place.root, "git", "status", "--porcelain")).toBe("");
    expect(check(w.place).result).toBe("current");
  });
  test("a build that fails never reaches the running version, and is not tried again by itself", async () => {
    const w = world();
    const to = w.commit("two", { files: { "src/server.ts": BROKEN } });
    const b = await prepare(w.place);
    expect(b).toMatchObject({ ok: false, reason: expect.stringContaining("building the page failed") });
    expect([w.at(), w.built()]).toEqual(["one", "oneone"]);
    writeState(w.place, { failed: { sha: to, at: 1, reason: "x" } });
    expect(check(w.place).result).toBe("skipped");
    expect(check(w.place, true).result).toBe("ready");
    w.commit("three");
    expect(check(w.place).result).toBe("ready");
  });
  test("a version that does not stay up is undone after two launches, with what it was built with", async () => {
    const w = world();
    const from = sh(w.place.root, "git", "rev-parse", "HEAD");
    const to = w.commit("two");
    await prepare(w.place);
    boot(w.place);
    expect(boot(w.place)).toBeNull();
    expect(boot(w.place)).toContain("went back");
    expect([w.at(), w.built()]).toEqual(["one", "oneone"]);
    expect(sh(w.place.root, "git", "rev-parse", "HEAD")).toBe(from);
    expect(sh(w.place.root, "git", "symbolic-ref", "--short", "HEAD")).toBe("main");
    expect(readState(w.place)).toMatchObject({ failed: { sha: to }, last: { result: "rolled-back" } });
    expect(check(w.place).result).toBe("skipped");
    expect(boot(w.place)).toBeNull();
  });
  test("files changed between preparing and the switch: dropped, not overwritten", async () => {
    const w = world();
    w.commit("two");
    await prepare(w.place);
    writeFileSync(join(w.place.root, "version"), "mine");
    expect(boot(w.place)).toContain("were changed on this computer");
    expect(w.at()).toBe("mine");
    expect(readState(w.place).ready).toBeUndefined();
  });
  test("a file git does not know is never written over", async () => {
    const w = world();
    w.commit("two", { files: { "notes.txt": "theirs" } });
    await prepare(w.place);
    writeFileSync(join(w.place.root, "notes.txt"), "mine");
    boot(w.place);
    expect(readFileSync(join(w.place.root, "notes.txt"), "utf8")).toBe("mine");
    expect([w.at(), w.built()]).toEqual(["one", "oneone"]);
    expect(readState(w.place).last?.result).toBe("rolled-back");
  });
  test("going back never throws away an edit made after the update", async () => {
    const w = world();
    w.commit("two");
    await prepare(w.place);
    boot(w.place);
    writeFileSync(join(w.place.root, "version"), "mine");
    expect(rollback(w.place, "it broke")).toContain("could not go back by itself");
    expect(w.at()).toBe("mine");
  });
  test("switched off while an update was waiting: the next launch drops it, unless it was asked for", async () => {
    const w = world();
    w.commit("two");
    await prepare(w.place);
    const off = JSON.stringify({ port: 1, updates: { enabled: false } });
    // Settings that cannot be read count as off too.
    for (const settings of ['{"port": 1, "upda', off]) {
      writeFileSync(join(w.place.configDir, "config.json"), settings);
      expect(boot(w.place)).toContain("updates are off");
      expect(w.at()).toBe("one");
      expect(readState(w.place).ready).toBeUndefined();
      writeFileSync(join(w.place.configDir, "config.json"), off);
      await prepare(w.place);
    }
    const s = readState(w.place);
    writeState(w.place, { ...s, ready: { ...s.ready!, asked: true } });
    boot(w.place);
    expect(w.at()).toBe("two");
  });
  test("a file git ignores is not written over either", async () => {
    const w = world();
    writeFileSync(join(w.place.root, ".git", "info", "exclude"), "notes.log\n");
    writeFileSync(join(w.place.root, "notes.log"), "mine");
    w.commit("two", { files: { "notes.log": "theirs" } });
    await prepare(w.place);
    boot(w.place);
    expect(readFileSync(join(w.place.root, "notes.log"), "utf8")).toBe("mine");
    expect(w.at()).toBe("one");
  });
  test("interrupted before git moved: not called an update", async () => {
    const w = world();
    w.commit("two");
    await prepare(w.place);
    const s = readState(w.place);
    writeState(w.place, { pending: { ...s.ready!, boots: 1 } });
    expect(confirm(w.place)).toBe(false);
    expect(readState(w.place)).toEqual({});
  });
});

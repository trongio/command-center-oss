import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Account } from "./config";
import { type Env, type Exec, type ProjectSpec, createGithubRepo, exec, imageKind, installer, newJob, planSteps, rateLimited, runJob, trustFolder } from "./projects";

// The tests make real commits in temp folders; give git an identity that is nobody's.
Object.assign(process.env, { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" });

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cc-projects-"));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const spec = (over: Partial<ProjectSpec> = {}): ProjectSpec => ({ name: "bike-shop", about: "Shop for bike parts.", template: "static", github: false, remote: false, ...over });

/** A world in a temp dir: repos folder, an account with a .claude.json, and stubs for config and systemd. */
function world(over: Partial<Env> = {}) {
  const root = tmp();
  const reposRoot = join(root, "repos");
  const acct = join(root, "acct");
  mkdirSync(reposRoot);
  mkdirSync(acct);
  writeFileSync(join(acct, ".claude.json"), JSON.stringify({ userID: "keep-me", projects: { "/somewhere/else": { hasTrustDialogAccepted: true, allowedTools: ["x"] } } }), { mode: 0o600 });
  const account: Account = { id: "t", label: "Test", configDir: acct };
  const saved: unknown[] = [];
  const started: string[] = [];
  const env: Env = {
    reposRoot,
    account,
    exec,
    saveRepo: (r) => void saved.push(r),
    startRemote: async (n) => (started.push(n), { code: 0, err: "" }),
    ...over,
  };
  return { root, reposRoot, acct, env, saved, started };
}

describe("plan", () => {
  test("GitHub is a step only when asked for", () => {
    expect(planSteps(spec()).map((s) => s.id)).toEqual(["folder", "scaffold", "claude-md", "git", "trust", "config"]);
    expect(planSteps(spec({ github: true })).map((s) => s.id)).toContain("github");
    expect(planSteps(spec({ remote: true })).map((s) => s.id)).toContain("remote");
  });
  test("installers are argv arrays with the name as its own argument", () => {
    expect(installer(spec({ template: "laravel" }))).toEqual(["laravel", "new", "bike-shop", "--no-interaction", "--database=sqlite", "--pest"]);
    expect(installer(spec({ template: "bun" }))).toEqual(["bun", "init", "--yes", "--react=tailwind", "bike-shop"]);
    expect(installer(spec({ template: "remotion" }))?.slice(0, 3)).toEqual(["bun", "x", "create-video@4.0.543"]);
    expect(installer(spec({ template: "clone", cloneUrl: "https://github.com/o/r" }))).toEqual(["git", "clone", "--", "https://github.com/o/r", "bike-shop"]);
    expect(installer(spec({ template: "static" }))).toBeNull();
  });
});

describe("create a project", () => {
  test("static site: folder, skeleton, CLAUDE.md, first commit, trust, config, host", async () => {
    const w = world();
    const s = spec({ color: "#62c37a", remote: true });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.ok).toBe(true);
    expect(job.ready).toBe(true);
    expect(job.steps.map((x) => `${x.id}:${x.status}`)).toEqual(["folder:done", "scaffold:done", "claude-md:done", "git:done", "trust:done", "config:done", "remote:done"]);
    const path = join(w.reposRoot, "bike-shop");
    for (const f of ["index.html", "styles.css", "README.md", ".gitignore", "CLAUDE.md", ".git"]) expect(existsSync(join(path, f))).toBe(true);
    expect(readFileSync(join(path, "CLAUDE.md"), "utf8")).toContain("Shop for bike parts.");
    expect((await exec(["git", "-C", path, "log", "--oneline"])).out).toContain("Start bike-shop");
    expect((await exec(["git", "-C", path, "status", "--porcelain"])).out).toBe("");
    expect(w.saved).toEqual([{ name: "bike-shop", path, account: "t", remoteControl: true, color: "#62c37a" }]);
    expect(w.started).toEqual(["bike-shop"]);
    const trust = JSON.parse(readFileSync(join(w.acct, ".claude.json"), "utf8"));
    expect(trust.projects[path]).toEqual({ hasTrustDialogAccepted: true });
    expect(trust.userID).toBe("keep-me");
  });
  test("Remote Control stays off unless it was asked for", async () => {
    const w = world();
    const s = spec({ template: "empty" });
    await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(w.saved[0]).toMatchObject({ remoteControl: false });
    expect(w.started).toEqual([]);
  });
  test("refuses a folder that exists and leaves it alone", async () => {
    const w = world();
    mkdirSync(join(w.reposRoot, "bike-shop"));
    writeFileSync(join(w.reposRoot, "bike-shop", "keep.txt"), "mine");
    const job = await runJob(newJob(spec(), w.reposRoot, "t"), spec(), w.env);
    expect(job.ok).toBe(false);
    expect(job.steps[0]).toMatchObject({ id: "folder", status: "failed" });
    expect(job.error).toContain("already exists");
    expect(readFileSync(join(w.reposRoot, "bike-shop", "keep.txt"), "utf8")).toBe("mine");
    expect(w.saved).toEqual([]);
  });
  test("a failing installer stops the job and removes what it made", async () => {
    const calls: string[][] = [];
    const failing: Exec = async (argv, o) => {
      calls.push(argv);
      if (argv[0] === "laravel") {
        mkdirSync(join(o!.cwd!, "bike-shop"));
        return { code: 1, out: "Composer could not resolve packages" };
      }
      return exec(argv, o);
    };
    const w = world({ exec: failing });
    const s = spec({ template: "laravel" });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.ok).toBe(false);
    expect(job.steps.find((x) => x.id === "scaffold")).toMatchObject({ status: "failed" });
    expect(job.error).toContain("Composer could not resolve packages");
    expect(existsSync(join(w.reposRoot, "bike-shop"))).toBe(false);
    expect(w.saved).toEqual([]);
    expect(w.started).toEqual([]);
    expect(calls[0]).toEqual(["laravel", "new", "bike-shop", "--no-interaction", "--database=sqlite", "--pest"]);
  });
  test("a missing installer says so", async () => {
    const w = world({ exec: async (argv, o) => (argv[0] === "laravel" ? { code: 127, out: "not found" } : exec(argv, o)) });
    const s = spec({ template: "laravel" });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.error).toContain("laravel is not installed");
  });
  test("GitHub rate limit: the project is still created, the step says to try later", async () => {
    const w = world({ exec: async (argv, o) => (argv[0] === "gh" ? { code: 1, out: "HTTP 403: You have exceeded a secondary rate limit. Please wait a few minutes." } : exec(argv, o)) });
    const s = spec({ github: true });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.ok).toBe(true);
    expect(job.steps.find((x) => x.id === "github")).toMatchObject({ status: "skipped" });
    expect(job.steps.find((x) => x.id === "github")!.detail).toContain("slow down");
    expect(w.saved.length).toBe(1);
  });
  test("GitHub is never called unless asked for, and is called private with argv", async () => {
    const gh: string[][] = [];
    const rec: Exec = async (argv, o) => (argv[0] === "gh" ? (gh.push(argv), { code: 0, out: "https://github.com/someone/bike-shop" }) : exec(argv, o));
    const a = world({ exec: rec });
    await runJob(newJob(spec(), a.reposRoot, "t"), spec(), a.env);
    expect(gh).toEqual([]);
    const b = world({ exec: rec });
    const s = spec({ github: true, about: 'Parts; "quoted" $(id)' });
    await runJob(newJob(s, b.reposRoot, "t"), s, b.env);
    expect(gh[0]).toEqual(["gh", "repo", "create", "bike-shop", "--private", "--source", join(b.reposRoot, "bike-shop"), "--remote", "origin", "--push", "--description", 'Parts; "quoted" $(id)']);
  });
  test("an account that never signed in: trust is skipped, the rest goes on", async () => {
    const w = world();
    rmSync(join(w.acct, ".claude.json"));
    const job = await runJob(newJob(spec(), w.reposRoot, "t"), spec(), w.env);
    expect(job.ok).toBe(true);
    expect(job.steps.find((x) => x.id === "trust")).toMatchObject({ status: "skipped" });
  });
  test("a host that does not start is reported, not fatal", async () => {
    const w = world({ startRemote: async () => ({ code: 1, err: "Unit claude-rc@bike-shop.service not found." }) });
    const s = spec({ remote: true });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.ok).toBe(true);
    expect(job.steps.find((x) => x.id === "remote")).toMatchObject({ status: "skipped" });
  });
});

describe("a cloned repository", () => {
  const source = async (make: (dir: string) => void) => {
    const dir = join(tmp(), "theirs");
    mkdirSync(dir);
    writeFileSync(join(dir, "file"), "x");
    make(dir);
    await exec(["git", "-C", dir, "init", "-b", "main"]);
    await exec(["git", "-C", dir, "add", "-A"]);
    await exec(["git", "-C", dir, "commit", "-m", "x"]);
    return dir;
  };
  const trusted = (acct: string, path: string) => JSON.parse(readFileSync(join(acct, ".claude.json"), "utf8")).projects[path]?.hasTrustDialogAccepted;
  test("is not trusted, and not put on the Claude app, until the owner says yes", async () => {
    const from = await source(() => {});
    const w = world();
    const s = spec({ template: "clone", cloneUrl: from, remote: true });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.ok).toBe(true);
    expect(trusted(w.acct, job.path)).toBeUndefined();
    expect(w.started).toEqual([]);
    expect(w.saved[0]).toMatchObject({ remoteControl: false });
    const y = world();
    const yes = { ...s, trust: true };
    const done = await runJob(newJob(yes, y.reposRoot, "t"), yes, y.env);
    expect(trusted(y.acct, done.path)).toBe(true);
    expect(y.started).toEqual(["bike-shop"]);
  });
  test("cannot make the job write through a link of its own", async () => {
    const from = await source((dir) => symlinkSync("../../planted", join(dir, "CLAUDE.md")));
    const w = world();
    const s = spec({ template: "clone", cloneUrl: from });
    const job = await runJob(newJob(s, w.reposRoot, "t"), s, w.env);
    expect(job.ok).toBe(true);
    expect(existsSync(join(w.root, "planted"))).toBe(false);
  });
});

describe("trust flag", () => {
  test("sets one flag, keeps everything else, leaves a backup, keeps the mode", () => {
    const dir = tmp();
    const file = join(dir, ".claude.json");
    const before = { numStartups: 7, projects: { "/a": { hasTrustDialogAccepted: false, allowedTools: ["Bash"] }, "/b": { lastCost: 1 } } };
    writeFileSync(file, JSON.stringify(before), { mode: 0o600 });
    expect(trustFolder(file, "/a")).toBe("trusted");
    const after = JSON.parse(readFileSync(file, "utf8"));
    expect(after).toEqual({ numStartups: 7, projects: { "/a": { hasTrustDialogAccepted: true, allowedTools: ["Bash"] }, "/b": { lastCost: 1 } } });
    expect(JSON.parse(readFileSync(file + ".cc-backup", "utf8"))).toEqual(before);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(trustFolder(file, "/a")).toBe("already");
    expect(trustFolder(join(dir, "missing.json"), "/a")).toBe("no-file");
  });
  test("a file that is not JSON is not replaced", () => {
    const file = join(tmp(), ".claude.json");
    writeFileSync(file, "{ not json");
    expect(() => trustFolder(file, "/a")).toThrow();
    expect(readFileSync(file, "utf8")).toBe("{ not json");
  });
});

describe("helpers", () => {
  test("rate limit wording from GitHub", () => {
    for (const s of ["API rate limit exceeded for user ID 1.", "You have exceeded a secondary rate limit", "HTTP 429", "was submitted too quickly"]) expect(rateLimited(s)).toBe(true);
    expect(rateLimited("name already exists on this account")).toBe(false);
  });
  test("gh not signed in is explained", async () => {
    const r = await createGithubRepo(async () => ({ code: 4, out: "To get started with GitHub CLI, please run:  gh auth login" }), "/x", "bike-shop", "Shop");
    expect(r).toMatchObject({ status: "skipped" });
    expect(r.detail).toContain("gh auth login");
  });
  test("logo images are recognised by their bytes", () => {
    expect(imageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("png");
    expect(imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(imageKind(new TextEncoder().encode("RIFF....WEBPVP8 "))).toBe("webp");
    expect(imageKind(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });
});

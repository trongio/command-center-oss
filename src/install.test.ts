import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UPDATE_URL } from "./update-source";

const ROOT = join(import.meta.dir, "..");
const text = readFileSync(join(ROOT, "install.sh"), "utf8");
const dir = mkdtempSync(join(tmpdir(), "cc-install-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const sh = (cwd: string, script: string) => Bun.spawnSync(["bash", "-c", script], { cwd, stdin: "ignore", env: { PATH: process.env.PATH!, HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" } });

/** Only the check from install.sh: running the uninstaller itself would reach this user's services. */
const untouched = (at: string) => sh(at, `${/^untouched\(\) \{[\s\S]*?^\}/m.exec(text)![0]}\nuntouched "$PWD"`).exitCode === 0;
let n = 0;
function clone() {
  const at = join(dir, `c${++n}`);
  const r = sh(dir, `set -e; mkdir -p src${n}; cd src${n}; git init -q -b main; printf 'node_modules/\nweb/dist/\n.update/\n*.log\n' > .gitignore; echo one > file; mkdir web; echo page > web/index.html; git add -A; git commit -qm one; cd ..; git clone -q src${n} ${at}; mkdir -p ${at}/node_modules ${at}/web/dist ${at}/.update; touch ${at}/node_modules/x ${at}/web/dist/x ${at}/.update/x`);
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return at;
}

test("uninstall offers to delete only a folder with nothing of the owner's in it", () => {
  expect(untouched(clone())).toBe(true);
  const changes: Record<string, string> = {
    "a changed file": "echo two > file",
    "a new file": "echo mine > mine",
    "an ignored file": "echo mine > notes.log",
    "a commit": "echo two > file; git commit -qam mine",
    "a commit on another branch": "git checkout -qb b; echo two > file; git commit -qam mine; git checkout -q main",
    "a commit on no branch": "git checkout -q --detach; echo two > file; git commit -qam mine",
    "a tagged commit": "git checkout -q --detach; echo two > file; git commit -qam mine; git tag t; git checkout -q main",
    "a hidden change": "git update-index --skip-worktree file; echo two > file",
    "a change git was told to ignore": "git update-index --assume-unchanged file; echo two > file",
    "a commit only in the log": "git checkout -q --detach; echo two > file; git commit -qam mine; git checkout -q main",
    "a stash": "echo two > file; git stash -q",
    "another worktree": "git worktree add -q ../wt$$ -b w",
    "a folder git cannot read": "rm .git/HEAD",
  };
  for (const [what, how] of Object.entries(changes)) {
    const at = clone();
    sh(at, how);
    expect([what, untouched(at)]).toEqual([what, false]);
  }
});
test("a copy that updated itself still counts as untouched", () => {
  const at = clone();
  sh(join(dir, `src${n}`), "echo two > file; git commit -qam two");
  sh(at, `git fetch -q ../src${n} +refs/heads/main:refs/command-center/update; git merge -q --ff-only refs/command-center/update`);
  expect(readFileSync(join(at, "file"), "utf8")).toBe("two\n");
  expect(untouched(at)).toBe(true);
});
test("a download that was cut off runs nothing", () => {
  mkdirSync(join(dir, "cut"));
  for (const at of [0.2, 0.5, 0.8, 0.99]) {
    const r = Bun.spawnSync(["bash", "-s", "--", "--yes"], { cwd: join(dir, "cut"), stdin: Buffer.from(text.slice(0, Math.floor(text.length * at))), env: { PATH: process.env.PATH!, HOME: join(dir, "cut") } });
    expect(r.stdout.toString()).toBe("");
  }
  expect(sh(join(dir, "cut"), "ls -A").stdout.toString()).toBe("");
});
test("one address everywhere: updater, installer and README (scripts/set-repo.sh writes them all)", () => {
  expect(text).toContain(`REPO_URL="${UPDATE_URL}"`);
  const path = UPDATE_URL.replace("https://github.com/", "").replace(/\.git$/, "");
  const raw = `https://raw.githubusercontent.com/${path}/main/install.sh`;
  expect(text).toContain(raw);
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  expect(readme.split(raw).length).toBe(3);
  writeFileSync(join(dir, "x"), "");
});

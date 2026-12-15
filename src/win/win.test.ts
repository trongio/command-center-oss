import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../config";
import { ancestors, checkTarget, sameProcAlive } from "../procs";
import { sddlProblem, sidIn } from "./acl";
import { ask, readStatus, takeAsks, writeStatus } from "./control";
import { ME, parseTable, splitCommandLine } from "./procs";
import { type Child, type World, hostCommand, hostEnv, launch, pause, supervisor } from "./supervisor";
import { oursOnWindows, programLine, startHidden, statuslineCommand, taskName, taskXml } from "./task";
import { untouched } from "./untouched";
import { branchOf, statusline } from "../../scripts/statusline";
import { scrub } from "../../scripts/windows-check";

// The Windows parts that can be tried on any system: what is asked of Windows' own programs, how their answers are
// read, and the supervisor with everything it touches passed in.

const tmp = mkdtempSync(join(tmpdir(), "cc-win-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const SID = "S-1-5-21-1111111111-2222222222-3333333333-1001";

test("who the owner is, from whoami", () => {
  expect(sidIn(`"pc\\me","${SID}"\r\n`)).toBe(SID);
  expect(sidIn('"AzureAD\\me","S-1-12-1-1-2-3-4"')).toBe("S-1-12-1-1-2-3-4");
  for (const bad of ["", "ERROR", '"pc\\me","S-1-1-0"', '"x","S-1-5-32-545"', `"x","${SID}" & calc`]) expect(sidIn(bad)).toBeNull();
});

test("the access list of the config folder is read back, and only the owner and Windows itself may be in it", () => {
  const ok = `O:${SID}G:${SID}D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;${SID})`;
  expect(sddlProblem(ok, SID, true)).toBeNull();
  expect(sddlProblem(`O:LAG:LAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;LA)`, SID.replace(/1001$/, "500"), true)).toBeNull();
  expect(sddlProblem(`${ok}S:AI(ML;;NW;;;LW)`, SID, true)).toBeNull();
  expect(sddlProblem(ok.replace(`O:${SID}`, "O:BA"), SID, true)).toBeNull();
  // A file takes its entries from the folder.
  expect(sddlProblem(`O:${SID}G:DUD:AI(A;ID;FA;;;SY)(A;ID;FA;;;${SID})`, SID, false)).toBeNull();
  for (const bad of [
    ok.replace("PAI", "AI"),
    ok.replace(`O:${SID}`, "O:S-1-5-21-9-9-9-1002"),
    ok.replace("D:PAI", "D:PAI(A;OICI;0x1200a9;;;BU)"),
    ok + "(A;;FR;;;S-1-5-21-9-9-9-1002)",
    `O:${SID}D:PAI(A;OICI;FA;;;SY)`,
    `O:${SID}D:PAI(A;OICI;FR;;;${SID})`,
    `O:${SID}D:NO_ACCESS_CONTROL`,
    `O:${SID}`,
    "O:LAG:LAD:P(A;OICI;FA;;;LA)",
    // An entry with a condition in it, and full access for everyone behind it.
    `${ok}(XA;;FR;;;BU;(Member_of {SID(BA)}))(A;;FA;;;WD)`,
    `${ok}x`,
    "",
  ]) expect([bad, typeof sddlProblem(bad, SID, true)]).toEqual([bad, "string"]);
});

test("command lines are split the way Windows programs do it", () => {
  const cases: [string, string[]][] = [
    ['"C:\\Program Files\\x.exe" a "b c" d', ["C:\\Program Files\\x.exe", "a", "b c", "d"]],
    ['x.exe "a\\"b" c\\\\d "e\\\\"', ["x.exe", 'a"b', "c\\\\d", "e\\"]],
    ['x.exe "" a""b', ["x.exe", "", "ab"]],
    ['x.exe "a""b"', ["x.exe", 'a"b']],
    ["x.exe  --name  shop", ["x.exe", "--name", "shop"]],
    ['x.exe --name="my shop"', ["x.exe", "--name=my shop"]],
    ["x.exe ", ["x.exe"]],
    ['"x.exe', ["x.exe"]],
  ];
  for (const [line, want] of cases) expect([line, splitCommandLine(line)]).toEqual([line, want]);
});

describe("stopping the right process", () => {
  const exe = "C:\\Users\\me\\.local\\bin\\claude.exe";
  const t = parseTable(
    JSON.stringify([
      { p: 4, q: 0, e: null, c: null, t: null, m: false },
      { p: 10, q: 4, e: "C:\\bun.exe", c: "bun supervisor.ts", t: "100", m: true },
      { p: 20, q: 10, e: "C:\\bun.exe", c: "bun server.ts", t: "200", m: true },
      { p: 30, q: 99, e: exe, c: `"${exe}"`, t: "300", m: true },
      { p: 40, q: 10, e: exe, c: `${exe} remote-control --name shop`, t: "150", m: true },
      { p: 50, q: 40, e: exe, c: `${exe} --print --sdk-url wss://x --session-id=1`, t: "400", m: true },
      { p: 60, q: 4, e: exe, c: exe, t: "300", m: false },
      { p: 70, q: 80, e: "C:\\x.exe", c: "x", t: "100", m: true },
      { p: 80, q: 4, e: "C:\\x.exe", c: "x", t: "500", m: true },
    ]),
  );
  const read = (pid: number) => t.get(pid) ?? null;
  const me = { uid: ME, protectedPids: ancestors(20, read) };
  test("only a Claude process of this user, never ourselves or a Remote Control host", () => {
    expect(checkTarget({ pid: 30, kind: "interactive" }, read(30), null, me)).toMatchObject({ ok: true, start: "300", via: "terminal" });
    expect(checkTarget({ pid: 50, kind: "interactive" }, read(50), read(40), me)).toMatchObject({ ok: true, via: "remote-control", rcHost: "shop" });
    for (const pid of [10, 20, 40, 60, 70, 999]) expect([pid, checkTarget({ pid, kind: "interactive" }, read(pid), null, me).ok]).toEqual([pid, false]);
  });
  test("a used number is not the same process, nor the same parent", () => {
    expect(sameProcAlive(30, "300", read)).toBe(true);
    expect(sameProcAlive(30, "299", read)).toBe(false);
    expect(read(70)!.ppid).toBe(0);
    expect(me.protectedPids.has(20) && me.protectedPids.has(10)).toBe(true);
  });
  test("an answer that is not one is an empty list", () => {
    for (const bad of ["", "nope", "null", "[null]", '[{"p":"1"}]']) expect(parseTable(bad).size).toBe(0);
  });
});

describe("the supervisor", () => {
  const cfg = { accounts: [{ id: "main", label: "", configDir: null }, { id: "work", label: "", configDir: "C:\\w" }], repos: [{ name: "shop", path: "C:\\shop", account: "work", remoteControl: true }, { name: "site", path: "C:\\site", account: "main", remoteControl: false }] } as unknown as Config;
  function world() {
    let now = 1_000_000;
    const asks: any[] = [];
    const started: string[] = [];
    const live = new Map<string, { end(code: number): void; stopped: boolean }>();
    let last: any;
    const child = (what: string): Child => {
      started.push(what);
      let end!: (n: number) => void;
      const exited = new Promise<number>((r) => (end = r));
      const c = { end, stopped: false };
      live.set(what, c);
      return { pid: started.length, exited, stop: () => ((c.stopped = true), end(0)) };
    };
    const w: World = { now: () => now, config: () => cfg, startServer: () => child("server"), startHost: (_c, n) => child(n), asks: () => asks.splice(0), report: (s) => (last = s), log: () => {} };
    return { w, asks, started, live, state: () => last, pass: (ms: number) => (now += ms) };
  }
  const servers = (x: { started: string[] }) => x.started.filter((n) => n === "server").length;
  test("runs the server and a host for every project that is switched on", async () => {
    const x = world();
    const s = supervisor(x.w);
    await s.step();
    expect(x.started).toEqual(["server", "shop"]);
    expect(x.state()).toMatchObject({ server: { state: "running" }, hosts: { shop: { state: "running" } } });
    cfg.repos[0].remoteControl = false;
    cfg.repos[1].remoteControl = true;
    await s.step();
    cfg.repos[0].remoteControl = true;
    cfg.repos[1].remoteControl = false;
    expect(x.live.get("shop")!.stopped).toBe(true);
    expect(x.started).toEqual(["server", "shop", "site"]);
  });
  test("what ends is started again, later each time", async () => {
    const x = world();
    const s = supervisor(x.w);
    await s.step();
    x.live.get("server")!.end(1);
    await Bun.sleep(1);
    await s.step();
    expect(servers(x)).toBe(1);
    x.pass(2_000);
    await s.step();
    expect(servers(x)).toBe(2);
    expect([1, 2, 3, 9, 50].map(pause)).toEqual([2_000, 4_000, 8_000, 300_000, 300_000]);
  });
  test("restart ends it first, stop ends everything and nothing starts after it", async () => {
    const x = world();
    const s = supervisor(x.w);
    await s.step();
    const first = x.live.get("server")!;
    x.asks.push("server");
    await s.step();
    expect(first.stopped).toBe(true);
    expect(servers(x)).toBe(2);
    x.asks.push("stop");
    await s.step();
    expect(s.over).toBe(true);
    expect([...x.live.values()].every((c) => c.stopped)).toBe(true);
    const n = x.started.length;
    await s.step();
    expect(x.started).toHaveLength(n);
  });
  test("only one of two that start at once keeps the lock, and a dead one's is taken over", async () => {
    const dir = join(tmp, "lock");
    const run = `const { only } = await import(${JSON.stringify(join(import.meta.dir, "supervisor.ts"))}); console.log(await only(150)); await Bun.sleep(400); process.exit(0)`;
    const go = () => Bun.spawn([process.execPath, "-e", run], { env: { PATH: process.env.PATH!, HOME: tmp, COMMAND_CENTER_DIR: dir }, stdout: "pipe", stderr: "inherit" });
    const said = async () => (await Promise.all([go(), go(), go()].map((p) => new Response(p.stdout).text()))).map((t) => t.trim()).sort();
    expect(await said()).toEqual(["false", "false", "true"]);
    // All of them are gone now, and their lock is old.
    writeFileSync(join(dir, "run", "lock"), "999999999");
    expect((await said()).filter((t) => t === "true")).toHaveLength(1);
  });
  test("a host's command line and environment", () => {
    const h = hostCommand(cfg, "shop", {})!;
    expect(h.argv).toEqual(["claude", "remote-control", "--no-create-session-in-dir", "--spawn", "same-dir", "--capacity", "6", "--name", "shop", "--permission-mode", "default"]);
    expect(h).toMatchObject({ cwd: "C:\\shop", configDir: "C:\\w" });
    expect(hostCommand(cfg, "nope", {})).toBeNull();
    const env = hostEnv(null, { PATH: "/x", CLAUDECODE: "1", CLAUDE_CODE_X: "1", CLAUDE_CONFIG_DIR: "y", COMMAND_CENTER_DIR: "z", KEEP: "1" });
    expect(Object.keys(env).sort()).toEqual(["KEEP", "PATH"]);
    expect(hostEnv("C:\\w", {}).CLAUDE_CONFIG_DIR).toBe("C:\\w");
  });
  test("a real program: its output goes to the log, and closing its input ends it", async () => {
    const c = launch([process.execPath, "-e", "console.log('up'); process.stdin.on('end', () => process.exit(7)).resume()"], { cwd: tmp, env: { PATH: process.env.PATH! }, log: join(tmp, "x.log"), patience: 5_000 });
    await Bun.sleep(400);
    c.stop();
    expect(await c.exited).toBe(7);
    expect(readFileSync(join(tmp, "x.log"), "utf8")).toBe("up\n");
  });
});

test("requests and status are files in the config folder", () => {
  const dir = join(tmp, "conf");
  ask("server", dir);
  ask("rc-shop", dir);
  ask("rc-_x", dir);
  writeFileSync(join(dir, "run", "rc--x.ask"), "");
  writeFileSync(join(dir, "run", "evil.ask"), "");
  expect(takeAsks(dir).sort()).toEqual(["rc-_x", "rc-shop", "server"]);
  expect(takeAsks(dir)).toEqual([]);
  const part = { state: "running" as const, pid: 1, since: 0, exits: 0 };
  writeStatus({ pid: 1, at: 1000, server: part, hosts: {} }, dir);
  expect(readStatus(dir, 2000)?.pid).toBe(1);
  expect(readStatus(dir, 60_000)).toBeNull();
});

test("the scheduled task: this user, normal rights, no time limit, nothing left unescaped", () => {
  const l = programLine("C:\\Users\\A & B\\bun.exe", "C:\\x\\supervisor.ts");
  const x = taskXml({ sid: SID, ...l, cwd: "C:\\Users\\A & B\\<x>" });
  expect(x).toContain("<RunLevel>LeastPrivilege</RunLevel>");
  expect(x).toContain("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>");
  expect(x.split(SID)).toHaveLength(3);
  expect(x).not.toMatch(/&(?!#\d+;)/);
  expect(x).not.toContain("<x>");
  expect(programLine("C:\\bun.exe", "C:\\start.ts", "C:\\my conf").args).toBe('--headless "C:\\bun.exe" "C:\\start.ts" "C:\\my conf"');
  expect(taskName(SID)).toBe("Command Center 1001");
  expect(l.args).toBe('--headless "C:\\Users\\A & B\\bun.exe" "C:\\x\\supervisor.ts"');
});

test("starting now goes through Start-Process, with the line in the environment and not in the script", () => {
  const l = programLine("C:\\Users\\A & B'; x\\bun.exe", "C:\\x\\start.ts");
  const go = startHidden(l, "C:\\cc");
  const script = Buffer.from(go.argv.at(-1)!, "base64").toString("utf16le");
  expect(script).toContain("Start-Process");
  expect(script).not.toContain("bun.exe");
  expect(go.env.CC_START_EXE).toBe(l.exe);
  expect(go.env.CC_START_ARGS).toBe(l.args);
  expect(go.env.CC_START_CWD).toBe("C:\\cc");
});

test("the status line command means the same in Git Bash and PowerShell, or there is none", () => {
  const plain = statuslineCommand("C:\\Users\\me\\.bun\\bin\\bun.exe", "C:\\Users\\me\\command-center\\scripts\\statusline.ts")!;
  expect(plain).toBe("C:/Users/me/.bun/bin/bun.exe C:/Users/me/command-center/scripts/statusline.ts");
  const spaced = statuslineCommand("C:\\Users\\A B\\bun.exe", "C:\\Users\\A B\\cc\\scripts\\statusline.ts")!;
  expect(spaced).toBe(`powershell -NoProfile -Command "& 'C:/Users/A B/bun.exe' 'C:/Users/A B/cc/scripts/statusline.ts'"`);
  for (const bad of ["C:\\a'b\\bun.exe", "C:\\$(x)\\bun.exe", "C:\\`x`\\bun.exe", "C:\\a;b\\bun.exe", "C:\\a&b\\bun.exe", "C:\\%x%\\bun.exe"]) expect([bad, statuslineCommand(bad, "C:\\x.ts")]).toEqual([bad, null]);
  expect([plain, spaced].map(oursOnWindows)).toEqual([true, true]);
  for (const other of [`${plain} | more`, `echo x; ${plain}`, "my-line.ps1", undefined]) expect(oursOnWindows(other)).toBe(false);
});

test("the status line writes what the bash one writes", () => {
  // Windows cannot start the bash one, which is why there is another.
  if (process.platform === "win32" || !Bun.which("jq") || !Bun.which("bash")) return;
  const repo = join(tmp, "shop");
  Bun.spawnSync(["git", "init", "-q", "-b", "feat/x", repo]);
  const input = { session_id: "1a2b-3c", model: { display_name: "Opus 5.5" }, context_window: { used_percentage: 28.4 }, cost: { total_cost_usd: 6.4199 }, workspace: { current_dir: repo }, rate_limits: { five_hour: { used_percentage: 61.5, resets_at: 1790000000 }, seven_day: { used_percentage: 12, resets_at: 1790500000 } } };
  const a = join(tmp, "a"), b = join(tmp, "b");
  mkdirSync(a), mkdirSync(b);
  const sh = Bun.spawnSync([join(import.meta.dir, "..", "..", "bin", "cc-statusline")], { stdin: Buffer.from(JSON.stringify(input)), env: { PATH: process.env.PATH!, HOME: tmp, CLAUDE_CONFIG_DIR: a } });
  expect(statusline(input, b)).toBe(sh.stdout.toString().trim());
  const read = (d: string) => ({ ...JSON.parse(readFileSync(join(d, "session-status", "1a2b-3c.json"), "utf8")), updatedAt: 0 });
  expect(read(b)).toEqual(read(a));
  const tsv = (d: string) => readFileSync(join(d, "usage-limits.tsv"), "utf8").trim().split("\t").slice(1);
  expect(tsv(b)).toEqual(tsv(a));
  expect(statusline(null, b)).toBe("Claude");
  expect(statusline({ session_id: "..\\x" }, b)).toBe("Claude");
  expect(existsSync(join(b, "session-status", "..\\x.json"))).toBe(false);
  expect(branchOf(repo)).toBe("feat/x");
  expect(branchOf(tmp)).toBe("");
});

test("uninstall deletes only a folder with nothing of the owner's in it, the same as install.sh", () => {
  if (!Bun.which("bash") || !Bun.which("git")) return;
  const sh = (cwd: string, script: string) => Bun.spawnSync(["bash", "-c", script], { cwd, stdin: "ignore", env: { PATH: process.env.PATH!, HOME: tmp, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" } });
  sh(tmp, "mkdir u && cd u && git init -q -b main && printf 'node_modules/\\n*.log\\n' > .gitignore && echo one > file && git add -A && git commit -qm one");
  let n = 0;
  const clone = () => (sh(tmp, `git clone -q u c${++n}; mkdir c${n}/node_modules; touch c${n}/node_modules/x`), join(tmp, `c${n}`));
  expect(untouched(clone())).toBe(true);
  for (const how of ["echo two > file", "echo x > new", "echo x > a.log", "echo two > file; git commit -qam m", "git checkout -q --detach; echo two > file; git commit -qam m; git checkout -q main", "echo two > file; git stash -q", "git update-index --skip-worktree file; echo two > file", "git worktree add -q ../w$$ -b w", "rm .git/HEAD"]) {
    const at = clone();
    sh(at, how);
    expect([how, untouched(at)]).toEqual([how, false]);
  }
  expect(untouched(tmp)).toBe(false);
});

test("the report of scripts/windows-check.ts says nothing about who or where", () => {
  const me = { user: "JoDoe", host: "DESK-9", home: "C:\\Users\\JoDoe" };
  const t = scrub(`C:\\Users\\JoDoe\\x c:/users/jodoe/y C--Users-JoDoe-code C:\\\\Users\\\\JoDoe ${SID} jo@example.com 192.168.1.20 127.0.0.1 on DESK-9 for jodoe ${"a1".repeat(20)} sk-ant-x1 C:\\Users\\Other\\z\nbuild 10.0.26100`, me);
  expect(t).not.toMatch(/jodoe|DESK-9|example\.com|192\.168|S-1-5|a1a1|sk-ant|Other/i);
  const anna = { user: "Anna Smith", host: "PC", home: "C:\\Users\\Anna Smith", domain: "CONTOSO" };
  for (const x of ["Anna", "owner Smith, CONTOSO", "/c/Users/Anna Smith/x", "D:\\Clients\\AcmeCorp\\git.exe failed", "\\\\fileserver\\AcmeCorp\\x", "at fe80::1c2b:3aff:fe4d:5e6f%12", "2001:db8:85a3::8a2e:370:7334", "key abcdefgh12345678ijkl9"]) expect(scrub(x, anna)).not.toMatch(/anna|smith|contoso|acme|fileserver|fe80|2001|abcdefgh/i);
  expect(scrub("C:\\Windows\\System32\\icacls.exe ended with 5", anna)).toBe("C:\\Windows\\System32\\icacls.exe ended with 5");
  expect(t).toContain("127.0.0.1");
  expect(t).toContain("10.0.26100");
});

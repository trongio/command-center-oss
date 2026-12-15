// Tries on a real Windows what could not be tried anywhere else, and writes the answers to windows-check.txt:
//   bun scripts/windows-check.ts             needs no Claude sign-in, starts no session, changes nothing that stays
//                                            (asks GitHub once whether it can be reached)
//   bun scripts/windows-check.ts --claude    also starts one short background session of your own Claude account, and a
//                                            Remote Control host for at most 12 seconds (your Claude app can reach it then)
// The report holds facts, not what other programs print, and names, folders, addresses and keys in error messages are
// taken out as far as a program can tell. Read it before you give it to anyone. Nothing is sent anywhere.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname, release, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { slugOf } from "../src/folders";
import { HOME, WIN, command, endPty, plainEnv, powershellEnv, powershellExe, shellCommand, system32, windowsExe, withLocalBin } from "../src/platform";
import { elevated, lockDown, mySid } from "../src/win/acl";
import { processTable } from "../src/win/procs";
import { programLine, startHidden, taskXml } from "../src/win/task";
import { deadEnds, git } from "../src/update-core";

type Named = { user: string; host: string; home: string; domain?: string };
/**
 * Takes out of a text whatever says who or where this is. The checks print facts and not other programs' words, so this
 * is the second line of defence, for error messages.
 */
export function scrub(text: string, me: Named): string {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let s = text;
  for (const h of [me.home, me.home.replace(/\\/g, "/"), me.home.replace(/\\/g, "\\\\"), slugOf(me.home)]) if (h.length > 3) s = s.replace(new RegExp(esc(h), "gi"), "<home>");
  s = s
    // Any other path, except where Windows and its programs are: a folder's name can be a person or a company.
    .replace(/\b[A-Za-z]:[\\/]+(?!Windows\b|Program Files)[^"'<>|\r\n]*/gi, "<path>")
    .replace(/(?:\\\\|\/\/)(?!127\.0\.0\.1|localhost)[\w.$-]+[\\/][^\s"']*/g, "<path>")
    .replace(/\/[a-z]\/Users\/[^"'\r\n]*/gi, "<path>")
    .replace(/S-1-(?:5-21|12-1)(?:-\d+)+/g, "<sid>")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<mail>")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip === "127.0.0.1" || ip === "0.0.0.0" ? ip : "<address>"))
    .replace(/(?<![\w:])(?:[0-9a-f]{1,4}:){2,7}(?::?[0-9a-f]{1,4}){1,7}(?![\w:])|(?<![\w:])(?:fe80|f[cd][0-9a-f]{2})::[0-9a-f:%]+/gi, "<address>")
    .replace(/\b(?:sk-|ghp_|gho_|github_pat_)[\w-]+/g, "<key>")
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/g, "<key>");
  const words = [me.host, me.domain ?? "", me.user, ...me.user.split(/[\s._-]+/)].filter((w) => w.length > 2).sort((a, b) => b.length - a.length);
  for (const w of new Set(words)) s = s.replace(new RegExp(`(?<![A-Za-z0-9])${esc(w)}(?![A-Za-z0-9])`, "gi"), "<name>");
  return s;
}

/** What another program said, as known phrases only: its own words can hold names, plans and addresses. */
const PHRASES = ["not trusted", "trust", "log in", "login", "not logged", "sign in", "enable remote control", "remote control", "not available", "not supported", "subscription", "unknown option", "permission", "denied", "git repository", "update", "error", "ready", "connected", "listening"];
const gist = (text: string) => {
  const t = text.toLowerCase();
  return `${text.length} characters, with: ${PHRASES.filter((p) => t.includes(p)).join(", ") || "none of the phrases looked for (see your screen)"}`;
};

const lines: string[] = [];
const say = (s: string) => lines.push(s);
async function check(name: string, fn: () => unknown) {
  const t = Date.now();
  let said: unknown;
  try {
    said = await fn();
  } catch (e) {
    said = `FAILED: ${(e as Error).message}`;
  }
  const line = `${String(said).startsWith("FAILED") ? "[!!]" : "[ok]"} ${name}: ${said} (${Date.now() - t} ms)`;
  say(line);
  console.log(scrub(line, me));
}
const me: Named = { user: userInfo().username, host: hostname().split(".")[0], home: homedir(), domain: process.env.USERDOMAIN };
const out = (argv: string[], o: { cwd?: string; env?: Record<string, string>; ms?: number } = {}) => {
  const r = Bun.spawnSync(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: o.ms ?? 30_000, cwd: o.cwd, env: o.env ?? powershellEnv() });
  return { code: r.exitCode, text: (r.stdout.toString() + r.stderr.toString()).trim() };
};
const must = (ok: unknown, why: string) => {
  if (!ok) throw new Error(why);
};

type Pty = { pid: number; exited: Promise<number>; kill(): void; terminal: { write(s: string): void; resize(c: number, r: number): void; close(): void } };
/** Runs a program in a terminal and collects what it prints. */
function inTerminal(argv: string[], cwd: string, env = plainEnv()) {
  const got = { text: "" };
  const p = Bun.spawn(argv, { cwd, env, terminal: { cols: 100, rows: 30, data: (_t: unknown, d: Uint8Array) => void (got.text += new TextDecoder().decode(d)) } } as Parameters<typeof Bun.spawn>[1]) as unknown as Pty;
  const until = async (re: RegExp, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (re.test(got.text)) return true;
    return false;
  };
  return { p, got, until };
}

async function basics(top: string) {
  const dir = top;
  await check("Windows", () => `build ${release()}, ${process.arch}`);
  await check("Bun", () => Bun.version);
  await check("PowerShell", () => {
    const v = out([powershellExe(), "-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"]).text;
    must(/^\d/.test(v), "it gave no answer");
    return v;
  });
  await check("shell for plain terminals", () => shellCommand()[0].split("\\").pop());
  const path = withLocalBin(plainEnv().PATH);
  for (const name of ["git", "claude", "gh"])
    await check(`${name} on PATH`, () => {
      const exe = windowsExe(name, path);
      if (exe) return `${exe.split("\\").pop()} ${exe.toLowerCase().startsWith(HOME.toLowerCase()) ? "inside your user folder" : /^[A-Z]:\\Program Files/i.test(exe) ? "in Program Files" : "elsewhere"}, ${/\d+(\.\d+)+[\w.-]*/.exec(out([exe, "--version"]).text)?.[0] ?? "no version"}`;
      const shim = Bun.which(name, { PATH: path });
      return shim ? `FAILED: only as ${shim.split("\\").pop()}, which Command Center does not start` : name === "gh" ? "not installed (optional)" : "FAILED: not found";
    });
  await check("Git Bash for hooks and status line", () => (windowsExe("bash", path) ? "there" : "not on PATH"));
  await check("administrator window", () => (elevated() ? "FAILED: yes. Use a normal window" : "no"));
  await check("private folder (access list)", () => {
    let dir = top;
    must(mySid(), "whoami gave no SID");
    // A name with letters from far apart, as a user folder can have.
    dir = join(dir, "\u10d9\u10dd\u10d3\u10d8 \u00fc \u6f22");
    mkdirSync(dir);
    writeFileSync(join(dir, "old"), "x");
    const before = out([system32("icacls.exe"), dir, "/grant", "*S-1-5-32-545:(OI)(CI)R"]);
    must(before.code === 0, "could not open the test folder to others first");
    const why = lockDown(dir, ["old"]);
    must(!why, String(why));
    writeFileSync(join(dir, "secret"), "x");
    const names = (f: string) => out([system32("icacls.exe"), f]).text.split("\n").filter((l) => /:\(/.test(l)).length;
    const n = names(join(dir, "secret"));
    must(n === 2, `${n} entries on a new file, expected 2 (you and SYSTEM)`);
    return "a folder that was open to all users is closed again, old and new files in it too";
  });
  await check("a second program on the same port", async () => {
    const s = Bun.serve({ hostname: "127.0.0.1", port: 0, development: false, reusePort: false, fetch: () => new Response("ours") });
    // As another program would that wants the port shared.
    const code = `$s=New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork,[System.Net.Sockets.SocketType]::Stream,[System.Net.Sockets.ProtocolType]::Tcp);$s.SetSocketOption([System.Net.Sockets.SocketOptionLevel]::Socket,[System.Net.Sockets.SocketOptionName]::ReuseAddress,$true);try{$s.Bind((New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Loopback,${s.port})));'taken'}catch{'refused'}`;
    const said = out([powershellExe(), "-NoProfile", "-Command", code]).text;
    void s.stop(true);
    must(said === "refused", `it was not refused (${said.slice(0, 20)})`);
    return "refused";
  });
  await check("git for updates", () => {
    const place = { root: dir, configDir: join(dir, "conf"), source: { url: "https://example.invalid/x.git", branch: "main", signersFile: "x", requireSigned: true, protocols: ["https"] }, bun: process.execPath };
    const r = git(place as never, ["ls-remote", "https://github.com/git/git", "HEAD"], 30_000);
    const keygen = deadEnds(place.configDir).sshKeygen;
    must(r.code === 0, `could not reach GitHub with Windows' own certificates (${r.code})`);
    must(existsSync(keygen), "ssh-keygen.exe is missing: signatures cannot be checked");
    const key = join(dir, "key"), text = join(dir, "text");
    writeFileSync(text, "x");
    must(out([keygen, "-q", "-t", "ed25519", "-N", "", "-C", "t", "-f", key]).code === 0, "could not make a test key");
    must(out([keygen, "-Y", "sign", "-f", key, "-n", "git", text]).code === 0, "could not sign");
    writeFileSync(join(dir, "signers"), `t ${readFileSync(`${key}.pub`, "utf8").split(" ").slice(0, 2).join(" ")}\n`);
    const v = Bun.spawnSync([keygen, "-Y", "verify", "-f", join(dir, "signers"), "-I", "t", "-n", "git", "-s", `${text}.sig`], { stdin: Buffer.from("x"), stdout: "pipe", stderr: "pipe" });
    must(v.exitCode === 0, "this ssh-keygen cannot check a signature");
    return `reaches GitHub over HTTPS, and signatures can be checked (${/\\System32\\/i.test(keygen) ? "Windows'" : "Git's"} ssh-keygen)`;
  });
  await check("real paths", () => {
    mkdirSync(join(dir, "A long folder name"), { recursive: true });
    const r = out([system32("cmd.exe"), "/c", "mklink", "/J", join(dir, "junction"), join(dir, "A long folder name")]);
    const j = r.code === 0 ? realpathSync.native(join(dir, "junction")).endsWith("A long folder name") : null;
    const short = out([system32("cmd.exe"), "/c", `for %I in ("${join(dir, "A long folder name")}") do @echo %~sI`]).text;
    const s = /~\d/.test(short) ? realpathSync.native(short).endsWith("A long folder name") : null;
    must(j !== false && s !== false, `junction followed: ${j}, short name written out: ${s}`);
    return `junction followed: ${j ?? "not made"}, short name written out: ${s ?? "this drive has none"}`;
  });
  await check("processes", async () => {
    const t = await processTable([process.pid]);
    const p = t.get(process.pid);
    must(p, "this process is not in the list");
    must(p!.uid === 0, "its owner was not recognised");
    must(p!.start && p!.argv.length > 1, "no start time or command line");
    return `${t.size} read, own process recognised`;
  });
  await check("terminal (ConPTY)", async () => {
    const { p, got, until } = inTerminal([powershellExe(), "-NoLogo", "-NoProfile"], dir);
    must(await until(/PS .*>/, 15_000), `no prompt after 15 s, ${got.text.length} characters came`);
    p.terminal.write("echo ('cc' + '-' + 'ok')\r");
    must(await until(/cc-ok/, 10_000), "what was typed gave no answer");
    p.terminal.resize(70, 20);
    await Bun.sleep(300);
    p.terminal.write("echo ('w' + $Host.UI.RawUI.WindowSize.Width)\r");
    const wide = await until(/w70/, 8_000);
    const t = Date.now();
    endPty(p);
    await Promise.race([p.exited, Bun.sleep(8_000)]);
    return `typing works, resizing ${wide ? "works" : "did NOT reach the program"}, ended in ${Date.now() - t} ms`;
  });
  await check("program without a window", async () => {
    const mark = join(dir, "headless.txt");
    const l = programLine(process.execPath, join(dir, "mark.ts"));
    writeFileSync(join(dir, "mark.ts"), `await Bun.write(${JSON.stringify(mark)}, "ok")`);
    const go = startHidden(l, dir);
    Bun.spawnSync(go.argv, { env: go.env, stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, timeout: 30_000 });
    for (let i = 0; i < 100 && !existsSync(mark); i++) await Bun.sleep(100);
    must(existsSync(mark), "conhost --headless did not run it");
    return "conhost --headless runs it";
  });
  await check("scheduled task at sign-in", () => {
    const l = programLine(process.execPath, join(dir, "mark.ts"));
    const file = join(dir, "task.xml");
    writeFileSync(file, Buffer.from(`\ufeff${taskXml({ sid: mySid() ?? "", ...l, cwd: dir })}`, "utf16le"));
    const made = out([system32("schtasks.exe"), "/Create", "/TN", "Command Center check", "/XML", file, "/F"]);
    out([system32("schtasks.exe"), "/Delete", "/TN", "Command Center check", "/F"]);
    must(made.code === 0, made.text);
    return "can be made without administrator rights (and was deleted again)";
  });
  await check("a child of a child lives on when the middle one is ended", async () => {
    const mark = join(dir, "grandchild.txt");
    rmSync(mark, { force: true });
    writeFileSync(join(dir, "grand.ts"), `await Bun.sleep(3000); await Bun.write(${JSON.stringify(mark)}, "alive")`);
    writeFileSync(join(dir, "middle.ts"), `Bun.spawn([process.execPath, ${JSON.stringify(join(dir, "grand.ts"))}], { stdin: "ignore", stdout: "ignore", stderr: "ignore", detached: true }).unref(); await Bun.sleep(60000)`);
    const p = Bun.spawn([process.execPath, join(dir, "middle.ts")], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    await Bun.sleep(1200);
    p.kill();
    await Bun.sleep(4000);
    return existsSync(mark) ? "yes" : "FAILED: no. Claude's own background process could end with the server";
  });
  await check("how Claude Code names folders", () => {
    const projects = join(HOME, ".claude", "projects");
    const file = join(HOME, ".claude.json");
    if (!existsSync(file)) return "Claude Code was never used here";
    const keys = Object.keys((JSON.parse(readFileSync(file, "utf8")) as { projects?: object }).projects ?? {});
    const slugs = existsSync(projects) ? readdirSync(projects).filter((d) => statSync(join(projects, d)).isDirectory()) : [];
    const known = new Set(keys.map((k) => slugOf(k)));
    return `${keys.length} folders in .claude.json (${keys.filter((k) => /^[A-Za-z]:\//.test(k)).length} with /, ${keys.filter((k) => /^[A-Za-z]:\\/.test(k)).length} with \\, ${keys.filter((k) => /^[a-z]:/.test(k)).length} with a small drive letter); ${slugs.filter((s) => known.has(s)).length} of ${slugs.length} conversation folders follow the rule Command Center expects`;
  });
}

async function withClaude(dir: string) {
  const env: Record<string, string> = { ...plainEnv(), PATH: withLocalBin(plainEnv().PATH) };
  for (const k of Object.keys(env)) if (k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_")) delete env[k];
  const claude = (...a: string[]) => out(command(["claude", ...a], env.PATH), { cwd: dir, env, ms: 60_000 });
  const name = `cc-check-${process.pid}`;
  let id = "";
  type Listed = { id?: string; name?: string; pid?: number; status?: string; state?: string; cwd?: string; kind?: string; sessionId?: string };
  const listed = () => (JSON.parse(claude("agents", "--json", "--all").text) as Listed[]).find((s) => s.name === name);
  await check("background session starts", async () => {
    const r = claude("--bg", "--name", name, "--settings", '{"worktree":{"bgIsolation":"none"}}', "Reply with the single word ready. Use no tools.");
    for (let i = 0; i < 40 && !id; i++) {
      id = listed()?.id ?? "";
      if (!id) await Bun.sleep(500);
    }
    must(id, `not in the list. claude said ${gist(r.text)}`);
    const s = listed()!;
    return `fields ${Object.keys(s).sort().join(",")}; folder written like ${String(s.cwd).replace(/[^\\/:]+/g, "x")}`;
  });
  if (!id) return;
  await check("its conversation file is where it is expected", async () => {
    await Bun.sleep(6_000);
    const s = listed()!;
    const want = join(HOME, ".claude", "projects", slugOf(String(s.cwd)), `${s.sessionId}.jsonl`);
    return existsSync(want) ? "yes" : "FAILED: no (History and the activity view would miss it)";
  });
  await check("its screen can be read", () => {
    const t = claude("logs", id).text;
    must(t.length > 50, `only ${t.length} characters`);
    return `${t.length} characters, ${/\x1b\[\d+;\d+H/.test(t) ? "positioned" : "not positioned"}`;
  });
  await check("live terminal (claude attach)", async () => {
    const { p, got, until } = inTerminal(command(["claude", "attach", id], env.PATH), dir, { ...env, TERM: "xterm-256color", COLORTERM: "truecolor" });
    must(await until(/ready|\u276f|>/i, 20_000), `nothing drawn, ${gist(got.text)}`);
    await Bun.sleep(1_000);
    endPty(p);
    await Promise.race([p.exited, Bun.sleep(5_000)]);
    await Bun.sleep(1_500);
    return listed()?.pid ? "draws, and the session goes on after it is closed" : "FAILED: draws, but the session ended with it";
  });
  await check("its process is recognised", async () => {
    const pid = listed()?.pid;
    if (!pid) return "FAILED: no process number in the list";
    const p = (await processTable([pid])).get(pid);
    return `${p?.exe?.split("\\").pop() ?? "no program name"}, first words: ${p?.argv.slice(0, 1).map((x) => x.split("\\").pop()).join(" ")} ${p?.argv[1]?.slice(0, 20) ?? ""}, own: ${p?.uid === 0}`;
  });
  await check("session stops", () => {
    claude("stop", id);
    const r = claude("rm", id);
    return listed() ? `FAILED: still listed, ${gist(r.text)}` : "stopped and removed";
  });
  await check("Remote Control host", async () => {
    const { p, got } = inTerminal(command(["claude", "remote-control", "--no-create-session-in-dir", "--spawn", "same-dir", "--capacity", "1", "--name", name, "--permission-mode", "default"], env.PATH), dir, env);
    const ended = await Promise.race([p.exited, Bun.sleep(12_000).then(() => null)]);
    endPty(p);
    const text = got.text.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, " ").replace(/\s+/g, " ");
    return ended === null ? `stays up, ${gist(text)}` : `FAILED: ended by itself with ${ended}, ${gist(text)}`;
  });
}

if (import.meta.main) {
  if (!WIN) {
    console.error("This is for Windows.");
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), "cc-check-"));
  say(`Command Center, Windows check, ${new Date().toISOString().slice(0, 10)}`);
  await basics(dir);
  if (process.argv.includes("--claude")) await withClaude(dir);
  else console.log("(not tried: anything that needs your Claude account. Add --claude for that.)");
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {}
  const file = join(HOME, "windows-check.txt");
  writeFileSync(file, scrub(lines.join("\r\n"), me) + "\r\n");
  console.log(`\nWritten to ${file}. Read it before you send it to anyone.`);
  process.exit(lines.some((l) => l.startsWith("[!!]")) ? 1 : 0);
}

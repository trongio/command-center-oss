import { describe, expect, test } from "bun:test";
import { deviceName } from "./names";
import { command, endPty, isFullPath, moveInto, plainEnv, powershellEnv, projectKeys, samePath, shellCommand, windowsExe, windowsPathProblem, within, withLocalBin } from "./platform";
import { refusal } from "./folders";
import { isClaudeArgv, isClaudeExe } from "./procs";
import { storedName } from "./upload-rules";
import { nameProblem } from "./project-rules";
import { deadEnds } from "./update-core";

// The rules for Windows, on any system: everything here is told `win` and touches no disk.

describe("paths as typed on Windows", () => {
  test("plain folders pass", () => {
    for (const p of ["C:\\Users\\me\\code", "c:/Users/me/code", "code\\shop", "~\\code", "~/code", "..\\x", "D:\\", "C:\\Users\\M\u00fcller\\\u10d9\u10dd\u10d3\u10d8", "C:\\a\\config.d\\con1", "C:\\PROGRA~1\\x"]) expect([p, windowsPathProblem(p)]).toEqual([p, null]);
  });
  test("shares, device paths, drive-relative paths, streams and names Windows reads as another one do not", () => {
    for (const p of ["\\\\server\\share", "//server/share", "\\\\?\\C:\\x", "\\\\.\\pipe\\x", "//./C:/x", "\\Users\\me", "/etc", "C:", "C:code", "c:..\\x", "C:\\x\\file.txt:hidden", "C:\\x::$INDEX_ALLOCATION", "x:y", "C:\\x.\\y", "C:\\.ssh.", "C:\\.ssh \\y", "C:\\x\\nul", "C:\\CON.txt", "C:\\com1\\x", "C:\\LPT9.log", "C:\\COM\u00b9", "C:\\a|b", "C:\\a?b", "C:\\a\u0001b", 'C:\\a"b']) expect([p, typeof windowsPathProblem(p)]).toEqual([p, "string"]);
  });
  test("device names", () => {
    for (const n of ["con", "NUL", "aux.txt", "Com3.tar.gz", "prn ", "CONIN$", "nul:x", "nul .txt", "COM1 .a"]) expect([n, deviceName(n)]).toEqual([n, true]);
    for (const n of ["console", "com", "com10", "nullable", "auxiliary", "icon"]) expect([n, deviceName(n)]).toEqual([n, false]);
    expect(nameProblem("aux")).toContain("reserved");
    // Any ending still means the device, so a tag after the name is not enough.
    expect(storedName("con.txt", "ab12")).toBe("file-con.ab12.txt");
    expect(storedName("report.txt", "ab12")).toBe("report.ab12.txt");
  });
});

describe("inside", () => {
  test("Windows does not care about case", () => {
    expect(within("C:\\Users\\Me", "c:\\users\\me\\Code", true)).toBe(true);
    expect(within("C:\\Users\\Me", "C:\\Users\\Me", true)).toBe(true);
    expect(within("C:\\Users\\Me", "C:\\Users\\Melanie", true)).toBe(false);
    expect(within("C:\\Users\\Me", "D:\\Users\\Me\\x", true)).toBe(false);
    expect(within("C:\\", "C:\\x", true)).toBe(true);
    expect(samePath("C:\\\u00dcBER", "c:\\\u00fcber", true)).toBe(true);
    expect(samePath("C:\\stra\u00dfe", "C:\\strasse", true)).toBe(false);
  });
  test("Linux does", () => {
    expect(within("/home/me", "/home/me/x", false)).toBe(true);
    expect(within("/home/me", "/home/Me/x", false)).toBe(false);
    expect(within("/home/me", "/home/melanie", false)).toBe(false);
  });
  test("folders with sign-ins are refused, however they are written", () => {
    const g = { home: "C:\\Users\\Me", denied: ["C:\\Users\\Me\\AppData", "C:\\Users\\Me\\.aws"] };
    for (const p of ["C:\\Users\\Me\\AppData\\Roaming\\gh", "C:\\Users\\Me\\appdata", "c:\\users\\me\\.AWS\\x", "C:\\Users\\Me\\.Claude", "C:\\Users\\Me\\.claude-work\\x", "C:\\Users\\Me\\code\\.GIT", "C:\\Users\\Me\\code\\Secrets\\x"]) expect([p, refusal(p, g, true)?.error]).toEqual([p, "That folder holds sign-ins or keys, so it is off limits here."]);
    for (const p of ["C:\\Users\\Other", "D:\\code", "C:\\"]) expect(refusal(p, g, true)?.error).toBe("That folder is outside your home folder.");
    expect(refusal("C:\\Users\\Me\\code\\shop", g, true)).toBeNull();
  });
});

test("a conversation's folder and the keys of .claude.json", () => {
  expect(isFullPath("C:\\x", true)).toBe(true);
  expect(isFullPath("c:/x", true)).toBe(true);
  expect(isFullPath("\\\\server\\x", true)).toBe(false);
  expect(isFullPath("/x", true)).toBe(false);
  expect(isFullPath("/x", false)).toBe(true);
  expect(projectKeys("C:\\a\\b", true)).toEqual(["C:/a/b", "C:\\a\\b"]);
  expect(projectKeys("/a/b", false)).toEqual(["/a/b"]);
});

describe("programs", () => {
  const files = new Set(["C:\\tools\\claude.exe", "C:\\npm\\gh.cmd", "C:\\npm\\evil.exe"]);
  const isFile = (p: string) => files.has(p);
  test("only a real .exe from a full folder on PATH", () => {
    expect(windowsExe("claude", "C:\\npm;C:\\tools", isFile)).toBe("C:\\tools\\claude.exe");
    expect(windowsExe("claude", '"C:\\tools";x', isFile)).toBe("C:\\tools\\claude.exe");
    // A .cmd would have cmd.exe read the arguments again.
    expect(windowsExe("gh", "C:\\npm", isFile)).toBeNull();
    // Never from the current folder, a share or a relative one.
    for (const path of [".", "", ";", "npm", "\\npm", "\\\\server\\npm"]) expect(windowsExe("evil", path, () => true)).toBeNull();
    for (const name of ["..\\evil", "a b", "x&calc", ""]) expect(windowsExe(name, "C:\\npm", () => true)).toBeNull();
  });
  test("a command keeps its arguments and gets its full path", () => {
    expect(command(["claude", "a b", "%PATH%", "&calc"], "C:\\tools", true, (n, p) => windowsExe(n, p, isFile))).toEqual(["C:\\tools\\claude.exe", "a b", "%PATH%", "&calc"]);
    expect(() => command(["gh", "x"], "C:\\npm", true, (n, p) => windowsExe(n, p, isFile))).toThrow("gh.exe was not found");
    expect(command(["claude", "x"], "", false)).toEqual(["claude", "x"]);
  });
  test("the environment", () => {
    expect(plainEnv({ Path: "C:\\x", HOME: undefined, a: "1" }, true)).toEqual({ PATH: "C:\\x", a: "1" });
    expect(plainEnv({ Path: "x", PATH: "y" }, false)).toEqual({ Path: "x", PATH: "y" });
    expect(withLocalBin("C:\\x", "C:\\Users\\me", true)).toBe("C:\\Users\\me\\.local\\bin;C:\\x");
    expect(withLocalBin(undefined, "/home/me", false)).toBe("/home/me/.local/bin:/usr/bin:/bin");
    expect(powershellEnv({ PSModulePath: "C:\\7", A: "1" })).toEqual({ A: "1" });
    expect(shellCommand(true, "", () => "C:\\pwsh.exe")).toEqual(["C:\\pwsh.exe", "-NoLogo"]);
    expect(shellCommand(true, "", () => null)[0]).toEndWith("\\powershell.exe");
    expect(shellCommand(false)).toEqual(["bash", "-l"]);
  });
  test("the Claude binary", () => {
    expect(isClaudeArgv(["C:\\Users\\me\\.local\\bin\\claude.exe", "attach"])).toBe(true);
    expect(isClaudeArgv(["C:\\Users\\me\\.local\\share\\claude\\versions\\2.1.347"])).toBe(true);
    expect(isClaudeExe("C:\\Users\\me\\.local\\bin\\Claude.exe")).toBe(true);
    expect(isClaudeExe("C:\\Users\\me\\AppData\\Local\\AnthropicClaude\\app-1.0\\Claude.exe")).toBe(false);
    for (const x of ["C:\\x\\notclaude.exe", "C:\\claude.exe\\other.exe", "C:\\x\\claude.exe.bat"]) expect([isClaudeArgv([x]), isClaudeExe(x)]).toEqual([false, false]);
  });
});

test("a file held by something else for a moment is tried again, and only on Windows", () => {
  let n = 0;
  const busy = (times: number, code = "EPERM") => () => {
    if (n++ < times) throw Object.assign(new Error(code), { code });
  };
  moveInto("a", "b", 6, true, busy(3), () => {});
  expect(n).toBe(4);
  n = 0;
  expect(() => moveInto("a", "b", 6, true, busy(99), () => {})).toThrow("EPERM");
  n = 0;
  expect(() => moveInto("a", "b", 6, true, busy(1, "ENOENT"), () => {})).toThrow("ENOENT");
  n = 0;
  expect(() => moveInto("a", "b", 6, false, busy(1), () => {})).toThrow("EPERM");
});

test("a terminal's program ends before its terminal on Windows", () => {
  for (const win of [true, false]) {
    const did: string[] = [];
    endPty({ kill: () => void did.push("kill"), terminal: { close: () => void did.push("close") } }, win);
    expect(did).toEqual(win ? ["kill", "close"] : ["close", "kill"]);
  }
});

test("the updater's git is sent nowhere on Windows that another user could make", () => {
  const no = deadEnds("C:\\Users\\me\\.config\\command-center", true);
  expect(Object.values(no).some((v) => v.startsWith("/") || /^[\\]/.test(v))).toBe(false);
  for (const at of [no.hooks, no.program, no.config]) expect(at).toStartWith("C:\\Users\\me\\.config\\command-center\\git-none\\");
  expect(no.sshKeygen).toMatch(/^[A-Z]:\\.*ssh-keygen\.exe$/i);
});

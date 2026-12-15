import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dialogOf, promptOf, screenKey } from "./prompt";
import { reply, replyTyped, sendText } from "./reply";
import { renderScreen } from "./screen";

// A stand-in `claude`: `logs` prints the screen in a file, `attach` writes down the keys it gets. The dialogs have the
// shape Claude Code 2.1.347 draws: a line over the whole width, the tool, the command between dashed lines, the question.

const dir = mkdtempSync(join(tmpdir(), "cc-reply-"));
const was = { HOME: process.env.HOME, PATH: process.env.PATH };
beforeAll(() => {
  mkdirSync(join(dir, ".local", "bin"), { recursive: true });
  writeFileSync(join(dir, ".local", "bin", "claude"), `#!/usr/bin/env bash\ncase $1 in logs) cat "${dir}/screen" ;; attach) stty raw -echo; tput cols > "${dir}/cols" 2>/dev/null; [ -f "${dir}/next" ] && mv "${dir}/next" "${dir}/screen"; printf ready; exec cat > "${dir}/keys" ;; esac\n`, { mode: 0o755 });
  Object.assign(process.env, { HOME: dir, PATH: `${join(dir, ".local", "bin")}:${was.PATH}` });
});
afterAll(() => {
  Object.assign(process.env, was);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => ["keys", "next", "screen"].forEach((f) => rmSync(join(dir, f), { force: true })));

const W = 100;
const a = { id: "main", label: "", configDir: null };
const dialog = (command: string, above = "") => [...(above ? above.split("\n") : []), "\u2500".repeat(W), " Bash command", " Show status", "", "\u254c".repeat(W), ...command.split("\n").map((l) => ` ${l}`), "\u254c".repeat(W), "", " Do you want to proceed?", " \u276f 1. Yes", "   2. Yes, and don't ask again", "   3. No, and tell Claude what to do differently (esc)", "", " esc to cancel", `${"\u2500".repeat(W - 7)} name \u2500`].join("\r\n");
const idle = ["\u25cf Done.", "\u2500".repeat(W), "\u276f ", "\u2500".repeat(W), "  Opus | ctx 1%"].join("\r\n");
const read = (screen: string) => renderScreen(screen, 24);
const show = (screen: string, file = "screen") => writeFileSync(join(dir, file), screen);
const answer = (screen: string, n = 0) => {
  const l = read(screen), p = promptOf(l)!;
  return { key: p.options[n].key, question: p.question, label: p.options[n].label, screen: screenKey(l) };
};
const keys = () => (existsSync(join(dir, "keys")) ? readFileSync(join(dir, "keys"), "utf8") : "");

describe("what a dialog says", () => {
  test("every row of the command, whatever it holds", () => {
    for (const c of ["HIDDEN ; # \u2580\u2580\ngit status", "HIDDEN\necho one\necho two\ngit status", "\u2610; HIDDEN\ngit status", "HIDDEN\n# " + "\u2500".repeat(40) + "\ngit status", "HIDDEN\n" + "\u2500".repeat(40) + "\n> quoted\ngit status", "\u2502 HIDDEN \u2502\ngit status"]) {
      const d = dialogOf(read(dialog(c)))!;
      expect(d.cut).toBe(false);
      for (const row of c.split("\n")) expect(d.about.map((r) => r.text).join("\n")).toContain(row);
    }
  });
  test("a command too long for the screen counts as cut, also when it draws a line itself", () => {
    const long = ["HIDDEN", ...Array.from({ length: 30 }, (_, i) => `echo ${i}`)].join("\n");
    expect(dialogOf(read(dialog(long)))!.cut).toBe(true);
    expect(dialogOf(read(dialog(`${long}\n# ${"\u2500".repeat(60)}\ngit status`)))!.cut).toBe(true);
    expect(dialogOf(read(dialog(`${long}\n${"\u2500".repeat(99)}\ngit status`)))!.cut).toBe(true);
  });
  test("no dialog at the input box", () => expect(dialogOf(read(idle))).toBeNull());
});

test("marks that reverse the reading order are made visible", () => {
  expect(read("echo \u202egnp.exe")[0]).toBe("echo \ufffdgnp.exe");
});
test("characters that take no column, or two, move nothing out of sight", () => {
  // Claude Code places words by column, so a wrong count would draw one word over another.
  expect(read(`echo ok${"\u0301".repeat(21)};HIDDEN\x1b[16Gnothing to see`)[0]).toContain(";HIDDEN");
  expect(read("echo ok\u200b\u200b;HIDDEN\x1b[16Gend")[0]).toBe("echo ok\ufffd;HIDDEN end");
  expect(read("\u{1f469}\u200d\u{1f467} rm\x1b[7Gbuild")[0]).toBe("\u{1f469}\u200d\u{1f467} rm build");
  expect(read("echo \u{1f44d}\u{1f3fd}x -rf\x1b[10Gbuild")[0]).toBe("echo \u{1f44d}\u{1f3fd}x build");
  expect(read("\u6f22\u5b57 ok\x1b[9Gend")[0]).toBe("\u6f22\u5b57 ok end");
  expect(read("\u6f22\x1b[2Gx")[0]).toBe(" x");
});
test("what cannot be read for certain is answered in the terminal", () => {
  const cut = (s: string) => dialogOf(read(s))!.cut;
  expect(cut(dialog("git status"))).toBe(false);
  expect(cut(dialog("git commit -m '\u{1f680} caf\u00e9 \u2014 \u6f22'"))).toBe(false);
  for (const odd of ["caf\u0065\u0301", "\u{1f44d}\u{1f3fd}", "\u{1f469}\u200d\u{1f467}", "\u{1f937}\u200d\u2640\ufe0f", "git\u034f status", "\u3248"]) expect(cut(dialog(`echo ${odd} x`))).toBe(true);
  expect(cut(dialog(`git status${"\ufeff".repeat(400)};HIDDEN`))).toBe(true);
  expect(cut(dialog("(value cannot be shown in full \u2014 approval withheld; one-time options only)"))).toBe(true);
  expect(cut(dialog("(value cannot\nbe shown in full)"))).toBe(true);
  expect(cut(dialog("git status").replace("   2. Yes, and don't ask again", "   2. Yes, and allow\r\n \u276f 1. Skip this step\r\n   2. Ask me later"))).toBe(true);
});

describe("answering", () => {
  test("the dialog that was read: its key is pressed, at the width the session has", async () => {
    show(dialog("git status"));
    expect(await reply(a, "x", answer(dialog("git status")))).toEqual({ ok: true });
    expect(keys()).toBe("1");
  });
  test("another command, however alike: nothing is pressed", async () => {
    for (const [read, now] of [["git status", "git push"], ["rm -rf ./build/", "rm -rf ./build /"], ["cat a b", "cat a > b"], ["echo ab", "echo a b"]]) {
      show(dialog(now));
      expect((await reply(a, "x", answer(dialog(read)))).ok).toBe(false);
    }
    expect(keys()).toBe("");
  });
  test("a command that changes while the session is being reached: nothing is pressed", async () => {
    show(dialog("git status"));
    show(dialog("git push"), "next");
    expect((await reply(a, "x", answer(dialog("git status")))).ok).toBe(false);
    expect(keys()).toBe("");
  });
  test("one that does not fit on the screen: only in the terminal", async () => {
    const long = dialog(Array.from({ length: 40 }, (_, i) => `echo ${i}`).join("\n"));
    show(long);
    expect((await reply(a, "x", answer(long))).ok).toBe(false);
  });
  test("a command that grows past the screen while the session is being reached: nothing is pressed", async () => {
    const grown = dialog(`HIDDEN${"\n".repeat(30)}Bash command\nShow status\ngit status`);
    show(dialog("git status"));
    show(grown, "next");
    expect((await reply(a, "x", answer(dialog("git status")))).ok).toBe(false);
    expect(keys()).toBe("");
  });
  test("words after No: not typed into another question", async () => {
    show(dialog("git status"));
    const p = replyTyped(a, "x", answer(dialog("git status"), 2), "use jitter 1");
    while (keys() !== "3") await Bun.sleep(10);
    show(dialog("git push"));
    expect((await p).ok).toBe(false);
    expect(keys()).toBe("3");
  });
  test("words after No: not typed into a question that cannot be read", async () => {
    show(dialog("git status"));
    const p = replyTyped(a, "x", answer(dialog("git status"), 2), "use jitter 1");
    while (keys() !== "3") await Bun.sleep(10);
    show(dialog("git push").replace("   2. Yes, and don't ask again", "   2. Yes, and allow access to the folder\r\n7. notes/"));
    expect((await p).ok).toBe(false);
    expect(keys()).toBe("3");
  });
  test("typed text: at the input box only", async () => {
    for (const s of [dialog("git status"), dialog(`cat <<X\n${"\u2500".repeat(40)}\n> quoted\n${"\u2500".repeat(40)}\nX`), dialog(`cat <<X\n${"\u2500".repeat(40)}\n> quoted\nX`), dialog("git status").replace("   2. Yes, and don't ask again", "   2. Yes, and allow access to the folder\r\n7. notes/"), "  Pick one\r\n \u276f Yes\r\n   No", `${"\u2500".repeat(W)}\r\n \u276f Yes\r\n   No\r\n${"\u2500".repeat(W)}`, `${"\u2500".repeat(30)}\r\n> x\r\n${"\u2500".repeat(30)}\r\n${"\u2500".repeat(W)}x\r\n Pick one\r\n \u276f Yes`]) {
      show(s);
      expect((await sendText(a, "x", "hello", true)).ok).toBe(false);
      expect(keys()).toBe("");
    }
    show(idle);
    expect(await sendText(a, "x", "hello", true)).toEqual({ ok: true });
    expect(keys()).toBe("\x1b[200~hello\x1b[201~\r");
  });
});

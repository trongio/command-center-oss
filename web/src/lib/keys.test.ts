import { describe, expect, test } from "bun:test";
import { type KeyLike, mapKey, navKey } from "./keys";

const key = (k: string, code: string, mods: Partial<KeyLike> = {}): KeyLike => ({ type: "keydown", key: k, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
const sent = (e: KeyLike, sel = false) => {
  const a = mapKey(e, sel);
  return a.kind === "send" ? a.data : a.kind;
};

describe("mapKey", () => {
  test("newline keys send what Claude Code reads as a newline", () => {
    expect(sent(key("Enter", "Enter", { shiftKey: true }))).toBe("\x1b[13;2u");
    expect(sent(key("Enter", "Enter", { altKey: true }))).toBe("\x1b\r");
    expect(sent(key("Enter", "Enter"))).toBe("xterm");
  });
  test("Ctrl+Enter is a real Ctrl+Enter (send queued now)", () => {
    expect(sent(key("Enter", "Enter", { ctrlKey: true }))).toBe("\x1b[13;5u");
  });
  test("Ctrl+V, Ctrl+Shift+V and Shift+Insert paste through the browser (text or a picture)", () => {
    expect(sent(key("v", "KeyV", { ctrlKey: true }))).toBe("paste");
    expect(sent(key("V", "KeyV", { ctrlKey: true, shiftKey: true }))).toBe("paste");
    expect(sent(key("Insert", "Insert", { shiftKey: true }))).toBe("paste");
  });
  test("Ctrl+C interrupts unless text is selected; Ctrl+Shift+C copies", () => {
    expect(sent(key("c", "KeyC", { ctrlKey: true }))).toBe("xterm");
    expect(sent(key("c", "KeyC", { ctrlKey: true }), true)).toBe("copy");
    expect(sent(key("C", "KeyC", { ctrlKey: true, shiftKey: true }))).toBe("copy");
  });
  test("undo and word delete", () => {
    expect(sent(key("_", "Minus", { ctrlKey: true, shiftKey: true }))).toBe("\x1f");
    expect(sent(key("/", "Slash", { ctrlKey: true }))).toBe("\x1f");
    expect(sent(key("-", "Minus", { ctrlKey: true }))).toBe("\x1b[45;5u");
    expect(sent(key("Backspace", "Backspace", { ctrlKey: true }))).toBe("\x1b[127;5u");
  });
  test("reload, full screen and devtools stay with the window", () => {
    expect(sent(key("F5", "F5"))).toBe("browser");
    expect(sent(key("F5", "F5", { ctrlKey: true, shiftKey: true }))).toBe("browser");
    expect(sent(key("F12", "F12"))).toBe("browser");
  });
  test("everything else is left to xterm.js, which encodes it like a Linux terminal", () => {
    for (const [k, c, m] of [
      ["w", "KeyW", { ctrlKey: true }],
      ["t", "KeyT", { ctrlKey: true }],
      ["r", "KeyR", { ctrlKey: true }],
      ["p", "KeyP", { altKey: true }],
      ["Tab", "Tab", { shiftKey: true }],
      ["Escape", "Escape", {}],
      ["ArrowLeft", "ArrowLeft", { ctrlKey: true }],
      ["PageUp", "PageUp", {}],
    ] as const)
      expect(sent(key(k, c, m))).toBe("xterm");
  });
  test("Ctrl+Shift+F finds in the scrollback; Ctrl+F and Ctrl+K stay with Claude Code", () => {
    expect(sent(key("F", "KeyF", { ctrlKey: true, shiftKey: true }))).toBe("find");
    expect(sent(key("f", "KeyF", { ctrlKey: true }))).toBe("xterm");
    expect(sent(key("k", "KeyK", { ctrlKey: true }))).toBe("xterm");
  });
  test("only keydown is mapped", () => {
    expect(sent({ ...key("Enter", "Enter", { shiftKey: true }), type: "keypress" })).toBe("xterm");
  });
});

test("Terminals view keys are taken only where tiles ask for them", () => {
  const k = (o: Partial<KeyLike>): KeyLike => ({ type: "keydown", key: "", code: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...o });
  expect(mapKey(k({ key: "2", code: "Digit2", altKey: true }), false)).toEqual({ kind: "xterm" });
  expect(mapKey(k({ key: "2", code: "Digit2", altKey: true }), false, true)).toEqual({ kind: "nav", nav: { to: "index", index: 1 } });
  expect(mapKey(k({ key: "0", code: "Digit0", altKey: true }), false, true)).toEqual({ kind: "nav", nav: { to: "zoom" } });
  expect(mapKey(k({ key: "ArrowLeft", code: "ArrowLeft", altKey: true, ctrlKey: true }), false, true)).toEqual({ kind: "nav", nav: { to: "dir", dir: "left" } });
  expect(mapKey(k({ key: "PageDown", code: "PageDown", altKey: true, ctrlKey: true }), false, true)).toEqual({ kind: "nav", nav: { to: "page", step: 1 } });
  // Claude Code keeps its own Alt and arrow keys.
  expect(mapKey(k({ key: "p", code: "KeyP", altKey: true }), false, true)).toEqual({ kind: "xterm" });
  expect(mapKey(k({ key: "ArrowLeft", code: "ArrowLeft", altKey: true }), false, true)).toEqual({ kind: "xterm" });
  expect(mapKey(k({ key: "ArrowUp", code: "ArrowUp", ctrlKey: true }), false, true)).toEqual({ kind: "xterm" });
  expect(navKey(k({ key: "1", code: "Digit1", altKey: true, shiftKey: true }))).toBeNull();
});

test("F6 leaves the terminal", () => {
  expect(mapKey(key("F6", "F6"), false)).toEqual({ kind: "leave" });
  expect(mapKey(key("F6", "F6", { shiftKey: true }), false)).toEqual({ kind: "leave" });
  expect(mapKey(key("F6", "F6", { ctrlKey: true }), false)).toEqual({ kind: "xterm" });
});

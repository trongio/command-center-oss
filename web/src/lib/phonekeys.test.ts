import { expect, test } from "bun:test";
import { mapKey } from "./keys";
import { DEFAULT_PHONE_KEYS, PHONE_KEYS, resolveKeys } from "./phonekeys";

const key = (id: string) => PHONE_KEYS.find((k) => k.id === id)!;
const down = (key: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({ type: "keydown", key, code: key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

test("the bar sends the bytes a terminal expects", () => {
  expect(key("ctrl-b").data).toBe("\x02");
  expect(key("esc").data).toBe("\x1b");
  expect(key("tab").data).toBe("\t");
  expect(key("shift-tab").data).toBe("\x1b[Z");
  expect(key("ctrl-c").data).toBe("\x03");
  expect([key("left").data, key("up").data, key("down").data, key("right").data]).toEqual(["\x1b[D", "\x1b[A", "\x1b[B", "\x1b[C"]);
  expect(key("enter").data).toBe("\r");
});

test("Ctrl+Enter and Shift+Enter are the same bytes the keyboard handler sends", () => {
  expect(mapKey(down("Enter", { ctrlKey: true }), false)).toEqual({ kind: "send", data: key("ctrl-enter").data });
  expect(key("ctrl-enter").data).toBe("\x1b[13;5u");
  expect(mapKey(down("Enter", { shiftKey: true }), false)).toEqual({ kind: "send", data: key("shift-enter").data });
});

test("the defaults start with the owner's two and hold every key asked for", () => {
  expect(DEFAULT_PHONE_KEYS.slice(0, 2)).toEqual(["ctrl-b", "ctrl-enter"]);
  for (const id of ["esc", "tab", "shift-tab", "ctrl-c", "left", "up", "down", "right", "enter"]) expect(DEFAULT_PHONE_KEYS).toContain(id);
  expect(new Set(PHONE_KEYS.map((k) => k.id)).size).toBe(PHONE_KEYS.length);
});

test("a saved list keeps its order and drops what is unknown or repeated", () => {
  expect(resolveKeys(["enter", "nope", "esc", "enter", 4]).map((k) => k.id)).toEqual(["enter", "esc"]);
  expect(resolveKeys([]).map((k) => k.id)).toEqual(DEFAULT_PHONE_KEYS);
  expect(resolveKeys("esc").map((k) => k.id)).toEqual(DEFAULT_PHONE_KEYS);
});

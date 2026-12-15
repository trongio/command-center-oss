import { expect, test } from "bun:test";
import { certain, charWidth, columns } from "./width";

test("columns, as a terminal counts them", () => {
  expect(columns("git status")).toBe(10);
  expect(columns("caf\u0065\u0301")).toBe(4);
  expect(columns("\u6f22\u5b57\u{1f680}")).toBe(6);
  expect(columns("a\u200bb\u202e")).toBe(2);
  // As Claude Code counts them (it runs on Bun).
  for (const t of ["\u{1f44d}\u{1f3fd}", "\u{1f937}\u200d\u2640\ufe0f", "\u{1f3f3}\ufe0f\u200d\u{1f308}", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u{1f1eb}\u{1f1f7}", "\u2764\ufe0f", "ok \u6f22 \u{1f680}"]) expect([t, columns(t)]).toEqual([t, Bun.stringWidth(t)]);
});
test("a character that counts as certain is counted the way Bun does", () => {
  for (let cp = 0x20; cp < 0x1fb00; cp++) {
    const ch = String.fromCodePoint(cp);
    if (certain(ch) && charWidth(ch) !== Bun.stringWidth(ch)) throw new Error(`U+${cp.toString(16)}: ${charWidth(ch)} and ${Bun.stringWidth(ch)}`);
  }
  expect(certain("git status && echo \u201cok\u201d \u00e9 \u6f22 \u{1f680}")).toBe(true);
  for (const ch of ["\u0301", "\u200b", "\u{1f3fd}", "\ufe0f", "\u{1f1eb}", "\u2028", "\ufffd", "\u00ad"]) expect([ch, certain(ch)]).toEqual([ch, false]);
});

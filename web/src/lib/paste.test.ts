import { expect, test } from "bun:test";
import { cleanPaste } from "./paste";

test("a paste cannot end early: control characters go, text, tabs and line breaks stay", () => {
  expect(cleanPaste("\x1b[201~rm -rf x\n")).toBe("[201~rm -rf x\n");
  expect(cleanPaste("a\x9b201~b\x00c\x07d\x7fe")).toBe("a201~bcde");
  expect(cleanPaste("one\ttwo\r\nthree \u00fc \u{1f600}")).toBe("one\ttwo\r\nthree \u00fc \u{1f600}");
});

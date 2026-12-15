import { describe, expect, test } from "bun:test";
import { color256, parseAnsi, plain } from "./ansi";

describe("parseAnsi", () => {
  test("plain text is one span", () => {
    expect(parseAnsi("hello")).toEqual([{ text: "hello" }]);
  });
  test("basic colours and reset", () => {
    expect(parseAnsi("\x1b[0;32m41 pass\x1b[0m  ok")).toEqual([{ text: "41 pass", fg: "var(--ansi-2)" }, { text: "  ok" }]);
  });
  test("bold, dim and bright colours", () => {
    expect(parseAnsi("\x1b[1;91mERR\x1b[22;39m \x1b[2mnote")).toEqual([{ text: "ERR", fg: "var(--ansi-9)", bold: true }, { text: " " }, { text: "note", dim: true }]);
  });
  test("256 and true colour", () => {
    expect(parseAnsi("\x1b[38;5;196mA\x1b[38;2;1;2;3mB")).toEqual([{ text: "A", fg: "rgb(255 0 0)" }, { text: "B", fg: "rgb(1 2 3)" }]);
    expect(color256(244)).toBe("rgb(128 128 128)");
  });
  test("inverse swaps ground and ink", () => {
    expect(parseAnsi("\x1b[7;31mX")).toEqual([{ text: "X", fg: "var(--term-bg)", bg: "var(--ansi-1)" }]);
  });
  test("drops every other escape and control byte", () => {
    expect(parseAnsi("a\x1b[2Kb\x1b[10;4Hc\x1b]0;title\x07d\x07\x1b")).toEqual([{ text: "abc0;titled" }]);
    expect(plain("\x1b[0;1mBash\x1b[0m \x1b[?25lx")).toBe("Bash x");
  });
  test("malformed extended colour is ignored, text survives", () => {
    expect(parseAnsi("\x1b[38;5;999mA\x1b[38;9mB")).toEqual([{ text: "AB" }]);
  });
  test("markup stays text", () => {
    expect(parseAnsi("<img src=x onerror=alert(1)>")).toEqual([{ text: "<img src=x onerror=alert(1)>" }]);
  });
});

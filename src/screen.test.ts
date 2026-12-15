import { describe, expect, test } from "bun:test";
import { renderScreen } from "./screen";

const ESC = "\x1b";

describe("renderScreen", () => {
  test("plain lines, trailing blanks dropped", () => {
    expect(renderScreen("one\r\ntwo\r\n\r\n")).toEqual(["one", "two"]);
    expect(renderScreen("a\nb")).toEqual(["a", "b"]);
  });
  test("keeps colour as normalised SGR", () => {
    expect(renderScreen(`${ESC}[32mok${ESC}[39m done`)).toEqual([`${ESC}[0;32mok${ESC}[0m done`]);
    expect(renderScreen(`${ESC}[1m${ESC}[38;5;120mA${ESC}[0mB`)).toEqual([`${ESC}[0;1;38;5;120mA${ESC}[0mB`]);
  });
  test("carriage return overwrites, erase in line clears", () => {
    expect(renderScreen(`loading 10%\rloading 99%`)).toEqual(["loading 99%"]);
    expect(renderScreen(`spinner frame one\r${ESC}[2Kdone`)).toEqual(["done"]);
    expect(renderScreen(`abcdef\r${ESC}[3C${ESC}[Kx`)).toEqual(["abcx"]);
  });
  test("a redraw that moves up replaces the old frame", () => {
    const frame1 = "● Working\r\n  step 1\r\n";
    const redraw = `${ESC}[2A${ESC}[2K● Done${ESC}[1B\r${ESC}[2K  step 2\r\n`;
    expect(renderScreen(frame1 + redraw)).toEqual(["● Done", "  step 2"]);
  });
  test("clear screen starts over", () => {
    expect(renderScreen(`old\r\nold2\r\n${ESC}[2J${ESC}[3J${ESC}[Hnew`)).toEqual(["new"]);
  });
  test("returns only the last rows", () => {
    const raw = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\r\n");
    expect(renderScreen(raw, 3)).toEqual(["line 97", "line 98", "line 99"]);
  });
  test("drops OSC, mode switches, charset selection and control bytes", () => {
    const raw = `${ESC}]0;window title\x07${ESC}[?25l${ESC}[?2026h${ESC}(Ba\x00\x07b${ESC}]8;;https://example.test${ESC}\\link${ESC}]8;;${ESC}\\`;
    expect(renderScreen(raw)).toEqual(["ablink"]);
  });
  test("output never carries an escape other than SGR", () => {
    const hostile = `${ESC}[31mred${ESC}[5n${ESC}Pq#0;2;0;0;0${ESC}\\${ESC}[6n${ESC}c${ESC}[2;3Hx${ESC}]52;c;AAAA\x07\x9b31m`;
    for (const line of renderScreen(hostile)) expect(line.replace(/\x1b\[0(;[0-9;]*)?m/g, "")).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
  });
  test("unterminated sequences do not hang or throw", () => {
    expect(renderScreen(`ok${ESC}[`)).toEqual(["ok"]);
    expect(renderScreen(`ok${ESC}]0;never ends`)).toEqual(["ok"]);
    expect(renderScreen(`ok${ESC}`)).toEqual(["ok"]);
  });
  test("caps the total size by dropping colour", () => {
    const row = Array.from({ length: 200 }, (_, i) => `${ESC}[3${i % 8}mx`).join("");
    const lines = renderScreen(Array(24).fill(row).join("\r\n"), 24, 16_000);
    expect(lines.join("").length).toBeLessThanOrEqual(16_000);
    expect(lines[0]).toBe("x".repeat(200));
  });
  test("wide rows and far cursor moves stay bounded", () => {
    expect(renderScreen("y".repeat(1000))[0].length).toBe(400);
    expect(renderScreen(`${ESC}[99999Bz`, 5).length).toBeLessThanOrEqual(5);
  });
});

import { expect, test } from "bun:test";
import { REPO_PALETTE } from "./repo";
import { contrast, identityFor, mix, readable } from "./tint";

const dark = { ground: "#080d16", bar: "#0d1422", fg: "#dfe5ef" };
const light = { ground: "#fbfcfe", bar: "#eef1f6", fg: "#1b2333" };

test("mix moves between two colours", () => {
  expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
  expect(mix("#102030", "#ffffff", 0)).toBe("#102030");
});

test("off, or no colour, leaves the terminal alone", () => {
  expect(identityFor("#6badff", "off", false, dark)).toBeNull();
  expect(identityFor(undefined, "strong", false, dark)).toBeNull();
  expect(identityFor("blue", "strong", false, dark)).toBeNull();
  expect(identityFor("#6badff", undefined, false, dark)).not.toBeNull();
});

test("every palette colour keeps text readable at both strengths on both grounds", () => {
  for (const { hex } of REPO_PALETTE)
    for (const tint of ["subtle", "strong"] as const) {
      const d = identityFor(hex, tint, false, dark)!;
      expect(contrast(dark.fg, d.ground)).toBeGreaterThan(12);
      // Claude Code's grey (153,153,153) and the muted bar text stay AA.
      expect(contrast("#999999", d.ground)).toBeGreaterThan(4.5);
      expect(contrast("#93a0b6", d.bar)).toBeGreaterThan(4.5);
      expect(contrast(dark.fg, d.selection)).toBeGreaterThan(4.5);
      expect(contrast(d.cursor, d.ground)).toBeGreaterThan(3);
      const l = identityFor(hex, tint, true, light)!;
      expect(contrast(light.fg, l.ground)).toBeGreaterThan(11);
      expect(contrast("#53607a", l.bar)).toBeGreaterThan(4.5);
      expect(contrast(light.fg, l.selection)).toBeGreaterThan(4.5);
      expect(contrast(l.cursor, l.ground)).toBeGreaterThan(3);
    }
});

test("strong is further from the base than subtle", () => {
  const s = identityFor("#6badff", "subtle", false, dark)!;
  const g = identityFor("#6badff", "strong", false, dark)!;
  expect(contrast(g.ground, dark.ground)).toBeGreaterThan(contrast(s.ground, dark.ground));
});

test("preview colours that would wash out on a ground are made readable", () => {
  for (const c of ["rgb(153 153 153)", "rgb(215 119 87)", "rgb(255 255 255)", "rgb(110 118 135)"]) expect(contrast(readable(c, "#fbfcfe", "#1b2333"), "#fbfcfe")).toBeGreaterThanOrEqual(4.5);
  expect(readable("rgb(27 35 51)", "#fbfcfe", "#1b2333")).toBe("#1b2333");
  expect(readable("var(--ansi-2)", "#fbfcfe", "#1b2333")).toBe("var(--ansi-2)");
  expect(contrast(readable("rgb(60 60 60)", "#080d16", "#dfe5ef"), "#080d16")).toBeGreaterThanOrEqual(4.5);
});

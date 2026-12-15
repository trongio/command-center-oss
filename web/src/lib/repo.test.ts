import { describe, expect, test } from "bun:test";
import { REPO_PALETTE, assignColors, hashColor, monogram } from "./repo";

describe("repo colours", () => {
  test("hash colour is stable and from the palette", () => {
    expect(hashColor("storefront")).toBe(hashColor("storefront"));
    expect(REPO_PALETTE.map((p) => p.hex)).toContain(hashColor("anything"));
  });
  test("explicit colours win and automatic ones avoid them", () => {
    const repos = Array.from({ length: 11 }, (_, i) => ({ name: `repo-${i}` }));
    const m = assignColors([{ name: "pinned", color: "#6badff" }, ...repos.slice(0, 10)]);
    expect(m.get("pinned")).toBe("#6badff");
    expect(new Set(m.values()).size).toBe(11);
  });
  test("adding a repo keeps the earlier colours", () => {
    const a = assignColors([{ name: "one" }, { name: "two" }]);
    const b = assignColors([{ name: "one" }, { name: "two" }, { name: "three" }]);
    expect(b.get("one")).toBe(a.get("one"));
    expect(b.get("two")).toBe(a.get("two"));
  });
  test("monogram", () => {
    expect(monogram("billing-service")).toBe("BS");
    expect(monogram("storefront")).toBe("St");
    expect(monogram("x")).toBe("X");
    expect(monogram("")).toBe("?");
  });
});

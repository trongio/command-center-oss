import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ICON_NAMES } from "./icon-names";

test("every icon is in the Font Awesome Free package", () => {
  const css = readFileSync(join(import.meta.dir, "..", "..", "node_modules", "@fortawesome", "fontawesome-free", "css", "all.css"), "utf8");
  expect(ICON_NAMES.filter((n) => !new RegExp(`^\\.fa-${n}[ ,{]`, "m").test(css))).toEqual([]);
});

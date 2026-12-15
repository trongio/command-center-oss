import { expect, test } from "bun:test";
import { shareRows } from "./FitList";

test("everything shows when it fits", () => {
  expect(shareRows(500, 100, [{ heights: [100, 100], gap: 10 }, { heights: [50], gap: 0 }])).toEqual([2, 1]);
});

test("rows are handed out in turns, and a cut list keeps room for its +N more line", () => {
  // 100 fixed + list A (3 x 100, gap 10) + list B (3 x 50): 390 holds one row of each, a second of B, and both "+N more" lines.
  expect(shareRows(390, 100, [{ heights: [100, 100, 100], gap: 10 }, { heights: [50, 50, 50], gap: 0 }])).toEqual([1, 2]);
});

test("with no room, nothing shows", () => {
  expect(shareRows(120, 100, [{ heights: [100], gap: 0 }])).toEqual([0]);
});

test("the top row of every list shows even when there is no room for it", () => {
  expect(shareRows(120, 100, [{ heights: [100, 100], gap: 0 }, { heights: [80], gap: 0 }], 1)).toEqual([1, 1]);
});

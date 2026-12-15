import { expect, test } from "bun:test";
import { layoutPage, minTileWidth, neighbour, pageCapacity, paginate, reorder } from "./grid";

const area = (width: number, height: number) => ({ width, height, minW: 650, minH: 250, gap: 8 });
const ultrawide = area(2930, 1340);
const fullHd = area(1480, 1000);
const portrait = area(680, 1840);
const laptop = area(1030, 820);
const shape = (n: number, a = ultrawide) => {
  const p = layoutPage(n, a);
  return `${p.cols}x${p.rows}`;
};

test("eighty columns of 13px text need about 650px", () => {
  expect(minTileWidth(13)).toBe(646);
  expect(minTileWidth(14)).toBeGreaterThan(minTileWidth(13));
});

test("the wanted shapes on a wide screen", () => {
  expect(shape(1)).toBe("1x1");
  expect(shape(2)).toBe("2x1");
  expect(shape(3)).toBe("2x2");
  expect(shape(4)).toBe("2x2");
  expect(shape(5)).toBe("3x2");
  expect(shape(6)).toBe("3x2");
  expect(shape(7)).toBe("3x3");
  expect(shape(9)).toBe("3x3");
});

test("a short last row shares the width", () => {
  expect(layoutPage(3, ultrawide)).toMatchObject({ tracks: 2, spans: [1, 1, 2] });
  expect(layoutPage(5, ultrawide)).toMatchObject({ tracks: 6, spans: [2, 2, 2, 3, 3] });
  expect(layoutPage(4, ultrawide).spans).toEqual([1, 1, 1, 1]);
  expect(layoutPage(7, ultrawide)).toMatchObject({ tracks: 3, spans: [1, 1, 1, 1, 1, 1, 3] });
});

test("a tall area stacks", () => {
  expect(shape(2, portrait)).toBe("1x2");
  expect(shape(3, portrait)).toBe("1x3");
  expect(shape(2, area(1400, 1700))).toBe("1x2");
  expect(shape(4, area(1400, 1700))).toBe("2x2");
});

test("columns give way before a tile drops under eighty columns", () => {
  // Two do not fit side by side on a laptop beside the list, so they stack.
  expect(shape(2, laptop)).toBe("1x2");
  expect(shape(3, laptop)).toBe("1x3");
  // Full HD holds two columns, never three.
  expect(shape(6, fullHd)).toBe("2x3");
  for (const a of [ultrawide, fullHd, portrait, laptop])
    for (let n = 1; n <= pageCapacity(a); n++) {
      const p = layoutPage(n, a);
      expect((a.width - (p.cols - 1) * a.gap) / p.cols).toBeGreaterThanOrEqual(a.minW);
      expect((a.height - (p.rows - 1) * a.gap) / p.rows).toBeGreaterThanOrEqual(a.minH);
    }
});

test("a short area adds columns instead of rows", () => {
  expect(shape(3, area(2930, 400))).toBe("3x1");
  expect(shape(4, area(2930, 400))).toBe("4x1");
});

test("what does not fit goes to more pages", () => {
  expect(paginate(6, ultrawide)).toEqual({ perPage: 6, pages: 1 });
  expect(pageCapacity(laptop)).toBe(3);
  expect(paginate(7, laptop)).toEqual({ perPage: 3, pages: 3 });
  expect(paginate(0, laptop)).toEqual({ perPage: 1, pages: 1 });
  // An area smaller than one tile still shows one at a time.
  expect(paginate(4, area(300, 200))).toEqual({ perPage: 1, pages: 4 });
  expect(shape(1, area(300, 200))).toBe("1x1");
});

test("arrow keys move between tiles", () => {
  const five = layoutPage(5, ultrawide); // 3 over 2
  expect(neighbour(0, "right", five)).toBe(1);
  expect(neighbour(2, "right", five)).toBe(2);
  expect(neighbour(0, "left", five)).toBe(0);
  expect(neighbour(0, "down", five)).toBe(3);
  expect(neighbour(1, "down", five)).toBe(4);
  expect(neighbour(2, "down", five)).toBe(4);
  expect(neighbour(4, "up", five)).toBe(2);
  expect(neighbour(3, "up", five)).toBe(0);
  expect(neighbour(3, "down", five)).toBe(3);
  const three = layoutPage(3, ultrawide); // 2 over 1
  expect(neighbour(2, "up", three)).toBe(1);
  expect(neighbour(1, "down", three)).toBe(2);
});

test("reorder moves one item", () => {
  expect(reorder(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
  expect(reorder(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  const same = ["a", "b"];
  expect(reorder(same, 1, 1)).toBe(same);
  expect(reorder(same, 0, 5)).toBe(same);
});

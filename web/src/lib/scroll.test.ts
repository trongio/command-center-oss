import { expect, test } from "bun:test";
import { lineStepper, scrollTarget } from "./scroll";
import { fitScale } from "./image";

test("the wheel goes to a program that asked for the mouse, else to the history", () => {
  expect(scrollTarget(true, true, false)).toBe("app");
  expect(scrollTarget(true, false, false)).toBe("app");
  expect(scrollTarget(false, false, false)).toBe("buffer");
  expect(scrollTarget(false, false, true)).toBe("buffer");
});

test("on the alternate screen without the mouse, only a shell gets arrow keys", () => {
  expect(scrollTarget(false, true, true)).toBe("arrows");
  expect(scrollTarget(false, true, false)).toBe("none");
});

test("a drag becomes whole lines and keeps the remainder", () => {
  const step = lineStepper(16);
  expect(step(10)).toBe(0);
  expect(step(10)).toBe(-1); // 20 px down: one line of earlier output
  expect(step(44)).toBe(-3); // 4 + 44 = 48
  expect(step(-16)).toBe(1);
  expect(step(-7)).toBe(0);
});

test("a large photo is scaled down to fit, a small one is left alone", () => {
  expect(fitScale(4000, 3000)).toBeCloseTo(0.64);
  expect(fitScale(3000, 4000)).toBeCloseTo(0.64);
  expect(fitScale(800, 600)).toBe(1);
});

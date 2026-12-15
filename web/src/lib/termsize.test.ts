import { describe, expect, test } from "bun:test";
import { joinTile, leaveTile, mayClaim, touchTile } from "./termsize";

describe("which tile claims a session's size", () => {
  test("a hidden or unfocused page never claims", () => {
    joinTile("a:1", "t1");
    expect(mayClaim("a:1", "t1", false, true)).toBe(false);
    expect(mayClaim("a:1", "t1", true, false)).toBe(false);
    expect(mayClaim("a:1", "t1", true, true)).toBe(true);
    leaveTile("a:1", "t1");
  });

  test("two tiles of one session: the first shown leads, then the last touched", () => {
    joinTile("a:2", "wide");
    joinTile("a:2", "narrow");
    expect(mayClaim("a:2", "wide", true, true)).toBe(true);
    expect(mayClaim("a:2", "narrow", true, true)).toBe(false);
    touchTile("a:2", "narrow");
    expect(mayClaim("a:2", "wide", true, true)).toBe(false);
    expect(mayClaim("a:2", "narrow", true, true)).toBe(true);
    leaveTile("a:2", "wide");
    expect(mayClaim("a:2", "narrow", true, true)).toBe(true);
    leaveTile("a:2", "narrow");
    // Nobody leads: whichever is shown next may claim.
    expect(mayClaim("a:2", "other", true, true)).toBe(true);
  });

  test("tiles of different sessions do not affect each other", () => {
    joinTile("a:3", "x");
    joinTile("a:4", "y");
    touchTile("a:3", "x");
    expect(mayClaim("a:4", "y", true, true)).toBe(true);
    leaveTile("a:3", "x");
    leaveTile("a:4", "y");
  });
});

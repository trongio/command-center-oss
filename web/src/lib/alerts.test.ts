import { expect, test } from "bun:test";
import { FOREVER, HOUR, muteWords, mutedAt } from "./alerts";

const now = 1_800_000_000_000;

test("a timed mute ends by itself, an open one does not", () => {
  expect(mutedAt(0, now)).toBe(false);
  expect(mutedAt(now + HOUR, now)).toBe(true);
  expect(mutedAt(now - 1, now)).toBe(false);
  expect(mutedAt(FOREVER, now)).toBe(true);
});

test("says how long is left in plain words", () => {
  expect(muteWords(0, now)).toBeNull();
  expect(muteWords(now - 5, now)).toBeNull();
  expect(muteWords(now + HOUR, now)).toBe("Muted for 60 min");
  expect(muteWords(now + 20_000, now)).toBe("Muted for 1 min");
  expect(muteWords(now + 8 * HOUR, now)).toBe("Muted for 8 h");
  expect(muteWords(FOREVER, now)).toBe("Muted until you turn it back on");
});

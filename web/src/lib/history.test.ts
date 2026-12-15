import { describe, expect, test } from "bun:test";
import type { Conv } from "../../../src/history";
import { countWords, groupByAge, sizeWords } from "./history";

const conv = (id: string, lastAt: number): Conv => ({ account: "a", id, title: id, named: false, first: "", last: "", startedAt: lastAt, lastAt, messages: 2, approx: false, bytes: 1, folder: null, where: "", scope: "home", repo: null, automated: false, hidden: false, live: null });

describe("history words", () => {
  test("Today, This week and Older, empty groups left out", () => {
    const now = new Date(2026, 2, 12, 15, 0).getTime();
    const at = (d: number, h: number) => new Date(2026, 2, d, h, 0).getTime();
    const g = groupByAge([conv("now", at(12, 14)), conv("early", at(12, 0)), conv("yesterday", at(11, 23)), conv("six", at(6, 0)), conv("seven", at(5, 23)), conv("old", at(1, 9))], now);
    expect(g.map((x) => [x.label, x.items.map((c) => c.id)])).toEqual([
      ["Today", ["now", "early"]],
      ["This week", ["yesterday", "six"]],
      ["Older", ["seven", "old"]],
    ]);
    expect(groupByAge([conv("old", at(1, 9))], now).map((x) => x.label)).toEqual(["Older"]);
    expect(groupByAge([], now)).toEqual([]);
  });
  test("sizes and counts", () => {
    expect(sizeWords(300)).toBe("1 KB");
    expect(sizeWords(640_000)).toBe("625 KB");
    expect(sizeWords(2_900_000)).toBe("2.8 MB");
    expect(sizeWords(240_000_000)).toBe("229 MB");
    expect(sizeWords(3_400_000_000)).toBe("3.2 GB");
    expect(countWords({ messages: 1, approx: false })).toBe("1 message");
    expect(countWords({ messages: 1200, approx: true })).toBe("about 1,200 messages");
  });
});

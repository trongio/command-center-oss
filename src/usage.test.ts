import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readUsage } from "./claude";

const dir = mkdtempSync(join(tmpdir(), "cc-usage-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const account = { id: "a", label: "A", configDir: dir };
const now = Math.floor(Date.now() / 1000);
const write = (...cols: (string | number)[]) => writeFileSync(join(dir, "usage-limits.tsv"), cols.join("\t") + "\n");

test("no file is no data", () => {
  expect(readUsage(account)).toEqual({ account: "a", updatedAt: null, fiveHour: null, sevenDay: null, fiveHourResetsAt: null, sevenDayResetsAt: null });
});

test("a dash is a limit the account does not have", () => {
  write(now, "-", 41, "-", now + 1000);
  expect(readUsage(account)).toMatchObject({ updatedAt: now, fiveHour: null, sevenDay: 41, fiveHourResetsAt: null });
});

test("a limit whose reset has passed reads as 0%, but one the account does not have stays missing", () => {
  write(now, 80, "-", now - 10, now - 10);
  expect(readUsage(account)).toMatchObject({ fiveHour: 0, sevenDay: null });
});

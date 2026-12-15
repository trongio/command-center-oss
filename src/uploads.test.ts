import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { imageTypeOf, storedName } from "./upload-rules";
import { LIMITS, saveUpload, sweep } from "./uploads";

const TAG = "a1b2c3d4e5f6";
const temp = () => join(mkdtempSync(join(tmpdir(), "cc-up-")), "uploads");
const stream = (...parts: (string | Uint8Array)[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(typeof p === "string" ? new TextEncoder().encode(p) : p);
      c.close();
    },
  });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3]);
const limits = (o: Partial<typeof LIMITS>) => ({ ...LIMITS, spare: 0, ...o });
const refused = (p: Promise<unknown>) => p.then(() => null, (e: { status?: number; message: string }) => ({ status: e.status, message: e.message }));

test("a stored name keeps the readable part and the ending", () => {
  const cases: Record<string, string> = {
    "report-2026.pdf": `report-2026.${TAG}.pdf`,
    "Q3 report (final).xlsx": `Q3-report-final.${TAG}.xlsx`,
    "archive.tar.gz": `archive.tar.${TAG}.gz`,
    "Résumé.docx": `Resume.${TAG}.docx`,
    Makefile: `Makefile.${TAG}`,
    "v1.2 final notes": `v1.2-final-notes.${TAG}`,
    ".env": `env.${TAG}`,
    "IMG_0001.JPG": `IMG_0001.${TAG}.JPG`,
  };
  for (const [name, want] of Object.entries(cases)) expect(storedName(name, TAG)).toBe(want);
});

test("a hostile name comes out safe to type into a terminal", () => {
  const hostile = [
    "", " ", ".", "..", "...", "/", "\\", "-", "--help", "-rf", "~", "~root", "!ls", "#x",
    "../../etc/passwd", "..\\..\\windows\\system32\\cmd.exe", "/etc/shadow", "a/../../b.txt", "....//x", "a..b...c", "x.", "x..", ".htaccess", ".hidden.txt",
    "a\nrm -rf ~\n.txt", "a\r.png", "a\u0000.pdf", "\u001b[31mred\u001b[0m.txt", "\u001b]0;title\u0007.txt", "a\u0003\u0004.txt", "\u0016.png", "a\u009bm.txt",
    "$(reboot).txt", "`id`.txt", "a;b|c&d>e<f.txt", "it's \"quoted\".txt", "a b\tc.txt", "*?[x]{a,b}.txt", "x.p$(id)ng", "x.$(id)", "%2e%2e%2f.txt", "a=b.txt", "@file.txt", "/clear", "1",
    "отчёт.pdf", "レポート", "📄.📄", "‮gnp.exe", "a​.txt", "．．／．．／x.txt", "x․․y.txt", "\ud800.txt", "Ⅷ ﬁle.txt",
    "a".repeat(5000) + ".txt", "a." + "b".repeat(5000), ".".repeat(1000), "-".repeat(999) + "x", "é".repeat(2000), "ﷺ".repeat(1000),
  ];
  for (const name of hostile) {
    const out = storedName(name, TAG);
    expect(out).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
    expect(out).not.toContain("..");
    expect(out).toContain(`.${TAG}`);
    expect(out.length).toBeLessThan(100);
    expect(basename(out)).toBe(out);
  }
  expect(storedName("", TAG)).toBe(`file.${TAG}`);
  expect(storedName("レポート.pdf", TAG)).toBe(`file.${TAG}.pdf`);
  expect(storedName("写真.png", TAG)).toBe(`image.${TAG}.png`);
  expect(storedName("../../etc/passwd", TAG)).toBe(`passwd.${TAG}`);
});

test("only an ending makes a file a picture", () => {
  expect(["a.png", "a.JPG", "a.jpeg", "a.webp", "a.gif"].map(imageTypeOf)).toEqual(["png", "jpeg", "jpeg", "webp", "gif"]);
  expect(["a.svg", "png", "a.png.txt", "a.constructor", ""].map(imageTypeOf)).toEqual([null, null, null, null, null]);
});

test("a file is kept whole under mode 0600 in a folder only its owner can open", async () => {
  const dir = temp();
  const path = await saveUpload(stream("#!/bin/sh\n", "echo hi\n"), { name: "run me.sh", declared: 18 }, { dir, limits: limits({}) });
  expect(path).toMatch(/\/uploads\/run-me\.[0-9a-f]{12}\.sh$/);
  expect(readFileSync(path, "utf8")).toBe("#!/bin/sh\necho hi\n");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(statSync(dir).mode & 0o777).toBe(0o700);
  const again = await saveUpload(stream("x"), { name: "run me.sh", declared: 1 }, { dir, limits: limits({}) });
  expect(again).not.toBe(path);
});

test("a body is cut off at the limit, whatever it said about its size, and nothing of it stays", async () => {
  const dir = temp();
  const o = { dir, limits: limits({ file: 10 }) };
  expect(await refused(saveUpload(stream("x"), { name: "a.txt", declared: 11 }, o))).toMatchObject({ status: 413 });
  expect(existsSync(dir)).toBe(false);
  // No Content-Length: an endless body stops being read soon after the limit.
  let sent = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(c) {
      c.enqueue(new Uint8Array(4));
      sent += 4;
    },
    cancel() {
      cancelled = true;
    },
  });
  expect(await refused(saveUpload(endless, { name: "a.txt", declared: null }, o))).toMatchObject({ status: 413 });
  expect(sent).toBeLessThan(40);
  expect(cancelled).toBe(true);
  // More than was declared, less than was declared, and nothing at all.
  expect(await refused(saveUpload(stream("123456"), { name: "a.txt", declared: 5 }, o))).toMatchObject({ status: 413 });
  expect(await refused(saveUpload(stream("1234"), { name: "a.txt", declared: 5 }, o))).toMatchObject({ status: 400 });
  expect(await refused(saveUpload(stream(), { name: "a.txt", declared: null }, o))).toMatchObject({ status: 400 });
  expect(await refused(saveUpload(null, { name: "a.txt", declared: 0 }, o))).toMatchObject({ status: 400 });
  expect(readdirSync(dir)).toEqual([]);
  await saveUpload(stream("12345", "67890"), { name: "a.txt", declared: null }, o);
  expect(readdirSync(dir)).toHaveLength(1);
});

test("an upload that breaks off or is stopped leaves nothing and frees its place", async () => {
  const dir = temp();
  const o = { dir, limits: limits({ atOnce: 1 }) };
  const broken = new ReadableStream<Uint8Array>({
    pull(c) {
      c.enqueue(new Uint8Array(3));
      c.error(new Error("gone"));
    },
  });
  expect(await refused(saveUpload(broken, { name: "a", declared: null }, o))).not.toBeNull();
  const ctl = new AbortController();
  const stalled = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(3)) });
  const waiting = refused(saveUpload(stalled, { name: "a", declared: null, signal: ctl.signal }, o));
  expect(await refused(saveUpload(stream("x"), { name: "b", declared: 1 }, o))).toMatchObject({ status: 429 });
  await Bun.sleep(20);
  expect(readdirSync(dir)).toHaveLength(1);
  ctl.abort();
  expect(await waiting).toMatchObject({ status: 400 });
  expect(readdirSync(dir)).toEqual([]);
  expect(await saveUpload(stream("x"), { name: "b", declared: 1 }, o)).toContain("/b.");
});

test("the folder has a limit of its own, uploads on their way included, and the disk keeps some room", async () => {
  const dir = temp();
  const o = { dir, limits: limits({ file: 10, folder: 25 }) };
  await saveUpload(stream("1234567890"), { name: "a", declared: 10 }, o);
  const ctl = new AbortController();
  const waiting = refused(saveUpload(new ReadableStream(), { name: "b", declared: 10, signal: ctl.signal }, o));
  expect(await refused(saveUpload(stream("123456"), { name: "c", declared: 6 }, o))).toMatchObject({ status: 507 });
  await saveUpload(stream("12345"), { name: "c", declared: 5 }, o);
  ctl.abort();
  await waiting;
  // Without a declared size the largest file has to fit.
  expect(await refused(saveUpload(stream("1"), { name: "d", declared: null }, o))).toBeNull();
  expect(await refused(saveUpload(stream("1"), { name: "d", declared: null }, o))).toMatchObject({ status: 507 });
  expect(await refused(saveUpload(stream("1"), { name: "e", declared: 1 }, { dir, limits: { ...LIMITS, spare: Number.MAX_SAFE_INTEGER } }))).toMatchObject({ status: 507 });
});

test("a picture has to start like one, even when its first bytes come one at a time", async () => {
  const dir = temp();
  const o = { dir, limits: limits({ image: 100 }) };
  const path = await saveUpload(stream(...[...PNG].map((b) => new Uint8Array([b]))), { name: "shot.PNG", declared: PNG.length }, o);
  expect(new Uint8Array(readFileSync(path))).toEqual(PNG);
  expect(await refused(saveUpload(stream("<html>not a picture</html>"), { name: "a.png", declared: null }, o))).toMatchObject({ status: 400 });
  expect(await refused(saveUpload(stream(PNG), { name: "a.gif", declared: null }, o))).toMatchObject({ status: 400 });
  expect(await refused(saveUpload(stream(PNG.slice(0, 8)), { name: "a.png", declared: null }, o))).toMatchObject({ status: 400 });
  expect(await refused(saveUpload(stream(PNG), { name: "a.png", declared: 101 }, o))).toMatchObject({ status: 413 });
  expect(readdirSync(dir)).toEqual([basename(path)]);
});

test("files older than a week go, the rest stay and are counted", async () => {
  const dir = temp();
  const o = { dir, limits: limits({}) };
  const old = await saveUpload(stream("old"), { name: "old", declared: 3 }, o);
  const now = Date.now();
  utimesSync(old, new Date(now - 8 * 86_400_000), new Date(now - 8 * 86_400_000));
  const outside = join(dir, "..", "outside.txt");
  writeFileSync(outside, "keep");
  symlinkSync(outside, join(dir, "link"));
  const fresh = await saveUpload(stream("fresh"), { name: "fresh", declared: 5 }, o);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(fresh)).toBe(true);
  expect(readFileSync(outside, "utf8")).toBe("keep");
  expect(sweep(dir, now)).toBe(5);
});

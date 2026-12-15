import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aspectOf, checkUpload, detectLogo, fileInside } from "./logos";
import { isImage } from "./uploads";

const root = mkdtempSync(join(tmpdir(), "cc-logos-"));
const repo = join(root, "repo");
const outside = join(root, "outside");
mkdirSync(join(repo, "public/images"), { recursive: true });
mkdirSync(outside);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const svg = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}"/></svg>`;
function png(w: number, h: number) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

test("only image files inside the folder are accepted", () => {
  writeFileSync(join(repo, "logo.svg"), svg(64, 64));
  writeFileSync(join(repo, "notes.txt"), "hello");
  writeFileSync(join(outside, "secret.svg"), svg(10, 10));
  symlinkSync(join(outside, "secret.svg"), join(repo, "link.svg"));
  expect(fileInside(repo, join(repo, "logo.svg"))?.path).toBe(join(repo, "logo.svg"));
  expect(fileInside(repo, join(repo, "notes.txt"))).toBeNull();
  expect(fileInside(repo, join(repo, "../outside/secret.svg"))).toBeNull();
  // A link that points out of the folder is followed first, then refused.
  expect(fileInside(repo, join(repo, "link.svg"))).toBeNull();
  expect(fileInside(repo, join(repo, "missing.svg"))).toBeNull();
  expect(fileInside(repo, repo)).toBeNull();
  writeFileSync(join(repo, "huge.png"), Buffer.alloc(600 * 1024));
  expect(fileInside(repo, join(repo, "huge.png"))).toBeNull();
});

test("reads the shape of a picture", () => {
  writeFileSync(join(repo, "wide.svg"), svg(300, 60));
  writeFileSync(join(repo, "icon.png"), png(512, 512));
  expect(aspectOf(join(repo, "wide.svg"))).toBe(5);
  expect(aspectOf(join(repo, "icon.png"))).toBe(1);
  expect(aspectOf(join(repo, "notes.txt"))).toBeNull();
});

test("a square mark wins over a wordmark that comes earlier in the list", () => {
  rmSync(join(repo, "logo.svg"));
  rmSync(join(repo, "icon.png"));
  writeFileSync(join(repo, "public/images/logo.svg"), svg(300, 60));
  expect(detectLogo(repo)).toBe(join(repo, "public/images/logo.svg"));
  writeFileSync(join(repo, "public/favicon.svg"), svg(32, 32));
  expect(detectLogo(repo)).toBe(join(repo, "public/favicon.svg"));
  writeFileSync(join(repo, "public/images/logo-mark.svg"), svg(64, 64));
  expect(detectLogo(repo)).toBe(join(repo, "public/images/logo-mark.svg"));
  expect(detectLogo(outside)).toBeNull();
});

test("uploads are checked against their type, and active SVG content is refused", () => {
  expect(checkUpload("png", png(64, 64))).toBeNull();
  expect(checkUpload("png", Buffer.from(svg(1, 1)))).toContain("not a PNG");
  expect(checkUpload("webp", Buffer.from("RIFF0000WEBPVP8 "))).toBeNull();
  expect(checkUpload("webp", png(1, 1))).toContain("not a WebP");
  expect(checkUpload("svg", Buffer.from(svg(64, 64)))).toBeNull();
  expect(checkUpload("svg", Buffer.from("hello"))).toContain("not an SVG");
  expect(checkUpload("svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toContain("scripts");
  expect(checkUpload("svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="x()"></svg>'))).toContain("scripts");
  expect(checkUpload("svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:x()"/></svg>'))).toContain("scripts");
  expect(checkUpload("png", Buffer.alloc(0))).toContain("empty");
  expect(checkUpload("png", Buffer.alloc(600 * 1024))).toContain("larger");
});

test("pasted images are checked by their first bytes", () => {
  expect(isImage("png", png(4, 4))).toBe(true);
  expect(isImage("jpeg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(20).fill(0)]))).toBe(true);
  expect(isImage("gif", Buffer.from("GIF89a" + "0".repeat(20)))).toBe(true);
  expect(isImage("jpeg", png(4, 4))).toBe(false);
  expect(isImage("png", Buffer.from("short"))).toBe(false);
});

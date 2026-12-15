import { expect, test } from "bun:test";
import { FILES_AT_ONCE, FILE_MAX_BYTES } from "../../../src/upload-rules";
import { filesIn } from "./clipboard";
import { canShrink, imageName, prepareFile } from "./image";
import { accept, fileSize, showName, uploadUrl } from "./upload";

const file = (name: string, type = "", size = 1) => ({ name, type, size }) as File;
const item = (f: File | null, dir = false) => ({ kind: "file", type: f?.type ?? "", getAsFile: () => f, webkitGetAsEntry: () => (f ? { isDirectory: dir, name: f.name } : null) });
const drop = (items: unknown[], files: File[] = []) => ({ items, files }) as unknown as DataTransfer;

test("a drop gives every file and names the folders apart", () => {
  const a = file("a.pdf"), b = file("b.png", "image/png"), d = file("photos");
  expect(filesIn(drop([{ kind: "string", type: "text/plain" }, item(a), item(d, true), item(b)], [a, d, b]))).toEqual({ files: [a, b], folders: ["photos"] });
  // Only one of the two lists filled in.
  expect(filesIn(drop([], [a, b])).files).toEqual([a, b]);
  expect(filesIn(drop([item(a)])).files).toEqual([a]);
  expect(filesIn(drop([{ kind: "string", type: "text/plain" }]))).toEqual({ files: [], folders: [] });
  expect(filesIn(null)).toEqual({ files: [], folders: [] });
});

test("folders, empty files, large files and too many files are refused one by one", () => {
  const big = file("film.mkv", "video/x-matroska", FILE_MAX_BYTES + 1);
  const photo = file("photo.jpg", "image/jpeg", FILE_MAX_BYTES + 1);
  const r = accept({ files: [file("a"), file("none", "", 0), big, photo], folders: ["src"] });
  expect(r.files.map((f) => f.name)).toEqual(["a", "photo.jpg"]);
  expect(r.problems.map((p) => p.name)).toEqual(["src", "none", "film.mkv"]);
  const many = accept({ files: Array.from({ length: FILES_AT_ONCE + 2 }, (_, i) => file(`f${i}`)), folders: [] });
  expect(many.files).toHaveLength(FILES_AT_ONCE);
  expect(many.problems.map((p) => p.name)).toEqual([`f${FILES_AT_ONCE}`, `f${FILES_AT_ONCE + 1}`]);
});

test("any name can go into the address", () => {
  expect(uploadUrl(null, "a b&c=d#e?.txt")).toBe("/api/sessions/file?name=a%20b%26c%3Dd%23e%3F.txt");
  expect(uploadUrl({ acct: "work", id: "7c5dcf5d" }, "")).toBe("/api/sessions/work/7c5dcf5d/file?name=");
  expect(uploadUrl(null, "\ud83d.txt")).toBe("/api/sessions/file?name=_.txt");
  expect(new URL(uploadUrl(null, "📄".repeat(900)), "http://x").searchParams.get("name")!.length).toBeLessThanOrEqual(1000);
});

test("names and sizes as they are shown", () => {
  expect(showName("a\n‮b.txt")).toBe("a b.txt");
  expect(showName("")).toBe("The file");
  expect([10, 12_000, 3.4 * 1024 * 1024, FILE_MAX_BYTES].map(fileSize)).toEqual(["1 KB", "12 KB", "3.4 MB", "50 MB"]);
});

test("a picture's name follows what it was turned into, and other files are left alone", async () => {
  expect(imageName("IMG_1.heic", "jpeg")).toBe("IMG_1.jpg");
  expect(imageName("a.JPEG", "jpeg")).toBe("a.JPEG");
  expect(imageName("", "png")).toBe("image.png");
  expect(canShrink(file("a", "image/svg+xml"))).toBe(false);
  const svg = new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" });
  expect(await prepareFile(svg)).toEqual({ blob: svg, name: "logo.svg" });
  // No createImageBitmap here, as in a browser that cannot draw it: the photo itself goes.
  const heic = new File(["x"], "IMG_1.heic", { type: "image/heic" });
  expect(await prepareFile(heic)).toEqual({ blob: heic, name: "IMG_1.heic" });
});

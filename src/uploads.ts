import { lstatSync, mkdirSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { CONFIG_DIR } from "./config";
import { fail } from "./http";
import { FILE_MAX_BYTES, IMAGE_MAX_BYTES, type ImageType, MB, imageTypeOf, storedName } from "./upload-rules";

// Files added to a message: pasted, dropped or picked. Claude Code reads a file when its path is in
// the prompt, so the page uploads it, the server keeps it here and answers with the path, and the page
// types that path. Nothing here is ever run, unpacked or served back. Files older than a week are
// removed when the next one is added.

export const UPLOAD_DIR = join(CONFIG_DIR, "uploads");
const KEEP_MS = 7 * 86_400_000;

export const LIMITS = {
  file: FILE_MAX_BYTES,
  image: IMAGE_MAX_BYTES,
  /** The whole uploads folder. */
  folder: 1024 * MB,
  /** What must stay free on the disk. */
  spare: 512 * MB,
  /** Uploads running at the same time, over all pages. */
  atOnce: 4,
};

/** True when the bytes start the way an image of that type does. */
export function isImage(type: ImageType, b: Buffer): boolean {
  if (b.length < 16) return false;
  if (type === "png") return b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a;
  if (type === "jpeg") return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (type === "gif") return b.toString("latin1", 0, 4) === "GIF8";
  return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
}

/** Files being written now, and the bytes set aside for each. */
const writing = new Map<string, number>();
const setAside = () => [...writing.values()].reduce((a, b) => a + b, 0);

/** Removes files older than a week and returns how many bytes the finished ones that stay take up. */
export function sweep(dir: string, now: number): number {
  let used = 0;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    try {
      const s = lstatSync(p);
      if (!s.isFile() || writing.has(p)) continue;
      if (now - s.mtimeMs > KEEP_MS) rmSync(p);
      else used += s.size;
    } catch {}
  }
  return used;
}

const size = (bytes: number) => (bytes >= MB ? `${Math.floor(bytes / MB)} MB` : `${bytes} bytes`);

/**
 * Passes a body on piece by piece, counting as it goes: `declared` (Content-Length) only lets a file be
 * refused early. Stops at `max`, at an image whose first bytes are not that image, and at a body that is
 * empty or ends before what was declared.
 */
async function pump(body: ReadableStream<Uint8Array> | null, o: { max: number; declared: number | null; image: ImageType | null; signal?: AbortSignal }, write: (b: Uint8Array) => Promise<void>) {
  let got = 0;
  let head: Buffer | null = o.image ? Buffer.alloc(0) : null;
  const checkHead = async () => {
    if (!head) return;
    if (!isImage(o.image!, head)) fail(`This is not a ${o.image!.toUpperCase()} picture, whatever its name says.`);
    const b = head;
    head = null;
    await write(b);
  };
  const reader = body?.getReader();
  // A connection that closes fails the read by itself; the signal also covers the time limit.
  const stop = () => void reader?.cancel().catch(() => {});
  o.signal?.addEventListener("abort", stop);
  try {
    while (reader) {
      o.signal?.throwIfAborted();
      const { done, value } = await reader.read();
      o.signal?.throwIfAborted();
      if (done) break;
      got += value.length;
      if (got > o.max) fail(`This file is larger than ${size(o.max)}.`, 413);
      if (!head) await write(value);
      else if ((head = Buffer.concat([head, value])).length >= 16) await checkHead();
    }
  } finally {
    o.signal?.removeEventListener("abort", stop);
    stop();
  }
  if (!got) fail("This file is empty.");
  if (o.declared !== null && got !== o.declared) fail("This file did not arrive whole. Try again.");
  await checkHead();
}

export type Incoming = {
  /** The file's own name, as the browser gave it: never trusted. */
  name: string;
  /** Content-Length, or null when the body came without one. */
  declared: number | null;
  signal?: AbortSignal;
};

const limitsFor = (f: Incoming, limits: typeof LIMITS) => {
  const image = imageTypeOf(storedName(f.name, "x"));
  const max = image ? Math.min(limits.image, limits.file) : limits.file;
  if (f.declared !== null && f.declared > max) fail(`This file is larger than ${size(max)}.`, 413);
  return { image, max };
};

/** Streams one file to disk under a safe, unused name and returns its path. Whatever goes wrong, no part of it stays. */
export async function saveUpload(body: ReadableStream<Uint8Array> | null, f: Incoming, { dir = UPLOAD_DIR, limits = LIMITS, now = Date.now() } = {}): Promise<string> {
  const { image, max } = limitsFor(f, limits);
  if (writing.size >= limits.atOnce) fail("Too many files are being added at once. Try again in a moment.", 429);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const room = f.declared ?? max;
  const taken = sweep(dir, now) + setAside();
  if (taken + room > limits.folder) fail(`The uploads folder is full (${size(limits.folder)}). Files in it go away after a week; remove some yourself to make room now.`, 507);
  const disk = statfsSync(dir);
  if (disk.bavail * disk.bsize - setAside() - room < limits.spare) fail("The disk of this PC is almost full, so no file was added.", 507);
  const path = join(dir, storedName(f.name, randomBytes(6).toString("hex")));
  // No await between the checks above and this line: two uploads cannot both take the last room.
  writing.set(path, room);
  let made = false;
  try {
    const file = await open(path, "wx", 0o600);
    made = true;
    try {
      await pump(body, { max: Math.min(max, room), declared: f.declared, image, signal: f.signal }, async (b) => {
        for (let at = 0; at < b.length; ) at += (await file.write(b, at, b.length - at)).bytesWritten;
      });
    } finally {
      await file.close();
    }
    return path;
  } catch (e) {
    if (made) rmSync(path, { force: true });
    if (f.signal?.aborted) fail("This file did not arrive whole. Try again.");
    if ((e as NodeJS.ErrnoException).code === "ENOSPC") fail("The disk of this PC is full, so the file was not added.", 507);
    throw e;
  } finally {
    writing.delete(path);
  }
}

/** Demo mode: reads the body under the same limits, keeps nothing, and answers with a path that does not exist. */
export async function demoUpload(body: ReadableStream<Uint8Array> | null, f: Incoming): Promise<string> {
  const { image, max } = limitsFor(f, LIMITS);
  await pump(body, { max, declared: f.declared, image, signal: f.signal }, async () => {});
  return `/tmp/demo/${storedName(f.name, "0123456789ab")}`;
}

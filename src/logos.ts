import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { CONFIG_DIR, type Repo } from "./config";
import { moveInto, realSync, within } from "./platform";
import { SAFE_ID } from "./security";

// Project logos. A logo is one image file: the one the owner uploaded (kept in
// `<config dir>/logos/<repo>.<ext>`, from Settings or the New project wizard), else `repo.logo` (a path inside the repo, set in
// config.json), else the first common logo or icon file found in the repo. Only that one file is
// ever read, and only after its real path is checked to sit inside the repo or the logos dir.

export const LOGO_DIR = join(CONFIG_DIR, "logos");
/** Largest logo file served or stored. */
export const LOGO_MAX_BYTES = 512 * 1024;

const TYPES: Record<string, string> = { ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon" };
/** What an upload may be. `.ico` is only ever picked up from a repo. */
export const UPLOAD_TYPES = ["png", "svg", "webp", "jpg"] as const;
export type UploadType = (typeof UPLOAD_TYPES)[number];

/** Files tried in order, relative to the repo. A trailing `*` matches names in that folder by prefix. */
const CANDIDATES = [
  "public/images/logo-mark.svg",
  "public/logo-mark.svg",
  "logo-mark.svg",
  "public/images/logo.svg",
  "public/logo.svg",
  "logo.svg",
  "assets/logo.svg",
  "docs/logo.svg",
  "public/favicon.svg",
  "favicon.svg",
  "public/icon.svg",
  "app/icon.svg",
  "src/app/icon.svg",
  "public/apple-touch-icon.png",
  "public/icon-512.png",
  "public/android-chrome-512x512.png",
  "public/android-chrome-192x192.png",
  "public/icon.png",
  "app/icon.png",
  "src/app/icon.png",
  "resources/images/logo*",
  "public/images/logo*",
  "assets/icon.png",
  "icon.png",
  "logo.png",
  "public/favicon.png",
  "public/favicon.ico",
  "favicon.ico",
];

export type Logo = { path: string; type: string; version: string; source: "upload" | "config" | "repo" };

/** The real path of `path` if it is a regular file of an allowed type and size inside `root`, else null. */
export function fileInside(root: string, path: string): { path: string; size: number; mtimeMs: number } | null {
  try {
    const realRoot = realSync(root);
    const real = realSync(path);
    if (!within(realRoot, real) || real === realRoot) return null;
    if (!TYPES[extname(real).toLowerCase()]) return null;
    const st = statSync(real);
    if (!st.isFile() || st.size === 0 || st.size > LOGO_MAX_BYTES) return null;
    return { path: real, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function head(path: string, bytes: number) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(bytes);
    return buf.subarray(0, readSync(fd, buf, 0, bytes, 0));
  } finally {
    closeSync(fd);
  }
}

/** Width over height when the file says so (PNG header, SVG viewBox or size), else null. */
export function aspectOf(path: string): number | null {
  try {
    const ext = extname(path).toLowerCase();
    if (ext === ".png") {
      const b = head(path, 24);
      if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) return null;
      const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
      return w && h ? w / h : null;
    }
    if (ext === ".svg") {
      const tag = head(path, 2048).toString("utf8").match(/<svg\b[^>]*>/i)?.[0] ?? "";
      const vb = tag.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      if (vb) return Number(vb[1]) / Number(vb[2]) || null;
      const w = tag.match(/\bwidth\s*=\s*["']([\d.]+)/i), h = tag.match(/\bheight\s*=\s*["']([\d.]+)/i);
      return w && h ? Number(w[1]) / Number(h[1]) || null : null;
    }
    if (ext === ".ico") return 1;
  } catch {}
  return null;
}

const squarish = (a: number | null) => a != null && a > 0.8 && a < 1.25;

/** Every candidate file that exists in the repo, in order. */
function candidatesIn(repoPath: string): string[] {
  const out: string[] = [];
  for (const c of CANDIDATES) {
    if (!c.endsWith("*")) {
      out.push(join(repoPath, c));
      continue;
    }
    const dir = join(repoPath, c.slice(0, c.lastIndexOf("/")));
    const prefix = c.slice(c.lastIndexOf("/") + 1, -1);
    try {
      const names = readdirSync(dir).filter((n) => n.toLowerCase().startsWith(prefix) && TYPES[extname(n).toLowerCase()]).sort();
      // Marks and icons before wordmarks, vector before bitmap.
      const rank = (n: string) => (/mark|icon|square/i.test(n) ? 0 : 2) + (n.toLowerCase().endsWith(".svg") ? 0 : 1);
      out.push(...names.sort((a, b) => rank(a) - rank(b)).slice(0, 12).map((n) => join(dir, n)));
    } catch {}
  }
  return out;
}

/** The first square mark among the repo's common logo files, else the first of them. */
export function detectLogo(repoPath: string): string | null {
  let first: string | null = null;
  for (const c of candidatesIn(repoPath)) {
    const f = fileInside(repoPath, c);
    if (!f) continue;
    if (squarish(aspectOf(f.path))) return f.path;
    first ??= f.path;
  }
  return first;
}

const uploadPath = (name: string, ext: string) => join(LOGO_DIR, `${name}${ext}`);

function uploaded(name: string) {
  for (const ext of UPLOAD_TYPES) {
    const f = fileInside(LOGO_DIR, uploadPath(name, `.${ext}`));
    if (f) return f;
  }
  return null;
}

const cache = new Map<string, { at: number; logo: Logo | null }>();
const TTL_MS = 5 * 60_000;

/** The logo for a configured repo, or null. Looked up at most every five minutes per repo. */
export function logoFor(repo: Repo, now = Date.now()): Logo | null {
  if (!SAFE_ID.test(repo.name)) return null;
  const hit = cache.get(repo.name);
  if (hit && now - hit.at < TTL_MS) return hit.logo;
  let source: Logo["source"] = "upload";
  let f = uploaded(repo.name);
  if (!f && repo.logo) (f = fileInside(repo.path, join(repo.path, repo.logo))), (source = "config");
  if (!f) {
    const found = detectLogo(repo.path);
    (f = found ? fileInside(repo.path, found) : null), (source = "repo");
  }
  const logo = f ? { path: f.path, type: TYPES[extname(f.path).toLowerCase()], version: `${Math.round(f.mtimeMs).toString(36)}${f.size.toString(36)}`, source } : null;
  cache.set(repo.name, { at: now, logo });
  return logo;
}

export const forgetLogo = (name: string) => void cache.delete(name);

/** The file behind a logo, checked again right before it is served: the answer above can be minutes old. */
export const logoNow = (repo: Repo, logo: Logo) => fileInside(logo.source === "upload" ? LOGO_DIR : repo.path, logo.path);

/** What the page needs: a version string per repo that has a logo (it goes in the image URL), and which ones were uploaded. */
export function logoVersions(repos: Repo[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of repos) {
    const l = logoFor(r);
    if (l) out[r.name] = l.source === "upload" ? `u${l.version}` : l.version;
  }
  return out;
}

/** Why these bytes are not an image of the type they claim to be, or null when they are. */
export function checkUpload(type: UploadType, data: Uint8Array): string | null {
  if (data.length === 0) return "the file is empty";
  if (data.length > LOGO_MAX_BYTES) return `the file is larger than ${LOGO_MAX_BYTES / 1024} KB`;
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (type === "png") return b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a ? null : "that is not a PNG image";
  if (type === "jpg") return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? null : "that is not a JPEG image";
  if (type === "webp") return b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" ? null : "that is not a WebP image";
  const text = b.toString("utf8");
  if (text.includes("\0") || !/<svg[\s>]/i.test(text.slice(0, 4096))) return "that is not an SVG image";
  // The page only ever shows a logo in an <img>, where scripts cannot run, and the route adds a
  // sandboxing policy. Refusing active content on top keeps the stored file inert anywhere else.
  if (/<\s*(script|foreignObject|iframe|object|embed)\b|\son[a-z]+\s*=|javascript:|<!ENTITY/i.test(text)) return "that SVG contains scripts or embedded content";
  return null;
}

/** Stores an uploaded logo, replacing an earlier one of any type. */
export function saveUpload(name: string, type: UploadType, data: Uint8Array) {
  if (!SAFE_ID.test(name)) throw new Error("bad repo name");
  mkdirSync(LOGO_DIR, { recursive: true });
  const tmp = uploadPath(name, `.${type}.tmp`);
  writeFileSync(tmp, data, { mode: 0o600 });
  removeUpload(name);
  moveInto(tmp, uploadPath(name, `.${type}`));
  forgetLogo(name);
}

/** Removes the uploaded logo, so the repo's own file (or the two-letter tile) shows again. */
export function removeUpload(name: string) {
  if (!SAFE_ID.test(name)) return;
  for (const ext of UPLOAD_TYPES) {
    const p = uploadPath(name, `.${ext}`);
    if (existsSync(p)) rmSync(p);
  }
  forgetLogo(name);
}

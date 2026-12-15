/** What may be added to a message, shared with the page. The server checks every one of these again. */
import { deviceName } from "./names";


export const MB = 1024 * 1024;
/** One file. */
export const FILE_MAX_BYTES = 50 * MB;
/** One picture: the page makes a larger one smaller before it sends it. */
export const IMAGE_MAX_BYTES = 8 * MB;
/** How many files one pick, paste or drop may bring. */
export const FILES_AT_ONCE = 20;

export type ImageType = "png" | "jpeg" | "webp" | "gif";
const IMAGE_EXT = new Map<string, ImageType>([["png", "png"], ["jpg", "jpeg"], ["jpeg", "jpeg"], ["webp", "webp"], ["gif", "gif"]]);

/** The picture type a name's ending promises, or null when it is some other file. */
export const imageTypeOf = (name: string): ImageType | null => IMAGE_EXT.get(/\.([A-Za-z]+)$/.exec(name)?.[1].toLowerCase() ?? "") ?? null;

const STEM_MAX = 60;
const EXT_MAX = 12;

/**
 * The name a file is kept under: the readable part of its own name, then `tag` (random), then its
 * ending, like `report-2026.a1b2c3d4e5f6.pdf`. Whatever the original was, the result is only letters,
 * digits, `.`, `_` and `-`, starts with a letter or digit, has no `..` and is under 100 characters,
 * because the page types the path into a terminal.
 */
export function storedName(original: string, tag: string): string {
  // Accents come off their letters, and look-alike slashes and dots become plain ones, before anything is split.
  const plain = original.slice(0, 1000).normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[\\/]/).pop()!.trim();
  // An ending is what follows the last dot, with no space in it. `.env` has none: it is all name.
  const [, name, ending] = /^(.+)\.([^.\s]+)$/su.exec(plain) ?? [null, plain, ""];
  const ext = ending.replace(/[^A-Za-z0-9]+/g, "").slice(0, EXT_MAX);
  const stem = name
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+/, "")
    .slice(0, STEM_MAX)
    .replace(/[._-]+$/, "");
  const base = stem || (imageTypeOf(`x.${ext}`) ? "image" : "file");
  return `${deviceName(base) ? `file-${base}` : base}.${tag}${ext ? `.${ext}` : ""}`;
}

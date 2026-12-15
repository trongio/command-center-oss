import { IMAGE_MAX_BYTES, type ImageType, imageTypeOf } from "../../../src/upload-rules";

/** Picture types the server keeps as they are. */
export const IMAGE_MIME: Record<string, ImageType> = { "image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp", "image/gif": "gif" };
/** Pictures Claude cannot look at but a browser can draw, so they are turned into JPEG first. Any other file, an SVG or a TIFF included, goes as it is. */
const REDRAW = /^image\/(hei[cf]|avif|bmp|x-ms-bmp)$/;
/** Longest side of a picture that had to be made smaller: plenty for Claude to read a screen or a page. */
const LONGEST = 2560;

/** Whether a file is a picture `prepareFile()` can make smaller, so its size now says little. */
export const canShrink = (f: Blob) => !!IMAGE_MIME[f.type] || REDRAW.test(f.type);

export type Ready = { blob: Blob; type: ImageType };

/** How far to scale a picture so its longest side fits, never up. */
export const fitScale = (w: number, h: number, longest = LONGEST) => Math.min(1, longest / Math.max(w, h, 1));

/**
 * A picture ready to upload: as it is when its type is accepted and it is under 8 MB (a phone
 * camera's photo often is not), otherwise drawn again as a JPEG no longer than 2560 px on a side.
 * Throws with a sentence for the toast when the browser cannot read it.
 */
export async function prepareImage(file: Blob): Promise<Ready> {
  const type = IMAGE_MIME[file.type];
  if (type && file.size <= IMAGE_MAX_BYTES) return { blob: file, type };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This picture could not be read.");
  }
  for (const [longest, quality] of [[LONGEST, 0.86], [1920, 0.8], [1280, 0.72]] as const) {
    const k = fitScale(bitmap.width, bitmap.height, longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (blob && blob.size <= IMAGE_MAX_BYTES) return (bitmap.close(), { blob, type: "jpeg" });
  }
  bitmap.close();
  throw new Error("This picture is too large, even made smaller.");
}

/** A file's name with the ending its picture type has: `IMG_1.heic` redrawn as JPEG is `IMG_1.jpg`. */
export function imageName(name: string, type: ImageType): string {
  if (imageTypeOf(name) === type) return name;
  return `${name.replace(/\.[^.\s]{1,12}$/, "") || "image"}.${type === "jpeg" ? "jpg" : type}`;
}

/** What to upload for a file: a picture made ready as above, anything else untouched. */
export async function prepareFile(file: Blob): Promise<{ blob: Blob; name: string }> {
  const name = file instanceof File ? file.name : "";
  const redraw = REDRAW.test(file.type);
  if (!IMAGE_MIME[file.type] && !redraw) return { blob: file, name };
  try {
    const ready = await prepareImage(file);
    return { blob: ready.blob, name: imageName(name, ready.type) };
  } catch (e) {
    // This browser cannot draw a HEIC, say: the file itself is still worth having.
    if (redraw) return { blob: file, name };
    throw e;
  }
}

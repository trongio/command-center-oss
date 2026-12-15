import { FILES_AT_ONCE, FILE_MAX_BYTES, MB } from "../../../src/upload-rules";
import type { Picked } from "./clipboard";
import { canShrink, prepareFile } from "./image";

/** A file that was not added, and why, in a sentence. */
export type Problem = { name: string; why: string };

/** A file's name as shown to you: one line, with something to call a file that has none. */
export const showName = (name: string) => name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").trim() || "The file";

/** Whether the page can show the file as a small picture. */
export const canShow = (f: Blob) => /^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(f.type);

/** `3.4 MB`, `12 KB`. */
export const fileSize = (n: number) => (n >= MB ? `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const TOO_BIG = `This file is larger than ${FILE_MAX_BYTES / MB} MB.`;
const EMPTY = "This file is empty.";

/** A picture read from the clipboard as a file like any other. */
export const pictureFile = (image: Blob): Picked => ({ files: [new File([image], "", { type: image.type })], folders: [] });

/** Sorts out what can be refused before anything is sent: folders, empty or too large files, and files past `room`. */
export function accept(picked: Picked, room = FILES_AT_ONCE): { files: File[]; problems: Problem[] } {
  const files: File[] = [];
  const problems: Problem[] = picked.folders.map((name) => ({ name, why: "Folders cannot be added. Add the files in it, or a zip of it." }));
  for (const f of picked.files) {
    const why = !f.size ? EMPTY : f.size > FILE_MAX_BYTES && !canShrink(f) ? TOO_BIG : files.length >= room ? `At most ${FILES_AT_ONCE} files can be added at once.` : null;
    why ? problems.push({ name: f.name, why }) : files.push(f);
  }
  return { files, problems };
}

/** The route a file goes to: a session's own, or the one for a message that has no session yet. */
export const uploadUrl = (session: { acct: string; id: string } | null, name: string) => {
  // A name with half an emoji in it cannot be encoded.
  const whole = name.slice(0, 1000).replace(/\p{Cs}/gu, "_");
  return `/api/sessions/${session ? `${encodeURIComponent(session.acct)}/${encodeURIComponent(session.id)}/` : ""}file?name=${encodeURIComponent(whole)}`;
};

/**
 * Uploads one file as it is, not as text inside JSON, and answers with the path it is kept under.
 * Pictures are made ready first (lib/image.ts). `onProgress` gets 0 to 1. Throws with a sentence.
 */
export async function uploadFile(session: { acct: string; id: string } | null, file: Blob, { onProgress, signal }: { onProgress?: (part: number) => void; signal?: AbortSignal } = {}): Promise<string> {
  if (!file.size) throw new Error(EMPTY);
  const { blob, name } = await prepareFile(file);
  if (blob.size > FILE_MAX_BYTES) throw new Error(TOO_BIG);
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    // fetch() cannot say how much of a body has gone out.
    const x = new XMLHttpRequest();
    const stop = () => x.abort();
    const end = (fn: () => void) => () => (signal?.removeEventListener("abort", stop), fn());
    x.open("POST", uploadUrl(session, name));
    x.setRequestHeader("content-type", "application/octet-stream");
    x.responseType = "json";
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = end(() => {
      const body = x.response as { path?: string; error?: string } | null;
      x.status === 200 && body?.path ? resolve(body.path) : reject(new Error(body?.error ?? `The server answered HTTP ${x.status}.`));
    });
    // A folder dropped in a browser that does not say so, and a file deleted since, end up here too.
    x.onerror = end(() => reject(new Error("It could not be sent. Check that it is a file and that the connection is up.")));
    x.onabort = end(() => reject(new DOMException("Cancelled", "AbortError")));
    signal?.addEventListener("abort", stop);
    x.send(blob);
  });
}

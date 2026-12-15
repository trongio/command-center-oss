import { inAndroidApp, nativeClipboardImage } from "./native";

/** Copies text. The Clipboard API needs a secure context, so plain http on the LAN falls back to a hidden field. */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const active = document.activeElement as HTMLElement | null;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    active?.focus?.({ preventScroll: true });
    return ok;
  } catch {
    return false;
  }
}

/** The clipboard's text, or null when the browser will not hand it over. */
export async function readClipboard(): Promise<string | null> {
  try {
    return (await navigator.clipboard?.readText()) ?? null;
  } catch {
    return null;
  }
}

/** What a pick, a paste or a drop brought: the files, and the names of folders, which cannot be added. */
export type Picked = { files: File[]; folders: string[] };

/**
 * The files in a paste or a drop. Some browsers and screenshot tools fill only `items`, and only `items`
 * tells a folder from a file, so that list is read first. Call it inside the event: the list is empty after.
 */
export function filesIn(dt: DataTransfer | null | undefined): Picked {
  const out: Picked = { files: [], folders: [] };
  if (!dt) return out;
  for (const item of [...(dt.items ?? [])]) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry?.isDirectory) {
      out.folders.push(entry.name);
      continue;
    }
    const f = item.getAsFile();
    if (f) out.files.push(f);
  }
  if (!out.files.length && !out.folders.length) out.files = [...(dt.files ?? [])];
  return out;
}

/** Whether `clipboardImage()` can work here: the Android app hands the picture over itself; a browser needs a secure page. */
export const canReadClipboardImage = () => inAndroidApp() || (typeof navigator !== "undefined" && !!navigator.clipboard?.read && window.isSecureContext);

/**
 * What a Paste menu item pastes: the picture on the clipboard when there is one, else its text, in one
 * read (Firefox asks once per read). Null when the browser will not hand either over.
 */
export async function clipboardContents(): Promise<{ image: Blob } | { text: string } | null> {
  const own = await nativeClipboardImage();
  if (own) return { image: own };
  if (!inAndroidApp() && canReadClipboardImage())
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) return { image: await item.getType(type) };
      }
      const item = items.find((i) => i.types.includes("text/plain"));
      return { text: item ? await (await item.getType("text/plain")).text() : "" };
    } catch {}
  const text = await readClipboard();
  return text == null ? null : { text };
}

/** The picture on the clipboard, read on request (a menu item, not a key press), or null. */
export async function clipboardImage(): Promise<Blob | null> {
  const own = await nativeClipboardImage();
  if (own || inAndroidApp()) return own;
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (type) return await item.getType(type);
    }
  } catch {}
  return null;
}

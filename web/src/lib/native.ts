/**
 * The Android app's bridge (`window.CCNative`, android/.../Bridge.kt). It is missing in a browser,
 * so every call here is optional and guarded. Numbers cross as strings: a JavaScript interface
 * has no 64-bit integers.
 */
type Native = {
  /** Until when alerts are muted, in ms since 1970; "0" is not muted, "-1" is until turned back on. */
  getMute?: () => string;
  setMute?: (until: string) => void;
  /** The app's version name, like "1.0.0". */
  appVersion?: () => string;
  /** Asks the server for a newer app and offers it. Says so too when there is none. */
  checkUpdate?: () => void;
  /** The picture on the phone's clipboard as a data: URL, or "" when there is none. */
  clipboardImage?: () => string;
};

declare global {
  interface Window {
    CCNative?: Native;
  }
}

const native = () => (typeof window === "undefined" ? undefined : window.CCNative);

export const inAndroidApp = () => !!native();

export function nativeMute(): number | null {
  try {
    const v = native()?.getMute?.();
    const n = v == null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export function setNativeMute(until: number) {
  try {
    native()?.setMute?.(String(until));
  } catch {}
}

export function appVersion(): string | null {
  try {
    return native()?.appVersion?.() || null;
  } catch {
    return null;
  }
}

export function checkAppUpdate() {
  try {
    native()?.checkUpdate?.();
  } catch {}
}

/** The clipboard's picture from the Android app, or null. */
export async function nativeClipboardImage(): Promise<Blob | null> {
  try {
    const url = native()?.clipboardImage?.();
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(url ?? "");
    if (!m) return null;
    // Decoded here: the page's security policy lets fetch() reach the console only.
    const bin = atob(m[2]);
    return new Blob([Uint8Array.from(bin, (ch) => ch.charCodeAt(0))], { type: m[1] });
  } catch {
    return null;
  }
}

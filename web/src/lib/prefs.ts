import { useEffect, useState } from "react";

/** Per-browser conveniences in localStorage. Every access is guarded: storage can be missing or blocked. */
export function readPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/** A preference kept in localStorage. Every component using the same key sees the same value. */
export function usePref<T>(key: string, fallback: T) {
  const [v, setV] = useState<T>(() => readPref(key, fallback));
  useEffect(() => {
    const raw = JSON.stringify(v);
    try {
      if (localStorage.getItem(key) === raw) return;
      localStorage.setItem(key, raw);
      // Tell other components with the same key; only when storage works, so they read this value back.
      window.dispatchEvent(new CustomEvent("cc-pref", { detail: key }));
    } catch {}
  }, [key, v]);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === key && setV(readPref(key, fallback));
    window.addEventListener("cc-pref", on);
    return () => window.removeEventListener("cc-pref", on);
    // fallback is a literal at each call site; re-subscribing on identity would be noise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [v, setV] as const;
}

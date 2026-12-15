import { useSyncExternalStore } from "react";

/**
 * Page theme. `system` follows the device; `light` and `dark` pin it in localStorage (`cc.theme`).
 * index.html applies the saved choice before first paint, so there is no flash.
 */
export type Theme = "system" | "dark" | "light";

declare global {
  interface Window {
    /** Set by the desktop app's preload script; lets the window chrome follow the page theme. */
    ccDesktop?: { setTheme?: (t: Theme) => void };
  }
}

const listeners = new Set<() => void>();
const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;

function read(): Theme {
  try {
    const t = localStorage.getItem("cc.theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

let current: Theme = read();
const resolve = (t: Theme): "light" | "dark" => (t === "system" ? (media?.matches ? "light" : "dark") : t);

function apply(t: Theme) {
  const root = document.documentElement;
  if (t === "system") delete root.dataset.theme;
  else root.dataset.theme = t;
  const bg = getComputedStyle(root).getPropertyValue("--c-bg").trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => bg && m.setAttribute("content", bg));
  try {
    window.ccDesktop?.setTheme?.(t);
  } catch {}
}

export function setTheme(t: Theme) {
  current = t;
  try {
    if (t === "system") localStorage.removeItem("cc.theme");
    else localStorage.setItem("cc.theme", t);
  } catch {}
  apply(t);
  listeners.forEach((l) => l());
}

media?.addEventListener("change", () => listeners.forEach((l) => l()));
// Another window (wall view, a popped-out terminal) changed the theme.
window.addEventListener("storage", (e) => {
  if (e.key !== "cc.theme") return;
  current = read();
  apply(current);
  listeners.forEach((l) => l());
});
if (typeof document !== "undefined") apply(current);

const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

/** [chosen theme, setter, what is showing now]. Shared by every component. */
export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current);
  const shown = useSyncExternalStore(subscribe, () => resolve(current));
  return [theme, setTheme, shown] as const;
}

/** Quick toggle order: flips between light and dark from whatever is showing. */
export const flipTheme = (shown: "light" | "dark") => setTheme(shown === "light" ? "dark" : "light");

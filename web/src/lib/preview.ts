import { useSyncExternalStore } from "react";
import type { Preview } from "../../../src/types";

// ---------- store ----------
// Previews change every few seconds per working session. They live outside React state so a
// new one re-renders only the cards that show that session.
const previews = new Map<string, Preview>();
const listeners = new Map<string, Set<() => void>>();

const notify = (key: string) => listeners.get(key)?.forEach((l) => l());

export function setPreview(key: string, p: Preview) {
  previews.set(key, p);
  notify(key);
}

export function setAllPreviews(all: Record<string, Preview>) {
  const keys = new Set([...previews.keys(), ...Object.keys(all)]);
  previews.clear();
  for (const [k, p] of Object.entries(all)) previews.set(k, p);
  keys.forEach(notify);
}

export function usePreview(key: string | null): Preview | undefined {
  return useSyncExternalStore(
    (l) => {
      if (!key) return () => {};
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set);
      set.add(l);
      return () => set.delete(l);
    },
    () => (key ? previews.get(key) : undefined),
  );
}

// ---------- reading a screen ----------
export { type Choice, type Prompt, type Row, askedInText, dialogOf, findPrompt, headline, mayAsk, meaningful, oneKey, plainRow, promptOf, readScreen, screenKey, tellChoice, typedChoice, unbox, unwrapRows, wordsChoice } from "../../../src/prompt";

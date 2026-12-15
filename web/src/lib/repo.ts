import type { Repo } from "../../../src/types";

/**
 * Repo identity colours. Twelve hues at one lightness and chroma (OKLCH 0.74), so none shouts
 * over another, with a gap where the amber "needs you" signal sits. They are mixed toward the
 * text colour for ink and toward transparent for fills (see RepoBadge), which is what keeps
 * them readable on both the dark and the light ground.
 */
export const REPO_PALETTE: { name: string; hex: string }[] = [
  { name: "Blue", hex: "#6badff" },
  { name: "Indigo", hex: "#9a9fff" },
  { name: "Violet", hex: "#c190f6" },
  { name: "Magenta", hex: "#e282da" },
  { name: "Rose", hex: "#f77f9e" },
  { name: "Coral", hex: "#f68675" },
  { name: "Orange", hex: "#e99355" },
  { name: "Lime", hex: "#a0b747" },
  { name: "Green", hex: "#62c37a" },
  { name: "Teal", hex: "#4bc1ad" },
  { name: "Cyan", hex: "#45bcd6" },
  { name: "Slate", hex: "#9eacbe" },
];

/** FNV-1a: small, stable across browsers and sessions. */
export function hashName(name: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The colour a name gets with nothing else to go on. Slate is left for people to pick. */
export const hashColor = (name: string) => REPO_PALETTE[hashName(name) % (REPO_PALETTE.length - 1)].hex;

/**
 * Colour for every configured repo. A repo's own `color` wins. The rest start at their name's
 * hash and step to the next free hue when a repo earlier in the list already has it, so two
 * repos share a colour only once all eleven are taken. Adding a repo never recolours the others.
 */
export function assignColors(repos: Pick<Repo, "name" | "color">[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const r of repos)
    if (r.color) {
      out.set(r.name, r.color);
      taken.add(r.color.toLowerCase());
    }
  const auto = REPO_PALETTE.slice(0, -1);
  for (const r of repos) {
    if (out.has(r.name)) continue;
    const start = hashName(r.name) % auto.length;
    let pick = auto[start].hex;
    for (let i = 0; i < auto.length; i++) {
      const c = auto[(start + i) % auto.length].hex;
      if (!taken.has(c)) {
        pick = c;
        break;
      }
    }
    out.set(r.name, pick);
    taken.add(pick);
  }
  return out;
}

/** Two letters for a repo: "billing-service" is BS, "storefront" is St. */
export function monogram(name: string) {
  const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  const w = parts[0] ?? "?";
  return w[0].toUpperCase() + (w[1] ?? "").toLowerCase();
}

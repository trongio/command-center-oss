// A project's colour in its terminals: a faint wash on the ground, the cursor and the selection.
// Text keeps its contrast because the ground only moves a few percent toward the colour.
import type { Tint } from "../../../src/config";

export type { Tint };

type Rgb = [number, number, number];

const parse = (hex: string): Rgb => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
};
const hex = (c: Rgb) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;

/** `a` moved `t` (0 to 1) of the way to `b`, in sRGB. */
export const mix = (a: string, b: string, t: number) => {
  const x = parse(a), y = parse(b);
  return hex(x.map((v, i) => v + (y[i] - v) * t) as Rgb);
};

const lum = (c: string) => {
  const [r, g, b] = parse(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio between two colours. */
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** How far the ground moves toward the repo colour, per strength and ground. */
const WASH = { dark: { subtle: 0.045, strong: 0.1 }, light: { subtle: 0.04, strong: 0.09 } } as const;

export type Identity = { ground: string; bar: string; cursor: string; selection: string; selectionInactive: string; edge: string };

/**
 * The terminal colours for a project, or null when its tint is off or it has no colour. `ground`
 * and `bar` are the base terminal grounds of the theme in use.
 */
export function identityFor(color: string | undefined, tint: Tint | undefined, light: boolean, base: { ground: string; bar: string; fg: string }): Identity | null {
  const strength = tint ?? "subtle";
  if (!color || strength === "off" || !/^#[0-9a-f]{6}$/i.test(color)) return null;
  const t = WASH[light ? "light" : "dark"][strength];
  const ground = mix(base.ground, color, t);
  // The cursor and the edge carry the colour at full strength; on a light ground they are darkened to stay visible.
  const ink = light ? mix(color, base.fg, 0.38) : color;
  return {
    ground,
    bar: mix(base.bar, color, t * 1.4),
    cursor: ink,
    selection: mix(ground, color, light ? 0.3 : 0.34),
    selectionInactive: mix(ground, color, light ? 0.16 : 0.18),
    edge: ink,
  };
}

/**
 * A `rgb(r g b)` text colour made readable on a ground: moved toward `ink` until it reaches 4.5:1.
 * Colours given as CSS variables are theme tokens already and pass through.
 */
export function readable(color: string, ground: string, ink: string): string {
  const m = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(color);
  if (!m) return color;
  let c = hex([Number(m[1]), Number(m[2]), Number(m[3])]);
  for (let i = 0; i < 8 && contrast(c, ground) < 4.5; i++) c = mix(c, ink, 0.22);
  return c;
}

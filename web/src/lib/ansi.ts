/**
 * Turns one preview row into styled spans. The server (src/screen.ts) already reduced the
 * terminal output to text plus SGR sequences; this reads those and drops anything else that
 * looks like an escape, so a row can only ever become text nodes with a colour.
 */
export type Span = { text: string; fg?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean };

type Style = Omit<Span, "text"> & { inverse?: boolean };

/** CSS colour for a 256-colour index: 0-15 follow the terminal palette variables. */
export function color256(n: number): string {
  if (n < 16) return `var(--ansi-${n})`;
  if (n < 232) {
    const i = n - 16;
    const level = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return `rgb(${level(Math.floor(i / 36))} ${level(Math.floor(i / 6) % 6)} ${level(i % 6)})`;
  }
  const g = 8 + (n - 232) * 10;
  return `rgb(${g} ${g} ${g})`;
}

const byte = (v: number | undefined): v is number => v !== undefined && Number.isInteger(v) && v >= 0 && v <= 255;

function apply(st: Style, params: number[]): Style {
  let n: Style = { ...st };
  if (!params.length) return {};
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    if (p === 0) n = {};
    else if (p === 1) n.bold = true;
    else if (p === 2) n.dim = true;
    else if (p === 3) n.italic = true;
    else if (p === 4) n.underline = true;
    else if (p === 7) n.inverse = true;
    else if (p === 22) n.bold = n.dim = undefined;
    else if (p === 23) n.italic = undefined;
    else if (p === 24) n.underline = undefined;
    else if (p === 27) n.inverse = undefined;
    else if (p >= 30 && p <= 37) n.fg = color256(p - 30);
    else if (p >= 90 && p <= 97) n.fg = color256(p - 90 + 8);
    else if (p === 39) n.fg = undefined;
    else if (p >= 40 && p <= 47) n.bg = color256(p - 40);
    else if (p >= 100 && p <= 107) n.bg = color256(p - 100 + 8);
    else if (p === 49) n.bg = undefined;
    else if (p === 38 || p === 48) {
      let value: string | undefined;
      if (params[i + 1] === 5 && byte(params[i + 2])) {
        value = color256(params[i + 2]);
        i += 2;
      } else if (params[i + 1] === 2 && byte(params[i + 2]) && byte(params[i + 3]) && byte(params[i + 4])) {
        value = `rgb(${params[i + 2]} ${params[i + 3]} ${params[i + 4]})`;
        i += 4;
      } else break;
      if (p === 38) n.fg = value;
      else n.bg = value;
    }
  }
  return n;
}

// Any CSI sequence, any other two-byte escape, or a lone control byte.
const TOKEN = /\x1b\[([\x30-\x3f]*)([\x20-\x2f]*)([\x40-\x7e])|\x1b[^[]?|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

export function parseAnsi(line: string): Span[] {
  const spans: Span[] = [];
  let st: Style = {};
  let last = 0;
  const push = (text: string) => {
    if (!text) return;
    const { inverse, ...rest } = st;
    const s: Span = { text, ...rest };
    if (inverse) {
      s.fg = st.bg ?? "var(--term-bg)";
      s.bg = st.fg ?? "var(--term-fg)";
    }
    for (const k of Object.keys(s) as (keyof Span)[]) if (s[k] === undefined) delete s[k];
    const prev = spans[spans.length - 1];
    if (prev && sameStyle(prev, s)) prev.text += text;
    else spans.push(s);
  };
  for (const m of line.matchAll(TOKEN)) {
    push(line.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[3] === "m" && !m[2] && /^[0-9;:]*$/.test(m[1])) st = apply(st, m[1] === "" ? [] : m[1].split(/[;:]/).map((x) => (x === "" ? 0 : Number(x))));
  }
  push(line.slice(last));
  return spans;
}

const sameStyle = (a: Span, b: Span) => a.fg === b.fg && a.bg === b.bg && a.bold === b.bold && a.dim === b.dim && a.italic === b.italic && a.underline === b.underline;

/** The row without any styling. */
export const plain = (line: string) => line.replace(TOKEN, "");

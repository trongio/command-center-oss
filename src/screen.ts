// A small terminal screen model for session previews. It replays a chunk of terminal output
// (what `claude logs <id>` prints) and returns the last rows as text that carries colour only.
//
// Everything that is not printable text or an SGR colour sequence is consumed here: cursor
// movement and erases are applied to the model, and OSC, DCS, mode switches and stray control
// bytes are dropped. The page therefore never receives a sequence it would have to trust.

import { charWidth, isUnseen } from "./width";

type Style = { fg: string; bg: string; bold: boolean; dim: boolean; italic: boolean; underline: boolean; inverse: boolean };
type Cell = { ch: string; sgr: string };

const PLAIN: Style = { fg: "", bg: "", bold: false, dim: false, italic: false, underline: false, inverse: false };
const MAX_COLS = 400;
const MAX_ROWS = 400;

/** The SGR parameter string that reproduces a style from a reset, "" for plain text. */
function sgrOf(s: Style) {
  const p: string[] = [];
  if (s.bold) p.push("1");
  if (s.dim) p.push("2");
  if (s.italic) p.push("3");
  if (s.underline) p.push("4");
  if (s.inverse) p.push("7");
  if (s.fg) p.push(s.fg);
  if (s.bg) p.push(s.bg);
  return p.join(";");
}

/** Applies one SGR sequence's parameters to a style. Unknown parameters are ignored. */
function applySgr(s: Style, params: number[]): Style {
  const n = { ...s };
  if (!params.length) return { ...PLAIN };
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    if (p === 0) Object.assign(n, PLAIN);
    else if (p === 1) n.bold = true;
    else if (p === 2) n.dim = true;
    else if (p === 3) n.italic = true;
    else if (p === 4) n.underline = true;
    else if (p === 7) n.inverse = true;
    else if (p === 22) n.bold = n.dim = false;
    else if (p === 23) n.italic = false;
    else if (p === 24) n.underline = false;
    else if (p === 27) n.inverse = false;
    else if ((p >= 30 && p <= 37) || (p >= 90 && p <= 97)) n.fg = String(p);
    else if (p === 39) n.fg = "";
    else if ((p >= 40 && p <= 47) || (p >= 100 && p <= 107)) n.bg = String(p);
    else if (p === 49) n.bg = "";
    else if (p === 38 || p === 48) {
      const byte = (v: number | undefined) => Number.isInteger(v) && v! >= 0 && v! <= 255;
      let value = "";
      if (params[i + 1] === 5 && byte(params[i + 2])) {
        value = `${p};5;${params[i + 2]}`;
        i += 2;
      } else if (params[i + 1] === 2 && byte(params[i + 2]) && byte(params[i + 3]) && byte(params[i + 4])) {
        value = `${p};2;${params[i + 2]};${params[i + 3]};${params[i + 4]}`;
        i += 4;
      } else break; // malformed extended colour: stop reading this sequence
      if (p === 38) n.fg = value;
      else n.bg = value;
    }
  }
  return n;
}

function serialise(row: Cell[]) {
  let end = row.length;
  while (end > 0 && row[end - 1].ch === " " && !row[end - 1].sgr) end--;
  let out = "";
  let cur = "";
  for (let i = 0; i < end; i++) {
    const c = row[i];
    if (c.sgr !== cur) {
      out += c.sgr ? `\x1b[0;${c.sgr}m` : "\x1b[0m";
      cur = c.sgr;
    }
    out += c.ch;
  }
  if (cur) out += "\x1b[0m";
  return out;
}

const plainOf = (row: Cell[]) => row.map((c) => c.ch).join("").trimEnd();

/**
 * Replays `raw` and returns up to `maxRows` of the last non-empty rows. Each row is printable
 * text plus SGR sequences of the form `ESC [ 0 ; ... m`, and nothing else.
 */
export function renderScreen(raw: string, maxRows = 24, maxBytes = 16_000): string[] {
  let rows: Cell[][] = [[]];
  let r = 0;
  let c = 0;
  let style = PLAIN;
  let sgr = "";

  const row = () => {
    while (rows.length <= r) rows.push([]);
    if (rows.length > MAX_ROWS) {
      const drop = rows.length - MAX_ROWS;
      rows = rows.slice(drop);
      r -= drop;
    }
    return rows[r];
  };
  const put = (ch: string) => {
    const line = row();
    let at = Math.min(c, line.length) - 1;
    while (at > 0 && line[at].ch === "") at--;
    const before = line[at]?.ch ?? "";
    const emoji = /\p{Extended_Pictographic}/u.test(before);
    // The rest of a character put together from several: a skin tone, the next one of a family, half a flag.
    if ((emoji && (before.endsWith("\u200d") || /^\p{Emoji_Modifier}$/u.test(ch))) || (/^\p{Regional_Indicator}$/u.test(before) && /^\p{Regional_Indicator}$/u.test(ch))) {
      line[at] = { ...line[at], ch: before + ch };
      return;
    }
    const width = charWidth(ch);
    if (width === 0) {
      // Drawn onto the character before it, and takes no column. One that cannot be seen becomes a visible mark:
      // it could make a command read as another one. So does the end of a pile of accents. A joiner inside an
      // emoji is left alone.
      if (before.length > 1 && before.endsWith("\ufffd")) return;
      const add = (isUnseen(ch) && !(emoji && ch === "\u200d")) || before.length > (emoji ? 24 : 5) ? "\ufffd" : ch;
      if (at < 0) line[0] = { ch: add, sgr };
      else line[at] = { ...line[at], ch: before + add };
      // Drawn as a picture from here on, which is wider.
      if (emoji && ch === "\ufe0f" && charWidth(before) === 1 && c === at + 1 && c < MAX_COLS) line[c++] = { ch: "", sgr };
      return;
    }
    if (c + width > MAX_COLS) return;
    while (line.length < c) line.push({ ch: " ", sgr: "" });
    // Half of a wide character that is drawn over leaves a blank.
    if (line[c]?.ch === "" && c > 0) line[c - 1] = { ch: " ", sgr: "" };
    if (line[c + width]?.ch === "") line[c + width] = { ch: " ", sgr: "" };
    line[c] = { ch, sgr };
    if (width === 2) line[c + 1] = { ch: "", sgr };
    c += width;
  };

  const s = raw;
  let i = 0;
  while (i < s.length) {
    const code = s.charCodeAt(i);
    if (code === 0x1b) {
      const next = s[i + 1];
      if (next === "[") {
        let j = i + 2;
        while (j < s.length && s.charCodeAt(j) >= 0x30 && s.charCodeAt(j) <= 0x3f) j++;
        const paramText = s.slice(i + 2, j);
        while (j < s.length && s.charCodeAt(j) >= 0x20 && s.charCodeAt(j) <= 0x2f) j++;
        const final = s[j];
        i = j + 1;
        if (final === undefined) break;
        // Private sequences (CSI ? ..., CSI > ...) only switch modes; nothing to draw.
        if (/^[?<=>]/.test(paramText)) continue;
        const params = paramText === "" ? [] : paramText.split(/[;:]/).map((x) => (x === "" ? 0 : Number(x)));
        const n = Math.max(1, Math.min(params[0] || 1, MAX_ROWS));
        if (final === "m") {
          style = applySgr(style, params);
          sgr = sgrOf(style);
        } else if (final === "A") r = Math.max(0, r - n);
        else if (final === "B") r = Math.min(r + n, MAX_ROWS * 2);
        else if (final === "C") c = Math.min(c + n, MAX_COLS);
        else if (final === "D") c = Math.max(0, c - n);
        else if (final === "E") (r = Math.min(r + n, MAX_ROWS * 2)), (c = 0);
        else if (final === "F") (r = Math.max(0, r - n)), (c = 0);
        else if (final === "G") c = Math.min(n - 1, MAX_COLS);
        else if (final === "H" || final === "f") {
          // `claude logs` prints one screen, positioned from its top-left corner.
          r = Math.min(n - 1, MAX_ROWS - 1);
          c = Math.max(0, Math.min((params[1] || 1) - 1, MAX_COLS));
        } else if (final === "J") {
          const mode = params[0] || 0;
          if (mode === 2 || mode === 3) {
            rows = [[]];
            r = 0;
            c = 0;
          } else if (mode === 0) {
            row().length = Math.min(row().length, c);
            rows.length = Math.min(rows.length, r + 1);
          }
        } else if (final === "K") {
          const mode = params[0] || 0;
          const line = row();
          if (mode === 0) line.length = Math.min(line.length, c);
          else if (mode === 2) line.length = 0;
          else if (mode === 1) for (let k = 0; k <= c && k < line.length; k++) line[k] = { ch: " ", sgr: "" };
        }
        continue;
      }
      if (next === "]" || next === "P" || next === "_" || next === "^" || next === "X") {
        // OSC, DCS, APC, PM, SOS: skip to BEL or ST. An unterminated one swallows at most 4 KB.
        let j = i + 2;
        const limit = Math.min(s.length, j + 4096);
        while (j < limit && s[j] !== "\x07" && !(s[j] === "\x1b" && s[j + 1] === "\\")) j++;
        i = j < limit ? (s[j] === "\x07" ? j + 1 : j + 2) : limit;
        continue;
      }
      // Charset selection takes one more byte; any other escape is two bytes.
      i += next === "(" || next === ")" || next === "*" || next === "+" || next === "#" ? 3 : 2;
      continue;
    }
    if (code === 0x0a) {
      r++;
      c = 0;
      row();
    } else if (code === 0x0d) c = 0;
    else if (code === 0x08) c = Math.max(0, c - 1);
    else if (code === 0x09) {
      const stop = Math.min(MAX_COLS, (Math.floor(c / 8) + 1) * 8);
      while (c < stop) put(" ");
    } else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      // other C0 and C1 controls: dropped
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      put(s.slice(i, i + 2));
      i += 2;
      continue;
    } else put(s[i]);
    i++;
  }

  while (rows.length && plainOf(rows[rows.length - 1]) === "") rows.pop();
  const tail = rows.slice(-maxRows);
  let lines = tail.map((line) => {
    const out = serialise(line);
    return out.length > 2000 ? plainOf(line).slice(0, MAX_COLS) : out;
  });
  if (lines.reduce((sum, l) => sum + l.length, 0) > maxBytes) lines = tail.map((line) => plainOf(line));
  return lines;
}

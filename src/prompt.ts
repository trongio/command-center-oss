// Reads a session's screen (rows from src/screen.ts): which rows say something, and whether
// Claude Code is showing a question with numbered choices. Pure and shared: the page uses it to
// draw previews, the server uses it to check a quick reply still matches the screen.

import { certain, columns } from "./width";

const SGR = /\x1b\[[0-9;:]*m/g;
/** The row without colour sequences. */
export const plainRow = (line: string) => line.replace(SGR, "");

const BORDER_ONLY = /^[\s─━═╭╮╰╯┌┐└┘│┃║├┤┬┴┼╌╍┄┅-]*$/;
/** Key hints Claude Code draws around its dialogs and input box; they say nothing about the session. */
const HINT = /^\s*(\? for shortcuts|Enter to (select|confirm)|↑\/↓ to navigate|Esc to cancel|esc to interrupt$|ctrl\+[a-z] to |⏵⏵ |⏸ |Tab to )/i;
/** The Claude Code logo, drawn with block elements at the start of a row. Not any row that has some: a command with "# ▀▀" in it must stay visible. */
const LOGO = /^\s*[▀-▟]{2,}/;
const OPTION = /^(\s*)(?:([❯>›▶])\s*)?(\d{1,2})[.)]\s+(\S.*)$/;

/** A horizontal rule, plain or with a title set into it ("──── name ─"). */
function isRule(text: string) {
  const dashes = (text.match(/[─━]/g) ?? []).length;
  return dashes >= 20 && dashes >= text.replace(/\s/g, "").length * 0.6;
}

/** Removes the box sides a TUI draws around a row: "│ text │" becomes "text", colours kept. */
export function unbox(line: string): string {
  // A side can sit inside its own colour sequence, so allow SGR around it.
  const sgr = "(?:\\x1b\\[[0-9;:]*m)*";
  return line.replace(new RegExp(`^(\\s*)${sgr}[│┃║]${sgr} ?`), "$1").replace(new RegExp(` ?${sgr}[│┃║]${sgr}\\s*$`), "");
}

export type Row = { raw: string; text: string };

/**
 * Rows worth showing. Dropped: blank rows, borders and rules, key hints, the logo, and Claude
 * Code's input box with everything under it (status line, mode line). Box sides are removed.
 */
export function meaningful(lines: string[]): Row[] {
  return readScreen(lines).rows;
}

/** The meaningful rows, and whether Claude Code's input box is on screen (it is not while a dialog asks something). */
export function readScreen(lines: string[]): { rows: Row[]; inputBox: boolean; cut: number } {
  const rows = lines.map((l) => {
    const raw = unbox(l);
    return { raw, text: plainRow(raw).replace(/\s+$/, "") };
  });
  // The input box is the last pair of rules with a prompt row (not a numbered choice) between them.
  let cut = rows.length;
  const rules = rows.map((r, i) => (isRule(r.text) ? i : -1)).filter((i) => i >= 0);
  if (rules.length >= 2) {
    const top = rules[rules.length - 2];
    const first = rows[top + 1]?.text ?? "";
    // A list of choices with the cursor on it, in or under what looks like the box, means a dialog is open and the
    // "box" is text inside it: a command can print one.
    const asks = rows.slice(top + 1).some((r) => OPTION.exec(r.text)?.[2]);
    // "!" in place of the mark: shell mode.
    // Claude Code draws its box over the whole width from the first column, the mark too. Dialogs indent theirs.
    const plain = lines.map((l) => plainRow(l).replace(/\s+$/, ""));
    const full = /^[─━╭┌]/.test(plain[top]) && columns(plain[top]) >= Math.max(...plain.map(columns));
    if (full && /^(?:[│┃║] ?)?[❯>!]/.test(plain[top + 1] ?? "") && !OPTION.test(first) && !asks) cut = top;
  }
  return {
    rows: rows.slice(0, cut).filter((r) => r.text.trim() && !BORDER_ONLY.test(r.text) && !isRule(r.text) && !HINT.test(r.text) && !LOGO.test(r.text)),
    inputBox: cut < rows.length,
    /** Where the input box starts (the row count when there is none). */
    cut,
  };
}

/** A row that starts something new (an answer, a tool call, its result, a list item, a prompt), so it never continues the row above. */
const STARTS = /^\s*([⏺●⎿✻✢✳∗*•·❯>$#+\-]|\d{1,2}[.)]|[☐☑☒]|\[[ x]\])(\s|$)/;

/**
 * Puts back together the paragraphs a terminal broke to fit its width, so quoted text can wrap to
 * the width of the page instead. A row continues the one above when its first word would not have
 * fitted on the end of that row (`width` is how many columns the screen had), it starts nothing
 * new, and the row above is not a tool call. Colours are kept.
 */
export function unwrapRows(rows: Row[], width: number): Row[] {
  const out: Row[] = [];
  // How long the row above was on the screen (a joined paragraph is longer than any row was).
  let above = 0;
  for (const r of rows) {
    const prev = out[out.length - 1];
    const word = /^\s*(\S+)/.exec(r.text)?.[1] ?? "";
    const joins = !!prev && !!word && !STARTS.test(r.text) && !/^\s*⎿/.test(prev.text) && above + 1 + word.length > width;
    if (joins) out[out.length - 1] = { raw: `${prev.raw.replace(/\s+$/, "")} ${r.raw.replace(/^((?:\x1b\[[0-9;:]*m)*)\s+/, "$1")}`, text: `${prev.text} ${r.text.trim()}` };
    else out.push(r);
    above = r.text.length;
  }
  return out;
}

/** `description`: the rows Claude Code prints indented under a choice, joined into one line. */
export type Choice = { key: string; label: string; selected: boolean; description?: string };
export type Prompt = { question: string; options: Choice[]; start: number; end: number };

/**
 * Finds the question a waiting session is showing: the last list of choices numbered from 1 and
 * the row above it. Rows indented under a choice are its description. `start` and `end` index
 * into `rows` (end is exclusive).
 */
export function findPrompt(rows: Row[]): Prompt | null {
  let end = rows.length;
  while (end > 0 && !OPTION.test(rows[end - 1].text)) end--;
  if (end === 0) return null;
  const options: Choice[] = [];
  let i = end - 1;
  let indent = Number.POSITIVE_INFINITY;
  // Rows under a choice, collected on the way up and given to that choice when it is reached.
  let under: string[] = [];
  for (; i >= 0; i--) {
    const m = OPTION.exec(rows[i].text);
    if (m) {
      options.unshift({ key: m[3], label: m[4].trim(), selected: !!m[2], ...(under.length ? { description: under.join(" ") } : {}) });
      under = [];
      indent = Math.min(indent, m[1].length + (m[2] ? 0 : 2));
      if (m[3] === "1") break;
    } else if (rows[i].text.search(/\S/) <= indent) return null; // not a description: the list is broken
    else under.unshift(rows[i].text.trim());
  }
  if (i <= 0 || options.length < 2 || options.some((o, n) => Number(o.key) !== n + 1)) return null;
  // A dialog always marks the choice the cursor is on; a numbered list in ordinary output does not.
  if (!options.some((o) => o.selected)) return null;
  const question = rows[i - 1].text.trim();
  if (!question) return null;
  return { question, options, start: i - 1, end };
}

/** Choices that need typing, or tick boxes: these cannot be answered with one key. */
const NEEDS_TERMINAL = /^(type something|chat about this|other\b)|^\[[ x✓✔]?\]|^[☐☑☒]/i;
export const oneKey = (c: Choice) => !NEEDS_TERMINAL.test(c.label) && Number(c.key) <= 9;
/** The choice that opens a text field ("Type something."): picking it and then typing answers in your own words. */
export const typedChoice = (c: Choice) => /^type something/i.test(c.label) && Number(c.key) <= 9;

/** "No, and tell Claude what to do differently": one key says no, and what is typed next tells Claude what to do instead. */
export const tellChoice = (c: Choice) => /^no,? and tell claude\b/i.test(c.label) && Number(c.key) <= 9;
/** A choice that is answered with words: its key is pressed, then the words are typed and sent. */
export const wordsChoice = (c: Choice) => typedChoice(c) || tellChoice(c);

/** The question on a screen, or null. Never one while the input box is showing: then nothing is being asked. */
export function promptOf(lines: string[]): Prompt | null {
  const { rows, inputBox } = readScreen(lines);
  return inputBox ? null : findPrompt(rows);
}

/** A list of choices with the cursor on it is on screen, also one that promptOf() cannot read in full: a key typed now could answer it. */
export const mayAsk = (lines: string[]) => !readScreen(lines).inputBox && lines.some((l) => OPTION.exec(plainRow(unbox(l)))?.[2]);

/**
 * A dialog as it stands: the question with its choices, and every row that says what it is about (the tool,
 * the command or file, its description), nothing left out. `cut`: some of it is not on this screen, or may read as
 * something else than it is, so it must be answered in the terminal. `width`: how wide the dialog is drawn. `body`: its rows down to the question, blank ones too.
 */
export type Dialog = { prompt: Prompt; about: Row[]; cut: boolean; width: number; body: string };

/** The line Claude Code draws over a dialog: from the first column to the last, nothing in it. What a command prints inside the dialog is indented, so it can never be one. */
const isTop = (text: string, width: number) => /^[╭┌]?[─━]+[╮┐]?$/.test(text) && text.length >= 20 && text.length >= width;
/** Blanks at the end of a row. Only plain ones: any other "blank" may be part of a command. */
const bare = (line: string) => plainRow(line).replace(/ +$/, "");

export function dialogOf(lines: string[]): Dialog | null {
  const prompt = promptOf(lines);
  if (!prompt) return null;
  const plain = lines.map(bare);
  const unboxed = lines.map((l) => {
    const raw = unbox(l);
    return { raw, text: plainRow(raw).replace(/\s+$/, "") };
  });
  const first = prompt.options[0];
  let q = unboxed.length - 1;
  for (; q >= 0; q--) {
    const next = OPTION.exec(unboxed.slice(q + 1).find((r) => r.text.trim() && !BORDER_ONLY.test(r.text))?.text ?? "");
    if (unboxed[q].text.trim() === prompt.question && next?.[3] === "1" && next[4].trim() === first.label) break;
  }
  const width = Math.max(...plain.map(columns));
  // The first such line on the screen: anything printed above the dialog may show too, but nothing of it is lost.
  const top = plain.findIndex((t, i) => i < q && isTop(t, width));
  // Box sides are taken off only when the dialog has a box: else a "│" is part of the command.
  const rows = /^[╭┌]/.test(plain[top] ?? "") ? unboxed : lines.map((raw, i) => ({ raw, text: plain[i] }));
  // Only blank rows and the dialog's own lines, which start at the first column, are left out.
  const about = rows.filter((r, i) => i > top && i < q && r.text.trim() && !(BORDER_ONLY.test(r.text) && !/^\s/.test(plain[i])));
  const body = plain.slice(top + 1, Math.max(q, 0)).join("\n");
  // Not answered with one key either: a command with characters that cannot be seen or may be
  // drawn in the wrong place, one Claude Code says it cannot
  // show in full, and choices that could be text inside another choice.
  const choices = unboxed.slice(top + 1).map((r) => OPTION.exec(r.text)).filter((m) => !!m);
  const after = unboxed.slice(q + 1).map((r) => OPTION.exec(r.text)?.[3]).filter(Boolean);
  const odd = !certain(plain.slice(top + 1).join("")) || /cannot be shown in full/.test(plain.slice(top + 1).join(" ").replace(/\s+/g, " ")) || choices.filter((m) => m[2]).length > 1 || new Set(after).size < after.length;
  return { prompt, about, cut: top < 0 || width >= MAX_WIDTH || odd, width, body };
}

/** Rows this long may have lost their end (src/screen.ts stops at MAX_COLS). */
export const MAX_WIDTH = 400;

/**
 * The screen as it was read, word for word and blank for blank: only colours and blanks at the end of a row are left
 * out. An answer carries it, so the server presses a key only for the screen that was read. A space can be the
 * difference between two commands, so a screen that only changed its width counts as another one.
 */
export const screenKey = (lines: string[]) => lines.map(bare).join("\n");
/** The same for the dialog alone. */
export const dialogKey = (d: Dialog) => [d.body, d.prompt.question, ...d.prompt.options.map((o) => `${o.key}. ${o.label} ${o.description ?? ""}`)].join("\n");

/** One line that says what the session is doing: the question if it asks one, else its last row. */
export function headline(lines: string[]): string {
  const { rows, inputBox } = readScreen(lines);
  if (!rows.length) return "";
  return ((inputBox ? null : findPrompt(rows))?.question ?? rows[rows.length - 1].text).trim();
}

/** Rows Claude Code prints after an answer: "✻ Worked for 3m", "※ recap: ...", a spinner. They come after the question, not in it. */
const AFTER_ANSWER = /^\s*[✻✢✳∗※·✽✶]\s/;
/** The end of a sentence that asks: a question mark, maybe closed by a quote, a bracket or a backtick. */
const ASKS = /\?["'”’)\]`*]*$/;

/**
 * The question Claude asked in plain words at the end of its answer ("Can I start it with just up?"),
 * when it asks without a dialog and waits at the input box. The last sentence that ends with a
 * question mark, from the last paragraph of the answer; null when the answer does not end asking.
 */
export function askedInText(lines: string[]): string | null {
  const { inputBox, cut } = readScreen(lines);
  if (!inputBox) return null;
  // Raw rows, blanks kept: a blank row ends a paragraph.
  const rows = lines.slice(0, cut).map((l) => plainRow(unbox(l)).replace(/\s+$/, ""));
  let i = rows.length - 1;
  for (;;) {
    while (i >= 0 && (!rows[i].trim() || HINT.test(rows[i]))) i--;
    // Skip a whole paragraph that comes after the answer (a recap can wrap over rows).
    let k = i;
    while (k > 0 && rows[k - 1].trim() && !STARTS.test(rows[k])) k--;
    if (i < 0 || !AFTER_ANSWER.test(rows[k])) break;
    i = k - 1;
  }
  if (i < 0 || !ASKS.test(rows[i].trim()) || /^\s*[❯>]\s/.test(rows[i])) return null;
  // A question the terminal broke over rows: the rows above, up to the start of the paragraph.
  const parts = [rows[i].trim()];
  for (let j = i - 1; j >= 0 && j > i - 6 && rows[j].trim() && !/^\s*[⎿❯>]/.test(rows[j]) && !AFTER_ANSWER.test(rows[j]); j--) {
    parts.unshift(rows[j].trim());
    if (STARTS.test(rows[j])) break;
  }
  const text = parts.join(" ").replace(/^[⏺●]\s+/, "");
  const sentences = text.split(/(?<=[.!?]["'”’)\]`*]*)\s+(?=["'“‘(`*]*[\p{Lu}\d])/u);
  return sentences[sentences.length - 1].trim() || null;
}

// Reads what a terminal shows and finds the parts worth acting on: commands, code, diffs, file
// paths and links. Pure text in, plain data out; the terminal pane draws the hover bar from it.
import { unbox } from "../../../src/prompt";

/** One row of the terminal buffer. `wrapped` means it continues the row above (a soft wrap). */
export type BufLine = { text: string; wrapped?: boolean };

export type BlockKind = "command" | "code" | "diff" | "path" | "url";
export type Block = {
  kind: BlockKind;
  /** First and last buffer row, inclusive, in the indexes of the lines given. */
  top: number;
  bottom: number;
  /** Columns on a single row, for paths and links (`right` is exclusive). Absent: the whole rows. */
  left?: number;
  right?: number;
  /** What Copy puts on the clipboard: no box sides, prompts, line numbers or trailing spaces. */
  text: string;
  /** For a path: the line after the colon, when there is one. */
  line?: number;
};

const TOOL = /^\s*[⏺●]\s+([A-Za-z_][\w.-]*)\((.*)$/;
const BULLET = /^\s*[⏺●]\s/;
const DIFF = /^\s+(\d+)\s([+-])(?:\s(.*))?$/;
const DIFF_CONTEXT = /^\s{2,}(\d+)(?:\s{2,}(.*))?$/;
const DOLLAR = /^\s*(?:⎿\s+)?\$\s+(\S.*)$/;
const BOX_TOP = /^\s*[╭┌][─━]/;
const BOX_BOTTOM = /^\s*[╰└][─━]/;
const RULE = /^\s*[─━]{8,}/;
const SPINNER = /^\s*[✻✽✶✳✢·*]\s.*…/;

/** First words that make an indented line a shell command instead of code. */
const SHELL_WORDS = new Set(
  "git gh npm npx pnpm yarn bun bunx node deno cargo rustup go python python3 pip pipx uv php composer artisan make cmake just docker kubectl ssh scp rsync curl wget ls cd cat cp mv rm mkdir touch chmod chown ln tar unzip zip grep rg fd find sed awk jq echo export source sudo apt apt-get snap systemctl journalctl nvidia-smi ffmpeg ffprobe df du ps kill top htop free uname which tail head less code claude sqlite3 mysql psql terraform ansible vite tsc eslint prettier pest phpstan pint shellcheck dig ping mtr nc ss ip lsblk mount tailscale ngrok".split(" "),
);

export function looksLikeCommand(line: string) {
  const t = line.trim();
  if (!t || /[{};(\[,]$/.test(t) || /^(export|import)\s+(const|default|function|class|type|let|var|interface|async|[{*\"'])/.test(t) || /^[\w.]+(\s+=|\s*\()/.test(t)) return false;
  const word = t.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, "").split(/\s+/)[0];
  return word.startsWith("./") || SHELL_WORDS.has(word);
}

const rtrim = (s: string) => s.replace(/\s+$/, "");
const indentOf = (s: string) => s.search(/\S/);

/** Joins soft-wrapped rows into logical lines, remembering which rows each one covers. */
function logical(lines: BufLine[]) {
  const out: { text: string; raw: string; top: number; bottom: number }[] = [];
  lines.forEach((l, i) => {
    const last = out[out.length - 1];
    if (l.wrapped && last) {
      last.raw += l.text;
      last.text = rtrim(unbox(last.raw));
      last.bottom = i;
    } else out.push({ raw: l.text, text: rtrim(unbox(l.text)), top: i, bottom: i });
  });
  return out;
}

/** The command inside `Bash(...)`, which Claude Code may break over rows; `end` is the last logical line used. */
function toolCommand(ls: { text: string }[], i: number, first: string) {
  let depth = 1;
  let text = "";
  for (let j = i; j < Math.min(ls.length, i + 12); j++) {
    const part = j === i ? first : ls[j].text.trim();
    if (j > i && (!part || BULLET.test(ls[j].text) || /^\s*⎿/.test(ls[j].text))) return { text: text.trim(), end: j - 1 };
    for (let k = 0; k < part.length; k++) {
      const ch = part[k];
      if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) return { text: (text + part.slice(0, k)).trim(), end: j };
    }
    text += part + (j > i ? " " : "");
    if (j === i) text = first + " ";
  }
  return { text: text.trim(), end: i };
}

/** Every command, code and diff block in these rows, top to bottom. */
export function findBlocks(lines: BufLine[]): Block[] {
  const ls = logical(lines);
  const blocks: Block[] = [];
  const taken = new Set<number>();
  const add = (kind: BlockKind, from: number, to: number, text: string) => {
    if (!text.trim()) return;
    blocks.push({ kind, top: ls[from].top, bottom: ls[to].bottom, text });
    for (let k = from; k <= to; k++) taken.add(k);
  };

  for (let i = 0; i < ls.length; i++) {
    const t = ls[i].text;
    const tool = TOOL.exec(t);
    if (tool && /^Bash/.test(tool[1])) {
      const c = toolCommand(ls, i, tool[2]);
      add("command", i, c.end, c.text.replace(/…$/, "").trim());
      i = c.end;
      continue;
    }
    // The permission dialog: "Bash command", then the command on its own indented row.
    if (t.trim() === "Bash command") {
      let j = i + 1;
      while (j < ls.length && !ls[j].text.trim()) j++;
      if (j < ls.length && indentOf(ls[j].text) >= 2) add("command", j, j, ls[j].text.trim());
      i = j;
      continue;
    }
    const dollar = DOLLAR.exec(t);
    if (dollar) {
      add("command", i, i, dollar[1].trim());
      continue;
    }
    if (DIFF.test(t) || DIFF_CONTEXT.test(t)) {
      let j = i;
      let changed = false;
      const out: string[] = [];
      for (; j < ls.length; j++) {
        const d = DIFF.exec(ls[j].text);
        const c = d ? null : DIFF_CONTEXT.exec(ls[j].text);
        if (!d && !c) break;
        changed ||= !!d;
        out.push(d ? `${d[2]}${d[3] ?? ""}` : ` ${c![2] ?? ""}`);
      }
      if (changed) add("diff", i, j - 1, out.map(rtrim).join("\n"));
      i = j - 1;
      continue;
    }
    if (BOX_TOP.test(t)) {
      let j = i + 1;
      while (j < ls.length && j < i + 200 && !BOX_BOTTOM.test(ls[j].text) && !BOX_TOP.test(ls[j].text)) j++;
      const body = ls.slice(i + 1, j).map((l) => l.text);
      // Claude Code's own input box is a box too; it holds a prompt, not something to copy.
      if (j < ls.length && BOX_BOTTOM.test(ls[j].text) && body.length && !/^\s*[❯>]/.test(body[0])) {
        const pad = Math.min(...body.filter((b) => b.trim()).map(indentOf));
        add("code", i, j, body.map((b) => b.slice(Number.isFinite(pad) ? pad : 0)).join("\n").trim());
        i = j;
      }
    }
  }

  // Indented blocks after a blank row: code, or shell commands one per row.
  for (let i = 0; i < ls.length; i++) {
    if (taken.has(i) || indentOf(ls[i].text) < 4 || (i > 0 && ls[i - 1].text.trim())) continue;
    let j = i;
    while (j + 1 < ls.length && !taken.has(j + 1) && indentOf(ls[j + 1].text) >= 4) j++;
    const body = ls.slice(i, j + 1).map((l) => l.text);
    if (body.some((b) => /^\s*⎿/.test(b))) {
      i = j;
      continue;
    }
    if (body.every(looksLikeCommand)) body.forEach((b, k) => add("command", i + k, i + k, b.trim().replace(/^\$\s+/, "")));
    else {
      const pad = Math.min(...body.map(indentOf));
      add("code", i, j, body.map((b) => b.slice(pad)).join("\n"));
    }
    i = j;
  }
  return blocks.sort((a, b) => a.top - b.top);
}

const URL_RE = /https?:\/\/[^\s<>"'`│)\]]+/g;
const EXT = "tsx?|jsx?|mjs|cjs|json|md|mdx|php|py|rs|go|java|kt|css|scss|html?|vue|svelte|ya?ml|toml|sh|sql|txt|lock|xml|c|h|cpp|rb|env|conf|ini|svg|png";
const PATH_RE = new RegExp(`(?<![\\w/.@\\\\-])([A-Za-z]:[\\\\/](?:[\\w@.+-]+[\\\\/])*[\\w@.+-]*[\\w@+-]|(?:[\\w@.+-]+\\\\)+[\\w@+-][\\w@.+-]*\\.(?:${EXT})|(?:~|\\.{1,2})?/?(?:[\\w@.+-]+/)+[\\w@.+-]*[\\w@+-]|[\\w@+-][\\w@.+-]*\\.(?:${EXT}))(?::(\\d+)(?::\\d+)?)?(?![\\w/-])`, "g");

/** Links and file paths on one row, left to right. A path needs a folder in it or a known file ending. */
export function inlineItems(line: string, row: number): Block[] {
  // No terminal is this wide; a longer row would only cost time.
  const text = line.slice(0, 2000);
  const out: Block[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    out.push({ kind: "url", top: row, bottom: row, left: m.index, right: m.index + url.length, text: url });
  }
  for (const m of text.matchAll(PATH_RE)) {
    const at = m.index;
    if (out.some((u) => at >= u.left! && at < u.right!)) continue;
    // A version like 2.1.332 or a ratio like 41/41 is not a file.
    if (!/[A-Za-z]/.test(m[1]) || /^\d+(\/\d+)+$/.test(m[1])) continue;
    const path = m[1].replace(/\.+$/, "");
    out.push({ kind: "path", top: row, bottom: row, left: at, right: at + (m[2] ? m[0].length : path.length), text: path, line: m[2] ? Number(m[2]) : undefined });
  }
  return out.sort((a, b) => a.left! - b.left!);
}

/** The cells of one row a link covers (`right` is exclusive). */
export type Span = { row: number; left: number; right: number };
export type Link = Block & { kind: "url"; parts: Span[] };

const URL_PART = /^[^\s<>"'`│)\]]+/;
/** How close to the right edge a row must run for a link at its end to carry on below. */
const EDGE = 6;

/**
 * Every link in these rows, joined across the rows it was broken over: a soft wrap (the terminal
 * wrapped it) or a hard one (Claude Code broke a long link at the edge of a narrow screen and went
 * on at the same indent on the next row). `cols` is the terminal width; 0 joins soft wraps only.
 */
export function linksIn(lines: BufLine[], cols = 0): Link[] {
  const out: Link[] = [];
  // Columns at the start of a row already taken by a link from the row above.
  const used = new Map<number, number>();
  lines.forEach((line, i) => {
    for (const m of line.text.matchAll(URL_RE)) {
      if (m.index < (used.get(i) ?? 0)) continue;
      const parts: Span[] = [{ row: i, left: m.index, right: m.index + m[0].length }];
      let text = m[0];
      for (let r = i; parts[parts.length - 1].right >= lines[r].text.length && r + 1 < lines.length; r++) {
        const next = lines[r + 1];
        if (!next.wrapped && !(cols && lines[r].text.length >= cols - EDGE)) break;
        const start = next.wrapped ? 0 : Math.max(0, next.text.search(/\S/));
        const more = URL_PART.exec(next.text.slice(start))?.[0];
        if (!more) break;
        parts.push({ row: r + 1, left: start, right: start + more.length });
        used.set(r + 1, start + more.length);
        text += more;
      }
      // Sentence marks after a link are not part of it.
      const cut = text.length - text.replace(/[.,;:!?]+$/, "").length;
      if (cut) {
        const last = parts[parts.length - 1];
        last.right -= Math.min(cut, last.right - last.left);
        text = text.slice(0, -cut);
      }
      const end = parts[parts.length - 1];
      out.push({ kind: "url", top: i, bottom: end.row, left: Math.min(...parts.map((p) => p.left)), right: Math.max(...parts.map((p) => p.right)), text, parts });
    }
  });
  return out;
}

/** The link covering a cell, if any. */
export function linkAt(lines: BufLine[], row: number, col: number, cols = 0): Link | null {
  return linksIn(lines, cols).find((l) => l.parts.some((p) => p.row === row && col >= p.left && col < p.right)) ?? null;
}

/**
 * What sits under a cell: the link or path at that column, else the command, code or diff block
 * that covers the row. Null for ordinary text. `cols` (the terminal width) lets a link broken over
 * rows come back whole.
 */
export function blockAt(lines: BufLine[], row: number, col: number, cols = 0): Block | null {
  const line = lines[row];
  if (!line) return null;
  const inline = linkAt(lines, row, col, cols) ?? inlineItems(line.text, row).find((b) => b.kind === "path" && col >= b.left! && col < b.right!);
  const block = findBlocks(lines).find((b) => row >= b.top && row <= b.bottom) ?? null;
  // Inside a command the whole command is the useful thing; elsewhere the exact link or path is.
  if (block?.kind === "command") return block;
  return inline ?? block;
}

/** The rows as plain text: no box sides, no trailing spaces, no blank rows at either end. */
export function cleanText(lines: BufLine[]): string {
  return logical(lines)
    .map((l) => l.text)
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

/** A selection as plain text: box drawing, Claude Code's marks and trailing spaces removed. */
export function plainSelection(text: string): string {
  return text
    .split("\n")
    .map((l) => rtrim(unbox(l).replace(/[─━│┃╭╮╰╯┌┐└┘├┤┬┴┼]/g, "").replace(/^(\s*)[⏺●⎿]\s+/, "$1")))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

/**
 * Claude's most recent reply as clean text: the last run of its paragraphs (rows after a `⏺`
 * that is not a tool call), with the mark and the indent removed and wrapped rows joined again.
 * `cols` is the terminal width, used to tell a wrapped row from a short one.
 */
export function lastAnswer(lines: BufLine[], cols = 80): string {
  const ls = logical(lines).map((l) => l.text);
  const isText = (t: string) => BULLET.test(t) && !TOOL.test(t);
  let start = -1;
  for (let i = ls.length - 1; i >= 0; i--)
    if (isText(ls[i])) {
      start = i;
      break;
    }
  if (start < 0) return "";
  const stops = (t: string) => (BULLET.test(t) && !isText(t)) || /^\s*[❯>]\s/.test(t) || /^[❯>]$/.test(t.trim()) || RULE.test(t) || SPINNER.test(t) || BOX_TOP.test(t);
  // Earlier paragraphs belong to the same reply while nothing else (a tool call, your message) sits between.
  for (let i = start - 1; i >= 0; i--) {
    if (isText(ls[i])) start = i;
    else if (stops(ls[i])) break;
  }
  let end = start + 1;
  while (end < ls.length && !stops(ls[end])) end++;
  const rows = ls.slice(start, end).map((t) => t.replace(/^(\s*)[⏺●]\s/, "$1  "));
  const pad = Math.min(...rows.filter((r) => r.trim()).map(indentOf));
  const body = rows.map((r) => r.slice(pad));
  // Join rows the terminal wrapped: plain prose rows that ran close to the right edge.
  const out: string[] = [];
  const prose = (r: string) => !!r && indentOf(r) === 0 && !/^([-*•]|\d+[.)])\s/.test(r);
  let prevRow = "";
  for (const r of body) {
    if (out.length && prose(r) && prose(prevRow) && prevRow.length >= cols - pad - 14) out[out.length - 1] += ` ${r}`;
    else out.push(r);
    prevRow = r;
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

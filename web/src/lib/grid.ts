// How open terminals share the workspace. Pure, so it can be tested without a browser.

/** The room there is, the smallest a tile may get, and the gap between tiles (all in px). */
export type Area = { width: number; height: number; minW: number; minH: number; gap: number };
/** One page of tiles: `tracks` grid columns, and how many of them each tile spans, in order. */
export type PageLayout = { cols: number; rows: number; tracks: number; spans: number[] };

/** Plex Mono is 0.6 em wide. Eighty columns of it, plus the terminal's own padding and border. */
export const minTileWidth = (fontSize: number) => Math.ceil(80 * fontSize * 0.6) + 22;
/** A bar and about ten rows of text. */
export const MIN_TILE_HEIGHT = 250;

const fit = (room: number, min: number, gap: number) => Math.max(1, Math.floor((room + gap) / (min + gap)));
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Columns a count of tiles would like: 1, 2 side by side (stacked in a tall area), 2+1, 2x2, 3x2, 3x3. */
function wanted(n: number, portrait: boolean) {
  if (n <= 1) return 1;
  if (n <= 3) return portrait ? 1 : 2;
  if (n === 4) return 2;
  if (n <= 6) return portrait ? 2 : 3;
  if (n <= 9) return 3;
  return Math.ceil(Math.sqrt(n));
}

/** How many tiles one page holds without any tile dropping under its minimum size. */
export function pageCapacity(a: Area) {
  return fit(a.width, a.minW, a.gap) * fit(a.height, a.minH, a.gap);
}

/** Pages needed for `count` tiles, and how many sit on each. */
export function paginate(count: number, a: Area) {
  const perPage = Math.max(1, Math.min(count, pageCapacity(a)));
  return { perPage, pages: Math.max(1, Math.ceil(count / perPage)) };
}

/**
 * Arranges `count` tiles (at most one page's worth) in the area. The wanted shape gives way to
 * the minimum tile size: fewer columns when the area is narrow, more when it is short. Tiles in
 * a short last row share it, so three tiles are two over one and five are three over two.
 */
export function layoutPage(count: number, a: Area): PageLayout {
  const n = Math.max(1, count);
  const maxCols = fit(a.width, a.minW, a.gap);
  const maxRows = fit(a.height, a.minH, a.gap);
  let cols = Math.min(wanted(n, a.height > a.width * 1.15), maxCols, n);
  if (Math.ceil(n / cols) > maxRows) cols = Math.min(n, maxCols, Math.max(cols, Math.ceil(n / maxRows)));
  const rows = Math.ceil(n / cols);
  const last = n - cols * (rows - 1);
  const tracks = (cols * last) / gcd(cols, last);
  return { cols, rows, tracks, spans: Array.from({ length: n }, (_, i) => tracks / (i < n - last ? cols : last)) };
}

/** The tile reached from `from` by an arrow key, or `from` itself at an edge. Indexes are positions on the page. */
export function neighbour(from: number, dir: "left" | "right" | "up" | "down", p: PageLayout): number {
  const n = p.spans.length;
  if (from < 0 || from >= n) return 0;
  const rowOf = (i: number) => Math.floor(i / p.cols);
  const row = rowOf(from);
  const rowStart = (r: number) => r * p.cols;
  const rowLen = (r: number) => Math.min(p.cols, n - rowStart(r));
  if (dir === "left") return from > rowStart(row) ? from - 1 : from;
  if (dir === "right") return from < rowStart(row) + rowLen(row) - 1 ? from + 1 : from;
  const to = row + (dir === "up" ? -1 : 1);
  if (to < 0 || to >= p.rows) return from;
  // Same horizontal position, by the middle of the tile, since rows can have different tile counts.
  const mid = (from - rowStart(row) + 0.5) / rowLen(row);
  return rowStart(to) + Math.min(rowLen(to) - 1, Math.floor(mid * rowLen(to)));
}

/** Moves the item at `from` to position `to`. */
export function reorder<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

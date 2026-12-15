/**
 * Which terminal on this page speaks for a session's size. The server gives the size to the client in use
 * (src/termsize.ts); on one page, two tiles of the same session must not both claim it. The tile last clicked or
 * typed into wins; before any is touched, the first one shown does. Nothing here runs on a timer.
 */
const lead = new Map<string, string>();

/** A tile showing `key` appeared: it leads if no other tile of that session does. */
export function joinTile(key: string, tile: string) {
  if (!lead.has(key)) lead.set(key, tile);
}

/** The owner clicked, focused or typed into this tile: it leads for its session. */
export function touchTile(key: string, tile: string) {
  lead.set(key, tile);
}

/** A tile went away; if it led, the next tile to be touched or shown takes over. */
export function leaveTile(key: string, tile: string) {
  if (lead.get(key) === tile) lead.delete(key);
}

/**
 * Whether this tile should claim the session's size now: the page is shown and focused (the device in use), and no
 * other tile of the same session on this page leads.
 */
export function mayClaim(key: string, tile: string, visible: boolean, focused: boolean) {
  if (!visible || !focused) return false;
  const l = lead.get(key);
  return l === undefined || l === tile;
}

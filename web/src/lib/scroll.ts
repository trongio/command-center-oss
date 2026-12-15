/**
 * What a wheel turn or a finger drag over a terminal should do.
 *
 * - The program asked for the mouse (Claude Code's full-screen view, vim, htop): the wheel is its
 *   to handle, so it goes to the program as mouse wheel reports and the program scrolls itself.
 * - Otherwise, on the normal screen: the terminal scrolls its own history.
 * - Otherwise, on the alternate screen (no history there): a plain shell gets what terminals
 *   usually send, arrow keys, so `less` and `man` scroll; a Claude session gets nothing, because
 *   arrow keys there would walk the prompt history instead of scrolling.
 */
export type ScrollTarget = "app" | "buffer" | "arrows" | "none";

export function scrollTarget(mouseTracking: boolean, altScreen: boolean, shell: boolean): ScrollTarget {
  if (mouseTracking) return "app";
  if (!altScreen) return "buffer";
  return shell ? "arrows" : "none";
}

/**
 * Turns finger movement into whole lines. Feed it each move's distance in px (positive: the finger
 * went down, so earlier lines come into view); it answers how many lines to scroll now (negative:
 * up, toward earlier output) and keeps the rest for the next move.
 */
export function lineStepper(lineHeight: number) {
  let rest = 0;
  return (dy: number) => {
    rest += dy;
    const lines = Math.trunc(rest / Math.max(1, lineHeight));
    rest -= lines * Math.max(1, lineHeight);
    return lines === 0 ? 0 : -lines;
  };
}

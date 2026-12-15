/**
 * Keyboard handling for the live terminal, so every Claude Code shortcut reaches the PTY.
 *
 * xterm.js already encodes most keys the way a Linux terminal does (Ctrl+letters as C0 bytes,
 * Alt as an ESC prefix, arrows and Home/End/PageUp/PageDown with modifiers). This module covers the
 * keys it sends wrongly or not at all for Claude Code:
 *
 * - Shift+Enter, Ctrl+Enter, Ctrl+Backspace, Ctrl+- and Ctrl+= go out as CSI u sequences
 *   (`ESC [ <code> ; <mods> u`). Claude Code parses these whether or not the terminal negotiated
 *   the kitty keyboard protocol, so they arrive as the real key instead of a plain Enter or ^H.
 * - Alt+Enter goes out as ESC CR, the same bytes Claude Code's /terminal-setup binds for xterm.js
 *   based terminals.
 * - Ctrl+Shift+C copies, Ctrl+C copies instead of interrupting while text is selected, and
 *   Ctrl+V, Ctrl+Shift+V and Shift+Insert paste through the browser: text as a bracketed paste, a
 *   picture uploaded and its path typed (components/Terminal.tsx). Claude Code cannot read the
 *   clipboard itself here: it runs under the service, which has no display, and the page may be on
 *   another machine.
 * - F5 and Ctrl+Shift+F5 (reload), F11 (full screen) and F12 (developer tools) go to the browser.
 */

export type KeyLike = Pick<KeyboardEvent, "type" | "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

export type KeyAction =
  /** Send these bytes to the PTY and swallow the event. */
  | { kind: "send"; data: string }
  /** Copy the terminal selection and swallow the event. */
  | { kind: "copy" }
  /** Let the browser paste into xterm's textarea (xterm turns it into bracketed paste). */
  | { kind: "paste" }
  /** Open the find bar for this terminal's scrollback. */
  | { kind: "find" }
  /** Leave the event to the browser or the desktop shell (reload, full screen, devtools). */
  | { kind: "browser" }
  /** Take the keyboard out of the terminal, to the next thing on the page. */
  | { kind: "leave" }
  /** Move between the terminals of the Terminals view (only where the pane asks for it). */
  | { kind: "nav"; nav: Nav }
  /** Let xterm.js encode it as usual. */
  | { kind: "xterm" };

/** Where the keyboard goes in the Terminals view: a tile by number, a neighbour, or the focused tile made large. */
export type Nav = { to: "index"; index: number } | { to: "dir"; dir: "left" | "right" | "up" | "down" } | { to: "zoom" } | { to: "page"; step: 1 | -1 } | { to: "move"; step: 1 | -1 };

const ARROWS: Record<string, "left" | "right" | "up" | "down"> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/**
 * The Terminals view keys, none of which Claude Code binds: Alt+1 to Alt+9 pick a terminal,
 * Ctrl+Alt+arrows move to the one beside it, Alt+0 makes the focused one large or small again,
 * Ctrl+Alt+PageUp/PageDown change page, and Alt+Shift+Left/Right move the focused terminal one
 * place in the grid. Null for every other key.
 */
export function navKey(e: KeyLike): Nav | null {
  if (e.type !== "keydown" || e.metaKey) return null;
  // Alt+Shift+Left/Right moves the focused terminal one place in the grid.
  if (e.shiftKey) return e.altKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") ? { to: "move", step: e.key === "ArrowLeft" ? -1 : 1 } : null;
  if (e.altKey && !e.ctrlKey && /^Digit[0-9]$/.test(e.code)) return e.code === "Digit0" ? { to: "zoom" } : { to: "index", index: Number(e.code.slice(5)) - 1 };
  if (e.altKey && e.ctrlKey && ARROWS[e.key]) return { to: "dir", dir: ARROWS[e.key] };
  if (e.altKey && e.ctrlKey && (e.key === "PageUp" || e.key === "PageDown")) return { to: "page", step: e.key === "PageDown" ? 1 : -1 };
  return null;
}

const XTERM: KeyAction = { kind: "xterm" };
const csiU = (code: number, mods: number) => `\x1b[${code};${mods}u`;
/** xterm modifier parameter: 1 + shift(1) + alt(2) + ctrl(4). */
const modParam = (e: KeyLike) => 1 + (e.shiftKey ? 1 : 0) + (e.altKey ? 2 : 0) + (e.ctrlKey ? 4 : 0);

/** What Ctrl+Enter and Shift+Enter send; the phone's key bar sends the same bytes as the keyboard. */
export const CTRL_ENTER = csiU(13, 5);
export const SHIFT_ENTER = csiU(13, 2);

export function mapKey(e: KeyLike, hasSelection: boolean, tiles = false): KeyAction {
  if (e.type !== "keydown") return XTERM;
  const nav = tiles ? navKey(e) : null;
  if (nav) return { kind: "nav", nav };
  if (e.metaKey) return { kind: "browser" }; // Super combos belong to the desktop.
  const { key, code, ctrlKey: ctrl, altKey: alt, shiftKey: shift } = e;

  if (key === "F5" || key === "F11" || key === "F12") return { kind: "browser" };
  // Tab belongs to Claude Code, so F6 is the way out of a terminal with the keyboard: to its toolbar, then the next terminal.
  if (key === "F6" && !ctrl && !alt) return { kind: "leave" };

  if (key === "Enter") {
    if (ctrl || shift) return { kind: "send", data: csiU(13, modParam(e)) };
    if (alt) return { kind: "send", data: "\x1b\r" };
    return XTERM;
  }

  if (key === "Backspace" && ctrl) return { kind: "send", data: csiU(127, modParam(e)) };

  if (ctrl && !alt) {
    // Claude Code binds nothing to Ctrl+Shift+F, so it finds in the scrollback here.
    if (code === "KeyF" && shift) return { kind: "find" };
    if (code === "KeyC" && (shift || hasSelection)) return { kind: "copy" };
    if (code === "KeyV") return { kind: "paste" };
    // Undo is Ctrl+_ (Ctrl+Shift+-); Ctrl+/ sends the same byte in most terminals.
    if ((code === "Minus" && shift) || key === "_" || code === "Slash") return { kind: "send", data: "\x1f" };
    if (code === "Minus") return { kind: "send", data: csiU(45, modParam(e)) };
    if (code === "Equal") return { kind: "send", data: csiU(61, modParam(e)) };
  }
  if (key === "Insert" && shift && !ctrl && !alt) return { kind: "paste" };

  return XTERM;
}

/** Claude Code shortcuts for the help popover, grouped. `web` marks keys a plain browser tab cannot pass. */
export const SHORTCUTS: { group: string; keys: { k: string; d: string; web?: boolean }[] }[] = [
  {
    group: "General",
    keys: [
      { k: "Ctrl+C", d: "Interrupt or clear the input; copies while text is selected" },
      { k: "Ctrl+D", d: "Exit; twice closes the terminal and the session keeps running" },
      { k: "Esc", d: "Stop Claude, or close a dialog" },
      { k: "Esc Esc", d: "Clear the draft, or open rewind" },
      { k: "Ctrl+L", d: "Redraw the screen" },
      { k: "Ctrl+O", d: "Transcript viewer" },
      { k: "Ctrl+R", d: "Search prompt history" },
      { k: "Ctrl+T", d: "Task checklist", web: true },
      { k: "Ctrl+B", d: "Background running tasks" },
      { k: "Ctrl+S", d: "Stash or restore the prompt" },
      { k: "Ctrl+G", d: "Edit the prompt in $EDITOR" },
      { k: "Ctrl+Z", d: "Close the terminal; the session keeps running" },
      { k: "Left", d: "Close the terminal (on an empty prompt)" },
      { k: "?", d: "Claude Code's own help (empty prompt)" },
    ],
  },
  {
    group: "Modes",
    keys: [
      { k: "Shift+Tab", d: "Cycle permission modes" },
      { k: "Alt+P", d: "Switch model" },
      { k: "Alt+T", d: "Toggle extended thinking" },
      { k: "Alt+O", d: "Toggle fast mode" },
    ],
  },
  {
    group: "Input",
    keys: [
      { k: "Shift+Enter", d: "New line" },
      { k: "Alt+Enter, Ctrl+J", d: "New line" },
      { k: "Ctrl+Enter", d: "Send queued messages now" },
      { k: "Ctrl+V", d: "Paste text, a picture or files" },
      { k: "Ctrl+Shift+V", d: "Paste text" },
      { k: "Ctrl+Shift+C", d: "Copy the selection" },
      { k: "Tab", d: "Accept a completion" },
      { k: "Up, Down", d: "History, or move between lines" },
      { k: "Ctrl+P, Ctrl+N", d: "History, previous or next", web: true },
    ],
  },
  {
    group: "Editing",
    keys: [
      { k: "Ctrl+A, Ctrl+E", d: "Start or end of line" },
      { k: "Alt+B, Alt+F", d: "Word left or right" },
      { k: "Ctrl+K, Ctrl+U", d: "Delete to end or start of line" },
      { k: "Ctrl+W", d: "Delete back to whitespace", web: true },
      { k: "Ctrl+Backspace, Alt+D", d: "Delete a word" },
      { k: "Ctrl+Y, Alt+Y", d: "Paste deleted text, cycle" },
      { k: "Ctrl+_, Ctrl+/", d: "Undo" },
    ],
  },
  {
    group: "Chords (Ctrl+X, then)",
    keys: [
      { k: "Ctrl+K", d: "Stop background subagents" },
      { k: "Ctrl+E", d: "External editor" },
      { k: "Ctrl+S", d: "Send queued messages now" },
      { k: "Enter", d: "Queue the message" },
      { k: "Ctrl+B", d: "Background the task" },
    ],
  },
  {
    group: "This window",
    keys: [
      { k: "F5", d: "Reload the page" },
      { k: "Ctrl+Shift+F5", d: "Reload, skipping the cache" },
      { k: "Shift+PageUp/Down", d: "Scroll the terminal" },
      { k: "Ctrl+Shift+F", d: "Find in the scrollback" },
      { k: "F6", d: "Leave the terminal for its toolbar; again for the next terminal (Shift+F6 goes back)" },
      { k: "Alt+1 to Alt+9", d: "Terminals view: go to that terminal" },
      { k: "Ctrl+Alt+arrows", d: "Terminals view: go to the terminal beside this one" },
      { k: "Alt+0", d: "Terminals view: make this terminal large, or small again" },
      { k: "Alt+Shift+Left/Right", d: "Terminals view: move this terminal one place in the grid" },
      { k: "Ctrl+Alt+PageUp/Down", d: "Terminals view: previous or next page of terminals" },
      { k: "Right click", d: "Copy, paste, search, send to the main chat" },
    ],
  },
];

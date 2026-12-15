import { CTRL_ENTER, SHIFT_ENTER } from "./keys";
import { usePref } from "./prefs";

/**
 * The phone's key bar: one row of keys a phone keyboard lacks, each sending the exact bytes a
 * terminal expects. Which keys and in what order is kept per device (`cc.phoneKeys`, a list of
 * ids) and edited under Settings, Phone keys. Unknown ids are dropped, so a list saved by a
 * newer page still loads.
 */
export type PhoneKey = {
  id: string;
  /** What the key cap shows: a short word, or an arrow drawn as an icon. */
  label: string;
  arrow?: "left" | "up" | "down" | "right";
  /** What it is, for the tooltip, screen readers and the editor. */
  title: string;
  data: string;
  tone?: "go" | "stop";
  /** Typed words rather than a key: drawn in the page font. */
  text?: boolean;
};

export const PHONE_KEYS: PhoneKey[] = [
  { id: "ctrl-b", label: "ctrl b", title: "Ctrl+B (send running work to the background)", data: "\x02" },
  { id: "ctrl-enter", label: "ctrl ⏎", title: "Ctrl+Enter (send queued messages now)", data: CTRL_ENTER },
  { id: "esc", label: "esc", title: "Escape (stop Claude, or close a dialog)", data: "\x1b" },
  { id: "tab", label: "tab", title: "Tab (accept a completion)", data: "\t" },
  { id: "shift-tab", label: "⇧tab", title: "Shift+Tab (cycle permission modes)", data: "\x1b[Z" },
  { id: "ctrl-c", label: "ctrl c", title: "Ctrl+C (interrupt)", data: "\x03", tone: "stop" },
  { id: "left", label: "←", arrow: "left", title: "Left", data: "\x1b[D" },
  { id: "up", label: "↑", arrow: "up", title: "Up", data: "\x1b[A" },
  { id: "down", label: "↓", arrow: "down", title: "Down", data: "\x1b[B" },
  { id: "right", label: "→", arrow: "right", title: "Right", data: "\x1b[C" },
  { id: "enter", label: "enter", title: "Enter", data: "\r", tone: "go" },
  // Not on the bar until added in Settings.
  { id: "shift-enter", label: "⇧⏎", title: "Shift+Enter (new line)", data: SHIFT_ENTER },
  { id: "1", label: "1", title: "1 (first choice)", data: "1" },
  { id: "2", label: "2", title: "2 (second choice)", data: "2" },
  { id: "3", label: "3", title: "3 (third choice)", data: "3" },
  { id: "slash", label: "/", title: "Slash (commands)", data: "/" },
  { id: "ctrl-o", label: "ctrl o", title: "Ctrl+O (transcript viewer)", data: "\x0f" },
  { id: "ctrl-r", label: "ctrl r", title: "Ctrl+R (search prompt history)", data: "\x12" },
  { id: "ctrl-l", label: "ctrl l", title: "Ctrl+L (redraw the screen)", data: "\x0c" },
  { id: "ctrl-t", label: "ctrl t", title: "Ctrl+T (task checklist)", data: "\x14" },
  { id: "ctrl-d", label: "ctrl d", title: "Ctrl+D (exit)", data: "\x04", tone: "stop" },
  { id: "page-up", label: "pg↑", title: "Page Up", data: "\x1b[5~" },
  { id: "page-down", label: "pg↓", title: "Page Down", data: "\x1b[6~" },
  { id: "say-continue", label: "continue", title: 'Types "continue"', data: "continue", text: true },
  { id: "say-where", label: "where we at?", title: 'Types "where we at?"', data: "where we at?", text: true },
  { id: "say-compact", label: "/compact", title: 'Types "/compact"', data: "/compact", text: true },
];

/** What the bar holds until it is changed: the owner's two first, then what every phone keyboard lacks. */
export const DEFAULT_PHONE_KEYS = ["ctrl-b", "ctrl-enter", "esc", "tab", "shift-tab", "ctrl-c", "left", "up", "down", "right", "enter"];

const BY_ID = new Map(PHONE_KEYS.map((k) => [k.id, k]));

/** The keys for a saved list of ids, in its order: known ids only, each once. Not a list, or an empty one, gives the defaults. */
export function resolveKeys(ids: unknown): PhoneKey[] {
  const list = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string" && BY_ID.has(x)))] : [];
  return (list.length ? list : DEFAULT_PHONE_KEYS).map((id) => BY_ID.get(id)!);
}

export const PHONE_KEYS_PREF = "cc.phoneKeys";
export function usePhoneKeys() {
  const [ids, setIds] = usePref<string[]>(PHONE_KEYS_PREF, DEFAULT_PHONE_KEYS);
  return [resolveKeys(ids), setIds] as const;
}

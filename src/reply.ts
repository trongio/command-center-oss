import type { Account } from "./config";
import { envFor, run } from "./claude";
import { HOME, command, endPty } from "./platform";
import { RAW_TAIL, ROWS } from "./preview";
import { type Dialog, MAX_WIDTH, dialogKey, dialogOf, mayAsk, oneKey, readScreen, screenKey, wordsChoice } from "./prompt";
import { renderScreen } from "./screen";

type Pty = { write(d: string): void; close(): void };
type Proc = { terminal?: Pty; kill(): void; exited: Promise<number> };

export type Answer = { key: string; question: string; label: string; /** screenKey() of the screen the person answered from. */ screen: string };

const busy = new Set<string>();

/** The last rows of the session's screen, and the whole of it. */
async function look(a: Account, id: string): Promise<{ lines: string[]; whole: string[] } | null> {
  const r = await run(a, ["logs", id], undefined, 8_000);
  if (r.code !== 0) return null;
  const raw = r.out.slice(-RAW_TAIL);
  return { lines: renderScreen(raw, ROWS), whole: renderScreen(raw, 200, 100_000) };
}

/**
 * The dialog on the session's screen, when it is the very one the person answered: the whole screen reads the
 * same, not only the question ("Do you want to proceed?" is the same for every command).
 */
async function stillAsking(a: Account, id: string, want: Answer, typed = false): Promise<Dialog | null> {
  const lines = (await look(a, id))?.lines;
  const d = lines && dialogOf(lines);
  if (!d || d.cut || screenKey(lines) !== want.screen) return null;
  const choice = d.prompt.options.find((o) => o.key === want.key);
  return choice && d.prompt.question === want.question && choice.label === want.label && (typed ? wordsChoice(choice) : oneKey(choice)) ? d : null;
}

/** Claude Code's input box is on screen, so typed text lands there. Anything else, read or not, may be a question. */
const atInput = (lines: string[] | null) => !!lines && readScreen(lines).inputBox;

const CHANGED = "The question on screen changed. Read it again, or open the terminal to answer it.";

/**
 * Both checks around an answer. `before` compares the whole screen. Reaching the session takes a moment, so `now`,
 * right before each key, reads it once more and compares the dialog, command included. Once the first key is
 * pressed the dialog may be gone or have a text field; only another question stops what follows.
 */
function guardFor(a: Account, id: string, want: Answer, typed: boolean) {
  let seen: Dialog | null = null;
  return {
    // As wide as the session is drawn now, so that reaching it does not wrap the command differently.
    cols: () => seen?.width,
    before: async () => ((seen = await stillAsking(a, id, want, typed)) ? null : CHANGED),
    now: async (sent: number) => {
      const at = await look(a, id);
      const d = at && dialogOf(at.lines);
      if (!at || !seen || d?.cut) return CHANGED;
      // A question that is there but cannot be read counts as another one.
      if (sent > 0) return (d ? d.prompt.question === seen.prompt.question && d.body === seen.body : !mayAsk(at.whole)) ? null : "The session asks something else now, so your words were not sent.";
      return d && dialogKey(d) === dialogKey(seen) ? null : CHANGED;
    },
  };
}

/**
 * Writes keys into a session through a short-lived `claude attach` on a PTY: wait until the
 * attached screen has drawn and gone quiet, write each chunk with a pause between, then close
 * the PTY (which detaches; the session keeps running). One writer per session at a time.
 * `before` runs first, under the lock, and `now` right before each key; returning a string cancels with that message.
 */
async function sendKeys(a: Account, id: string, chunks: string[], check: { before?: () => Promise<string | null>; now?: (sent: number) => Promise<string | null>; cols?: () => number | undefined } = {}): Promise<{ ok: true } | { ok: false; error: string }> {
  const lock = `${a.id}:${id}`;
  if (busy.has(lock)) return { ok: false, error: "Something is already being sent to this session." };
  busy.add(lock);
  let proc: Proc | undefined;
  try {
    const refused = await check.before?.();
    if (refused) return { ok: false, error: refused };
    let bytes = 0;
    let last = Date.now();
    proc = Bun.spawn(command(["claude", "attach", id], envFor(a).PATH), {
      cwd: HOME,
      env: { ...envFor(a), TERM: "xterm-256color", COLORTERM: "truecolor" },
      terminal: {
        cols: Math.min(MAX_WIDTH, Math.max(20, check.cols?.() ?? 120)),
        rows: 34,
        data(_t: unknown, d: Uint8Array) {
          bytes += d.length;
          last = Date.now();
        },
      },
    } as Parameters<typeof Bun.spawn>[1]) as unknown as Proc;
    let exited = false;
    void proc.exited.then(() => (exited = true));
    const drawn = async (quietMs: number, maxMs: number) => {
      const t0 = Date.now();
      while (Date.now() - t0 < maxMs && !exited) {
        if (bytes > 0 && Date.now() - last >= quietMs) return true;
        await Bun.sleep(40);
      }
      return false;
    };
    if (!(await drawn(400, 6_000)) || !proc.terminal) return { ok: false, error: "Could not reach the session. Open its terminal instead." };
    for (const [sent, chunk] of chunks.entries()) {
      const late = await check.now?.(sent);
      if (late) return { ok: false, error: late };
      proc.terminal.write(chunk);
      await Bun.sleep(250);
    }
    await Bun.sleep(150);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    endPty(proc);
    busy.delete(lock);
  }
}

/**
 * Answers a choice a session is showing by pressing its number key. The press happens only if
 * a fresh read of the screen still shows the exact question and choice the person clicked.
 */
export function reply(a: Account, id: string, want: Answer) {
  return sendKeys(a, id, [want.key], guardFor(a, id, want, false));
}

/**
 * Types text into a session's input box, as a bracketed paste so line breaks stay inside one
 * message, then presses Enter when `submit` is set. Control characters other than tab and
 * newline never reach the PTY (the route's schema rejects them). Sent only while the session shows its
 * input box: in a list of choices Enter would pick the highlighted one.
 */
export function sendText(a: Account, id: string, text: string, submit: boolean) {
  return sendKeys(a, id, [`\x1b[200~${text}\x1b[201~`, ...(submit ? ["\r"] : [])], { now: async () => (atInput((await look(a, id))?.whole ?? null) ? null : "The session is asking something, or its input box is not on screen. Look in its terminal first.") });
}

/**
 * Answers a question in the person's own words: presses the number of its "Type something" choice
 * (or "No, and tell Claude what to do differently"), types the text into the field that opens, and presses Enter. Only if a fresh read of the screen
 * still shows that question with that choice. The text is one line of printable characters (the
 * route's schema rejects the rest).
 */
export function replyTyped(a: Account, id: string, want: Answer, text: string) {
  return sendKeys(a, id, [want.key, text.replace(/\s+/g, " "), "\r"], guardFor(a, id, want, true));
}

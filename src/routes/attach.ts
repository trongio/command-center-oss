import { Hono } from "hono";
import { upgradeWebSocket } from "@hono/bun";
import type { WSContext } from "hono/ws";
import { z } from "zod";
import { loadConfig } from "../config";
import { envFor } from "../claude";
import { HOME, command, endPty } from "../platform";
import { DEMO, isStopping } from "../state";
import { demoTerminal, demoTick } from "../demo";
import { accountOr400 } from "../http";
import { safeId, v } from "../validate";
import { type Client, type Room, type Size, enter, leave, resize, room } from "../termsize";

type Pty = { write(d: string): void; resize(c: number, r: number): void; close(): void };
type Proc = { terminal?: Pty; kill(): void; exited: Promise<number> };

/** Text frames from the page: keystrokes and terminal size. PTY output goes back as binary frames. */
const frame = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), data: z.string().max(65_536) }),
  // `claim`: the page is the one in use (focused, shown, clicked or typed into), so its size should win (src/termsize.ts).
  z.object({ type: z.literal("resize"), cols: z.number().int().positive(), rows: z.number().int().positive(), claim: z.boolean().optional() }),
]);

export function parseFrame(raw: unknown) {
  if (typeof raw !== "string") return null;
  try {
    const r = frame.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const cap = (s: Size): Size => ({ cols: Math.min(s.cols, 400), rows: Math.min(s.rows, 200) });

/**
 * Live terminal: `claude attach <id>` on a server-side PTY (Bun.spawn's terminal option).
 * Closing the socket closes the PTY and kills the attach process, which detaches; the session keeps running.
 * Every page attached to one session shares its size; src/termsize.ts decides whose size it is (the one in use).
 * The attach starts once the page has said how big it is. In demo mode a canned transcript plays instead and
 * nothing is spawned; it is redrawn at the session's size the way a real one is.
 */
export const attach = new Hono().get(
  "/",
  v("query", z.object({ acct: safeId, id: safeId })),
  upgradeWebSocket((c) => {
    // Already checked against SAFE_ID by the validator above.
    const acct = c.req.query("acct") ?? "";
    const id = c.req.query("id") ?? "";
    const key = `${acct}:${id}`;
    // Joined when the attach starts (an empty room is dropped, so it is looked up then, not at upgrade).
    let r: Room = { owner: null, clients: new Set() };
    let proc: Proc | undefined;
    let sock: WSContext | undefined;
    let timers: ReturnType<typeof setTimeout>[] = [];
    let tick: ReturnType<typeof setInterval> | undefined;
    let nudge: ReturnType<typeof setTimeout> | undefined;
    let wait: ReturnType<typeof setTimeout> | undefined;
    let started = false;
    let closed = false;

    // Demo: the canned screen at a size; a new size redraws it whole.
    let drawn: Size | undefined;
    const draw = (s: Size) => {
      const ws = sock;
      if (!ws) return;
      const put = (chunk: string) => ws.readyState === 1 && ws.send(new TextEncoder().encode(chunk));
      const first = !drawn;
      if (drawn && s.cols === drawn.cols && s.rows === drawn.rows) return;
      drawn = s;
      timers.forEach(clearTimeout);
      timers = first ? demoTerminal(id, s.cols).map(([ms, chunk]) => setTimeout(() => put(chunk), ms)) : [setTimeout(() => put(demoTerminal(id, s.cols).map(([, chunk]) => chunk).join("")), 30)];
      // Working sessions keep their spinner row moving; nothing else ever changes.
      clearInterval(tick);
      let n = 0;
      tick = setInterval(() => {
        const frame = demoTick(id, s.cols, s.rows, ++n);
        if (frame) put(frame);
      }, 1000);
    };

    const client: Client & { draw: (s: Size) => void } = {
      applied: null,
      want: null,
      claimedAt: 0,
      draw,
      set(s, again) {
        // Demo: the session's size changed, so every page on it redraws.
        if (DEMO) return r.clients.forEach((o) => (o as typeof client).draw?.(cap(s)));
        const t = proc?.terminal;
        if (!t) return;
        const z = cap(s);
        clearTimeout(nudge);
        if (!again) return t.resize(z.cols, z.rows);
        // This PTY already has that size, so the kernel would not signal it: one row away and back.
        t.resize(z.cols, z.rows > 1 ? z.rows - 1 : z.rows + 1);
        nudge = setTimeout(() => proc?.terminal?.resize(z.cols, z.rows), 120);
      },
      tell(owner) {
        try {
          if (sock?.readyState === 1) sock.send(JSON.stringify({ type: "owner", owner }));
        } catch {}
      },
    };

    /** The first size arrived (or the wait ran out): start at the size the rule gives. */
    const start = (want: Size, claim: boolean) => {
      if (started || closed || !sock) return;
      started = true;
      clearTimeout(wait);
      r = room(key);
      const size = cap(enter(r, client, want, claim));
      if (DEMO) return r.owner === client ? client.set(size, false) : draw(size);
      const ws = sock;
      const a = accountOr400(loadConfig(), acct);
      proc = Bun.spawn(command(["claude", "attach", id], envFor(a).PATH), {
        cwd: HOME,
        env: { ...envFor(a), TERM: "xterm-256color", COLORTERM: "truecolor" },
        terminal: {
          cols: size.cols,
          rows: size.rows,
          data(_t: unknown, d: Uint8Array<ArrayBuffer>) {
            ws.send(d);
          },
        },
      } as Parameters<typeof Bun.spawn>[1]) as unknown as Proc;
      proc.exited.then(async (code) => {
        // The process can die a moment before this server hears its own stop signal: wait, then look.
        await Bun.sleep(250);
        if (isStopping()) return;
        try {
          ws.send(JSON.stringify({ type: "exit", code }));
          ws.close();
        } catch {}
      });
    };

    return {
      onOpen(_e, ws: WSContext) {
        sock = ws;
        // The page sends its size as soon as it is open; a page that never does gets the session's size.
        wait = setTimeout(() => start(room(key, true).owner?.applied ?? { cols: 120, rows: 34 }, false), 600);
      },
      onMessage(e) {
        const m = parseFrame(e.data);
        if (!m) return;
        if (m.type === "resize") {
          const want = { cols: m.cols, rows: m.rows };
          if (!started) return start(want, !!m.claim);
          return resize(r, client, want, !!m.claim);
        }
        if (!DEMO) proc?.terminal?.write(m.data);
      },
      onClose() {
        closed = true;
        clearTimeout(wait);
        clearTimeout(nudge);
        timers.forEach(clearTimeout);
        clearInterval(tick);
        if (started) leave(r, client, key);
        endPty(proc);
      },
    };
  }),
);

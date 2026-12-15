import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type Account, accountHome } from "./config";
import { SAFE_ID } from "./security";

/**
 * Per-session status snapshots. The account's status line script receives Claude Code's status
 * JSON on every render and, besides printing the line, writes
 * `<account dir>/session-status/<session id>.json` (see docs/STATUSLINE.md). This module reads
 * those files and nothing else in the account dir: one small JSON per listed session.
 */
export type StatusLine = {
  model: string | null;
  /** Context window used, 0 to 100. */
  ctxPct: number | null;
  /** Session cost so far in US dollars. */
  cost: number | null;
  branch: string | null;
  /** When the status line last rendered, ms since the epoch. */
  updatedAt: number;
};

const text = z.string().max(120).nullable().optional();
const snapshot = z.object({
  model: text,
  ctxPct: z.number().min(0).max(100).nullable().optional(),
  cost: z.number().min(0).max(1_000_000).nullable().optional(),
  branch: text,
  updatedAt: z.number().positive(),
});

const MAX_BYTES = 4096;
// Printable text only: these strings end up in the page and in title attributes.
const clean = (s: string | null | undefined) => s?.replace(/[\x00-\x1f\x7f-\x9f]/g, "").trim() || null;

export function readStatusLine(a: Account, sessionId: string | undefined): StatusLine | undefined {
  if (!sessionId || !SAFE_ID.test(sessionId)) return undefined;
  let fd: number | undefined;
  try {
    fd = openSync(join(accountHome(a), "session-status", `${sessionId}.json`), "r");
    if (!fstatSync(fd).isFile()) return undefined;
    const buf = Buffer.alloc(MAX_BYTES + 1);
    const n = readSync(fd, buf, 0, buf.length, 0);
    if (n > MAX_BYTES) return undefined;
    const p = snapshot.safeParse(JSON.parse(buf.toString("utf8", 0, n)));
    if (!p.success) return undefined;
    const d = p.data;
    return { model: clean(d.model), ctxPct: d.ctxPct ?? null, cost: d.cost ?? null, branch: clean(d.branch), updatedAt: Math.round(d.updatedAt * 1000) };
  } catch {
    return undefined; // no snapshot yet, or one being replaced
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

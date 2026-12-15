import { Hono } from "hono";
import { upgradeWebSocket } from "@hono/bun";
import type { WSContext } from "hono/ws";
import { z } from "zod";
import { loadConfig } from "../config";
import { dropFromChild } from "../claude";
import { WIN, endPty, plainEnv, powershellEnv, shellCommand } from "../platform";
import { DEMO, isStopping } from "../state";
import { fail } from "../http";
import { safeId, v } from "../validate";
import { parseFrame } from "./attach";

type Pty = { write(d: string): void; resize(c: number, r: number): void; close(): void };
type Proc = { terminal?: Pty; kill(): void; exited: Promise<number> };

/** Shells open right now. The server has to stay up for them, so an update waits (src/update.ts). */
let open = 0;
export const openShells = () => open;

/** The shell's environment: the server's, without the Claude Code variables a session would inherit. */
function shellEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, val] of Object.entries(WIN ? powershellEnv() : plainEnv())) if (!dropFromChild(k)) env[k] = val;
  return { ...env, TERM: "xterm-256color", COLORTERM: "truecolor" };
}

/**
 * A plain shell in a project's folder: `bash -l` (PowerShell on Windows) on a server-side PTY, for running a command a
 * session printed without going through Claude. Only configured repos, and the folder comes
 * from the config, never from the request. Closing the socket ends the shell.
 * In demo mode nothing is spawned: the socket shows a prompt and echoes what is typed.
 */
export const shell = new Hono().get(
  "/",
  v("query", z.object({ repo: safeId })),
  upgradeWebSocket((c) => {
    const name = c.req.query("repo") ?? "";
    // Looked up before the upgrade, so an unknown repo is a 404 and not an open socket.
    const repo = DEMO ? null : (loadConfig().repos.find((r) => r.name === name) ?? fail("unknown repo", 404));
    let proc: Proc | undefined;
    let counted = false;
    return {
      onOpen(_e, ws: WSContext) {
        if (DEMO) {
          ws.send(new TextEncoder().encode(`\x1b[2mDemo mode: this shell runs nothing.\x1b[0m\r\n\x1b[32mdev\x1b[0m:\x1b[34m~/code/${name}\x1b[0m$ `));
          return;
        }
        counted = true;
        open++;
        proc = Bun.spawn(shellCommand(), {
          cwd: repo!.path,
          env: shellEnv(),
          terminal: {
            cols: 120,
            rows: 34,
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
      },
      onMessage(e, ws) {
        const m = parseFrame(e.data);
        if (!m) return;
        if (DEMO) {
          // Echo printable keys so a pre-typed command shows; Enter prints a new prompt and runs nothing.
          if (m.type === "input") ws.send(new TextEncoder().encode(m.data.replace(/\x1b\[20[01]~/g, "").replace(/\r/g, "\r\n\x1b[2m(demo: not run)\x1b[0m\r\n$ ").replace(/[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/g, "")));
          return;
        }
        if (!proc?.terminal) return;
        if (m.type === "input") proc.terminal.write(m.data);
        else proc.terminal.resize(Math.min(m.cols, 400), Math.min(m.rows, 200));
      },
      onClose() {
        if (counted) (counted = false), open--;
        endPty(proc);
      },
    };
  }),
);

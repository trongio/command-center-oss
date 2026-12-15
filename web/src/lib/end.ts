import type { LiveProcess } from "../../../src/types";

/**
 * What stopping a session asks and does, worked out from its process as it stands now (never from the
 * cached card). Pure, so the confirm flow is tested without a page.
 */
export type Ask = { title: string; body: string; action: string; danger: true };
export type EndPlan =
  /** Not allowed from here: say why. */
  | { step: "blocked"; message: string }
  /** No process left. A background session can be removed from the list; anything else drops off by itself. */
  | { step: "gone"; message: string; remove: Ask | null }
  /** Running: ask, then stop. */
  | { step: "confirm"; ask: Ask };

export function endPlan(name: string, live: LiveProcess, hasId: boolean): EndPlan {
  if (live.blocked) return { step: "blocked", message: live.blocked };
  if (!live.listed) return { step: "gone", message: `${name} is no longer listed.`, remove: null };
  if (!live.alive)
    return {
      step: "gone",
      message: `${name} has no running process.`,
      remove: live.kind === "background" && hasId ? { title: `Remove ${name}?`, body: `${name} has no running process. It disappears from the list, and its logs go with it.`, action: "Remove", danger: true } : null,
    };
  const pid = live.pid ? ` (process ${live.pid})` : "";
  const body =
    live.via === "remote-control"
      ? `This ends the session${pid} that Remote Control started for ${live.rcHost ?? "this project"}. Remote Control and its other sessions keep running. The conversation is kept.`
      : live.via === "terminal"
        ? `This ends Claude${pid} in its terminal window. The window itself stays open. The conversation is kept.`
        : `The session${pid} ends now. Its conversation is kept, and you can start it again later from its row.`;
  return { step: "confirm", ask: { title: `Stop ${name}?`, body, action: "Stop session", danger: true } };
}

/** Offered only after a stop did not end the process. */
export function forceAsk(name: string, pid: number | null): Ask {
  return {
    title: `${name} is still running`,
    body: `It did not end after the stop. Force kill ends ${pid ? `process ${pid}` : "it"} at once, without letting it save or clean up. The conversation so far is kept.`,
    action: "Force kill",
    danger: true,
  };
}

/** Turning off a project's Remote Control host ends every session it started. */
export function rcStopAsk(repo: string, count: number): Ask {
  const others = count > 1 ? `all ${count} sessions` : "the session";
  return {
    title: `Stop Remote Control for ${repo}?`,
    body: `This ends ${others} it started and switches Remote Control off for ${repo}, so the Claude app can no longer start sessions there. Switch it on again in Settings.`,
    action: "Stop Remote Control",
    danger: true,
  };
}

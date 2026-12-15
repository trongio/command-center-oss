import { host } from "./host";
import { useEffect, useRef, useState } from "react";
import type { HookEvent, Preview, State } from "../../../src/types";
import { setAllPreviews, setPreview } from "./preview";

export type Conn = "connecting" | "live" | "reconnecting" | "signed-out";

/** Told to every terminal when the live stream is back, so a dropped terminal re-attaches at once instead of waiting out its pause. */
export const BACK_EVENT = "cc-back";
/** No event for this long (the server pings every 8 s) means the stream is dead, whatever its readyState says. */
const SILENT_MS = 20_000;

/**
 * Live state over SSE (/events). The stream is reopened here, not left to EventSource: after an
 * error (with a growing pause, at most 10 s), when nothing arrived for 20 s (a phone that slept
 * or changed network keeps a stream that looks open and is dead), and at once when the page is
 * shown again or the network comes back. After an error /api/state is probed once, so a 401
 * shows the sign-in screen instead of retrying forever. A `hello` with a new build means the
 * server restarted with a newer page: a phone loads it when nobody is looking, and otherwise it is offered.
 */
export function useLive(onNewBuild?: (reload: () => void) => void) {
  const [state, setState] = useState<State | null>(null);
  const [conn, setConn] = useState<Conn>("connecting");
  const [hooks, setHooks] = useState<HookEvent[]>([]);
  const esRef = useRef<EventSource | null>(null);
  const newBuild = useRef(onNewBuild);
  newBuild.current = onNewBuild;

  useEffect(() => {
    let lost: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let signedOut = false;
    let tries = 0;
    let heard = Date.now();
    let build: string | null = null;
    let stale = false;
    let down = false;
    const reload = () => location.reload();
    const open = () => {
      if (closed || signedOut) return;
      clearTimeout(retry);
      esRef.current?.close();
      const es = new EventSource("/events");
      esRef.current = es;
      heard = Date.now();
      const on = (kind: string, fn: (data: string) => void) =>
        es.addEventListener(kind, (e) => {
          heard = Date.now();
          fn((e as MessageEvent).data);
        });
      on("ping", () => {});
      on("hello", (d) => {
        const h = JSON.parse(d) as { boot: number; build: string };
        if (build === null) build = h.build;
        else if (h.build && h.build !== build && !stale) {
          // The page on screen is older than the server's. Load the new one now if nobody is looking, else offer it.
          stale = true;
          // Only a phone reloads unasked: a desktop page may hold plain shells, which live only as long as the page.
          if (document.hidden && window.matchMedia("(pointer: coarse)").matches) reload();
          else newBuild.current?.(reload);
        }
      });
      on("state", (d) => {
        clearTimeout(lost);
        tries = 0;
        const next = JSON.parse(d) as State;
        host.windows = next.windows;
        setState(next);
        setConn("live");
        if (down) window.dispatchEvent(new Event(BACK_EVENT));
        down = false;
      });
      on("hook", (d) => {
        const ev = JSON.parse(d) as HookEvent;
        setHooks((h) => [...h.slice(-49), ev]);
      });
      on("previews", (d) => setAllPreviews(JSON.parse(d) as Record<string, Preview>));
      on("preview", (d) => {
        const { key, ...p } = JSON.parse(d) as Preview & { key: string };
        setPreview(key, p);
      });
      es.onerror = () => {
        if (esRef.current !== es) return;
        es.close();
        down = true;
        clearTimeout(lost);
        lost = setTimeout(() => !closed && setConn((c) => (c === "signed-out" ? c : "reconnecting")), tries ? 0 : 1500);
        clearTimeout(retry);
        retry = setTimeout(open, Math.min(10_000, 1000 * 2 ** tries++));
        fetch("/api/state", { credentials: "same-origin" })
          .then((r) => {
            if (r.status !== 401) return;
            signedOut = true;
            clearTimeout(retry);
            setConn("signed-out");
          })
          .catch(() => {});
      };
    };
    open();
    // A stream that went quiet is dead: say so and open a new one.
    const watch = setInterval(() => {
      if (closed || signedOut || document.hidden || Date.now() - heard < SILENT_MS) return;
      down = true;
      setConn((c) => (c === "signed-out" ? c : "reconnecting"));
      open();
    }, 5000);
    // A phone that slept or changed network: do not wait for the pause or the watchdog.
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      if (stale && window.matchMedia("(pointer: coarse)").matches) return reload();
      if (esRef.current?.readyState !== EventSource.OPEN || Date.now() - heard > 12_000) open();
    };
    const online = () => open();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", online);
    return () => {
      closed = true;
      clearTimeout(lost);
      clearTimeout(retry);
      clearInterval(watch);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", online);
      esRef.current?.close();
    };
  }, []);

  return { state, conn, hooks };
}

/** Re-renders every `ms` so ages and countdowns stay current. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(h);
  }, [ms]);
  return now;
}

export function useMedia(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setMatch(m.matches);
    m.addEventListener("change", on);
    on();
    return () => m.removeEventListener("change", on);
  }, [query]);
  return match;
}

import { useEffect, useState } from "react";
import { FitColumn, FitList } from "../components/FitList";
import { Icon, IconButton, SectionHead, cx } from "../components/ui";
import { usePref } from "../lib/prefs";
import { useApp } from "../lib/ctx";
import { ago, lastPart, sessionKey } from "../lib/format";
import { liveActivity, tallyOf } from "../lib/status";
import { useNow } from "../lib/live";
import { LiveStatus } from "./Chrome";
import { NeedCard } from "./NeedsYou";
import { SessionRow } from "./Sessions";
import { UsagePanel } from "./Usage";

/**
 * How much the overview is enlarged, and whether the window is taller than wide. A wide screen is laid out
 * 1500 units across, a tall one 900. `small` is a window too small to hold it all (a phone, either way up):
 * there it is one column at normal size that scrolls, with every item shown.
 */
function useWallFit() {
  const read = () => {
    const w = window.innerWidth, h = window.innerHeight;
    const tall = h > w * 1.1;
    const small = w < 700 || h < 560;
    return { tall, small, scale: small ? 1 : Math.max(1, Math.min(3, tall ? w / 900 : Math.min(w / 1500, h / 840))) };
  };
  const [fit, setFit] = useState(read);
  useEffect(() => {
    const on = () => setFit(read());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return fit;
}

/**
 * #/wall: what needs you, what is running and how much room each account has, on one screen with
 * nothing to scroll. It grows with the window so it reads from across the room; a list that is too
 * long for its share of the screen ends in "+N more".
 */
export function WallView() {
  const { st } = useApp();
  const now = useNow(1000);
  const t = tallyOf(st);
  const working = t.working;
  const activity = liveActivity(st.events, st.sessions).reverse().slice(0, 8);
  const [dim, setDim] = usePref("cc.wallDim", false);
  const { scale, tall, small } = useWallFit();
  const stacked = tall || small;
  const waiting = t.waiting;
  const tight = st.usage.filter((u) => (u.sevenDay ?? 0) >= 85 || (u.fiveHour ?? 0) >= 85).length;
  const big = (n: number, label: string, tone: string) => (
    <div className={cx("flex min-w-0 flex-1 gap-x-3 rounded-2xl border border-line bg-surface py-3", small ? "px-3.5" : "px-5", stacked ? "flex-col gap-y-1" : "items-baseline")}>
      <span className={cx("font-semibold leading-none tracking-[-0.03em] tabular", small ? "text-[40px]" : tall ? "text-[56px]" : "text-[44px]", n > 0 ? tone : "text-faint")}>{n}</span>
      <span className={cx("font-medium text-muted", small ? "text-[14px] leading-tight" : tall ? "text-[17px] leading-tight" : "truncate text-[17px]")}>{label}</span>
    </div>
  );
  const needs = (
    <section className="flex shrink-0 flex-col gap-2" aria-label="Waiting for you">
      <SectionHead title="Waiting for you" count={waiting.length} className="shrink-0" />
      {waiting.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-5 text-[15px] text-muted">Nothing is waiting for you.</div>
      ) : (
        <FitList className="flex flex-col gap-3" what="more waiting">
          {waiting.map((s) => (
            <NeedCard key={sessionKey(s)} s={s} big={!small} wall />
          ))}
        </FitList>
      )}
    </section>
  );
  const work = (
    <section className="flex shrink-0 flex-col gap-2" aria-label="Working now">
      <SectionHead title="Working now" count={working.length} className="shrink-0" />
      {working.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-5 text-[15px] text-muted">Nothing is running.</div>
      ) : (
        <FitList className="divide-y divide-line rounded-2xl border border-line bg-surface" what="more working">
          {working.map((s) => (
            <SessionRow key={sessionKey(s)} s={s} showRepo />
          ))}
        </FitList>
      )}
    </section>
  );
  const usage = (
    <section className="flex shrink-0 flex-col gap-2">
      <SectionHead title="Usage" />
      <UsagePanel big={!small} className={tall && !small && st.usage.length > 1 ? "grid-cols-2" : undefined} />
    </section>
  );
  const recent = (
    <section className="flex shrink-0 flex-col gap-2" aria-label="Activity">
      <SectionHead title="Activity" className="shrink-0" />
      {activity.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-5 text-[15px] text-muted">What sessions start, finish and ask shows up here.</div>
      ) : (
        <FitList className="divide-y divide-line rounded-2xl border border-line bg-surface" what="earlier">
          {activity.map((e) => (
            <div key={`${e.at}-${e.sessionId}-${e.event}`} className="flex min-h-12 items-center gap-3 px-4 py-2 text-[15px]">
              <span className="w-10 shrink-0 text-muted tabular">{ago(e.at, now)}</span>
              <span className="shrink-0 font-mono text-[14px]">{(e.cwd && lastPart(e.cwd)) || e.account}</span>
              <span className="truncate text-muted">{e.message ?? e.event}</span>
            </div>
          ))}
        </FitList>
      )}
    </section>
  );
  return (
    <main
      id="main"
      tabIndex={-1}
      className={cx("wall flex flex-col gap-5 bg-bg pb-6 text-fg outline-none pt-[max(20px,env(safe-area-inset-top))]", small ? "min-h-dvh px-4" : "overflow-hidden px-5 sm:px-8", dim && "wall-dim")}
      style={small ? undefined : { zoom: scale, height: `${100 / scale}dvh` }}
    >
      <header className="flex shrink-0 items-center gap-3">
        <Mark />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold tracking-[-0.01em]">
            {small ? "Overview" : "Command Center"} <span className="sr-only">{small ? "of Command Center" : "big-screen overview"}</span>
          </h1>
          <div className="text-[15px] text-muted tabular">{new Date(now).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</div>
        </div>
        <IconButton icon="moon" label={dim ? "Full brightness" : "Dim for the night"} aria-pressed={dim} className={dim ? "text-accent" : ""} onClick={() => setDim(!dim)} />
        {!small && <IconButton icon="expand" label="Full screen" onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void document.documentElement.requestFullscreen().catch(() => {}))} />}
        <LiveStatus compact={small} />
        <a href="#/sessions" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium text-muted hover:bg-raised hover:text-fg">
          <Icon name="arrow-left" /> <span className={stacked ? "sr-only" : undefined}>Back to Command Center</span>
        </a>
      </header>
      <div className="flex shrink-0 gap-3">
        {big(waiting.length, "waiting for you", "text-signal")}
        {big(working.length, "working", "text-work")}
        {big(tight, tight === 1 ? "account near its limit" : "accounts near their limit", "text-fail")}
      </div>
      {small ? (
        // A phone: nothing is left out to make it fit. The page scrolls.
        <div className="flex flex-col gap-6">
          {needs}
          {work}
          {usage}
          {recent}
        </div>
      ) : tall ? (
        <FitColumn className="flex-1" gap="gap-6" spread>
          {needs}
          {work}
          {usage}
          {recent}
        </FitColumn>
      ) : (
        // The names of what is working need the width more than the usage meters do.
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.25fr)_minmax(0,1.2fr)_minmax(0,0.72fr)] grid-rows-[minmax(0,1fr)] gap-7">
          <FitColumn>{needs}</FitColumn>
          <FitColumn>{work}</FitColumn>
          <FitColumn gap="gap-6">
            {usage}
            {recent}
          </FitColumn>
        </div>
      )}
    </main>
  );
}

/** The Command Center mark (docs/logo/command-center.svg): two nested arcs, sessions around one hub. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className ?? "size-9 shrink-0"} aria-hidden>
      <rect width="64" height="64" rx="14" fill="#0f1726" />
      <g fill="none" strokeWidth="5" strokeLinecap="round">
        <path d="M48.09 18.5A21 21 0 1 0 48.09 45.5" stroke="#7c9bff" />
        <path d="M40.13 23.87A11.5 11.5 0 1 0 40.13 40.13" stroke="#e4e9f2" />
      </g>
      <circle cx="32" cy="32" r="4.5" fill="#f4b43c" />
    </svg>
  );
}

import type { Session } from "../../../src/types";
import { useApp } from "../lib/ctx";
import { ago, until } from "../lib/format";
import { useNow } from "../lib/live";
import { Icon, cx } from "./ui";

/** A status line older than this is shown dimmed: it only updates while the session renders. */
const STALE_MS = 5 * 60_000;

const ctxLevel = (v: number) => (v > 90 ? "fail" : v > 70 ? "signal" : "ok");
const money = (v: number) => `$${v.toFixed(2)}`;

/** Context window meter: quiet until it matters, amber past 70%, red past 90%. */
function Ctx({ value, term }: { value: number; term?: boolean }) {
  const level = ctxLevel(value);
  const ink = level === "fail" ? (term ? "text-[var(--ansi-1)]" : "text-fail") : level === "signal" ? (term ? "text-[var(--ansi-3)]" : "text-signal") : "";
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1.5 tabular", ink, level !== "ok" && "font-semibold")} title={`Claude has used ${Math.round(value)}% of the room it has for this conversation`}>
      <span>Memory</span>
      <span className={cx("relative h-1 w-7 overflow-hidden rounded-full", term ? "bg-[var(--term-line)]" : "bg-line-strong/70")} role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} aria-label="Memory used">
        <span className="absolute inset-y-0 left-0 rounded-full bg-current" style={{ width: `${Math.max(6, Math.min(100, value))}%`, opacity: level === "ok" ? 0.55 : 1 }} />
      </span>
      <span>{Math.round(value)}%</span>
    </span>
  );
}

/**
 * What the session's own status line last reported: model, context, cost and branch.
 * `card` is the short form for lists; `bar` adds weekly usage, the repo and the snapshot's age
 * for the terminal toolbar. Renders nothing when the account's script writes no snapshots.
 */
export function SessionStatus({ s, variant = "card", className }: { s: Session; variant?: "card" | "bar"; className?: string }) {
  const { st } = useApp();
  const now = useNow(15_000);
  const l = s.line;
  if (!l) return null;
  const age = now - l.updatedAt;
  const stale = age > STALE_MS;
  const when = `Status line from ${ago(l.updatedAt, now)} ago`;
  if (variant === "card")
    return (
      <div className={cx("flex min-w-0 items-center gap-x-3 overflow-hidden whitespace-nowrap text-xs text-muted", className)} title={stale ? `${when}. It updates while the session is drawing.` : when}>
        {l.model && <span className={cx("shrink-0 rounded-[5px] bg-raised px-1.5 font-medium leading-[18px]", stale ? "text-muted" : "text-fg")}>{l.model}</span>}
        {l.ctxPct != null && <Ctx value={l.ctxPct} />}
        {l.cost != null && <span className="shrink-0 tabular">{money(l.cost)}</span>}
        {l.branch && (
          <span className="inline-flex min-w-0 items-center gap-1 font-mono text-[11.5px]">
            <Icon name="code-branch" className="text-[10px] text-faint" />
            <span className="truncate">{l.branch}</span>
          </span>
        )}
        {stale && <span className="shrink-0 italic tabular">as of {ago(l.updatedAt, now)} ago</span>}
      </div>
    );
  const week = st.usage.find((u) => u.account === s.account)?.sevenDay;
  // Whole fields or nothing: the row is one line high and wraps, so a field that does not fit drops out
  // complete instead of being cut through a number. The order is what stays longest: memory, cost, week,
  // model, branch, running time, and last the age of the snapshot.
  const field = "inline-flex h-[18px] shrink-0 items-center gap-x-2 whitespace-nowrap";
  const sep = (
    <span className="opacity-40" aria-hidden>
      |
    </span>
  );
  return (
    <div className={cx("flex h-[18px] min-w-0 flex-wrap items-center gap-x-2 overflow-hidden font-mono text-[11.5px] leading-[18px] text-[var(--term-muted)]", className)} title={when}>
      {/* Nothing wide: it holds the first line, so even the first field wraps away whole when the row is too narrow for it. */}
      <span className="-mr-2 h-[18px] w-0 shrink-0" aria-hidden />
      {l.ctxPct != null && (
        <span className={field}>
          <Ctx value={l.ctxPct} term />
        </span>
      )}
      {l.cost != null && (
        <span className={cx(field, "tabular")}>
          {l.ctxPct != null && sep}
          {money(l.cost)}
        </span>
      )}
      {week != null && (
        <span className={cx(field, "tabular")} title="How much of this week this account has used">
          {sep}
          Week {Math.round(week)}%
        </span>
      )}
      {l.model && (
        <span className={field}>
          {sep}
          <span className={cx("font-medium", !stale && "text-[var(--term-fg)]")}>{l.model}</span>
        </span>
      )}
      {l.branch && (
        <span className={cx(field, "max-w-[22ch]")}>
          {sep}
          <span className="truncate">{l.branch}</span>
        </span>
      )}
      {s.pid && now - s.startedAt > 30 * 60_000 && (
        <span className={cx(field, "tabular")} title="How long this session has been running">
          {sep}
          up {until((now + (now - s.startedAt)) / 1000, now)}
        </span>
      )}
      <span className={cx(field, "tabular", stale && "italic")} title={`${when}. It updates while the session is drawing.`}>
        {sep}
        {ago(l.updatedAt, now)} ago
      </span>
    </div>
  );
}

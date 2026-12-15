import type { Forecast, Usage as UsageT } from "../../../src/types";
import { Icon, cx } from "../components/ui";
import { useApp } from "../lib/ctx";
import { accountColor, ago, until } from "../lib/format";
import { useNow } from "../lib/live";
import { type Limit, firstOut, forecastWords, limitsOf, usageOld } from "../lib/usage";

const level = (v: number) => (v >= 85 ? "bg-fail" : v >= 60 ? "bg-signal" : "bg-done");

/**
 * "runs out ~14:00" beside the percentage of `limit`, only when it would be used up before its reset. Of two
 * such limits the first to run out is the one to show: beside another limit it is left out, or named with `any`.
 */
export function RunsOut({ u, limit, any, now, className }: { u: UsageT; limit: Limit["id"]; any?: boolean; now: number; className?: string }) {
  const out = firstOut(u, now);
  if (!out || (out.id !== limit && !any)) return null;
  return (
    <span className={cx("whitespace-nowrap font-medium tabular", out.words === "used up" ? "text-fail" : "text-signal", className)}>
      <Icon name="triangle-exclamation" className="mr-1 text-[10px]" />
      {out.id !== limit && (out.id === "fiveHour" ? "5 hours: " : "Week: ")}
      {out.words}
    </span>
  );
}

function Meter({ label, value, resetsAt, forecast, now, big }: { label: string; value: number; resetsAt: number | null; forecast: Forecast | null; now: number; big?: boolean }) {
  const words = forecastWords(forecast, now);
  const warn = forecast?.kind === "runsOut" || forecast?.kind === "out";
  const left = until(resetsAt, now);
  return (
    <div className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-x-3 gap-y-1">
      <span className="text-sm font-medium text-muted">{label}</span>
      <div className={cx("relative overflow-hidden rounded-full bg-raised", big ? "h-3" : "h-2")} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} usage`}>
        <div className={cx("absolute inset-y-0 left-0 rounded-full transition-[width] duration-700", level(value))} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
      <span className={cx("text-right font-semibold tabular", big ? "w-14 text-xl" : "w-11 text-[15px]")}>{Math.round(value)}%</span>
      <span />
      <span className="col-span-2 text-xs text-faint tabular">{left ? (left === "now" ? "Has reset" : `Resets in ${left}`) : "Reset time unknown"}</span>
      {words && (
        <>
          <span />
          <span className={cx("col-span-2 text-xs tabular", forecast?.kind === "out" ? "font-medium text-fail" : warn ? "font-medium text-signal" : "text-faint")} title="An estimate from how fast this limit was used over the last hour (5 hours) or the last day (week)">
            {warn && <Icon name="triangle-exclamation" className="mr-1.5 text-[11px]" />}
            {words}
          </span>
        </>
      )}
    </div>
  );
}

function AccountUsage({ u, big }: { u: UsageT; big?: boolean }) {
  const { st } = useApp();
  const now = useNow(30_000);
  const a = st.accounts.find((x) => x.id === u.account);
  const color = accountColor(st, u.account);
  const err = st.errors[u.account];
  const limits = limitsOf(u);
  const old = usageOld(u, now);
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4">
      <div className="flex min-w-0 items-center gap-2">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className={cx("truncate font-semibold", big ? "text-lg" : "text-[15px]")}>{a?.label ?? u.account}</span>
        <span className="flex-1" />
        {err ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-fail" title={err}>
            <Icon name="triangle-exclamation" className="text-[11px]" /> Not listing
          </span>
        ) : (
          limits.length > 0 && !old && u.updatedAt && <span className="truncate text-xs text-faint tabular">{ago(u.updatedAt * 1000, now)} ago</span>
        )}
      </div>
      {/* Only the limits this account has: one it does not report is not there, rather than empty. */}
      {limits.map((l) => (
        <Meter key={l.id} label={l.label} value={l.used} resetsAt={l.resetsAt} forecast={l.forecast} now={now} big={big} />
      ))}
      {limits.length === 0 && <p className="text-sm text-muted">No data from this account yet. It shows once a session on it has run.</p>}
      {old && (
        <p className="flex items-center gap-1.5 text-xs text-muted tabular">
          <Icon name="clock" className="text-[11px]" />
          {u.updatedAt ? `Old numbers, last updated ${ago(u.updatedAt * 1000, now)} ago` : "Old numbers"}
        </p>
      )}
    </div>
  );
}

export function UsagePanel({ big, className }: { big?: boolean; className?: string }) {
  const { st } = useApp();
  return (
    <div className={cx("grid gap-3", className)}>
      {st.usage.map((u) => (
        <AccountUsage key={u.account} u={u} big={big} />
      ))}
    </div>
  );
}

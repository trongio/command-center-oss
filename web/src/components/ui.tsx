import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { IconName } from "../icon-names";
import type { Phase } from "../lib/format";
import { phaseLabel } from "../lib/format";
import { copyText } from "../lib/clipboard";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

type IconStyle = "solid" | "regular" | "brands";
/** The icons used here that Font Awesome Free also has as an outline; every other one is drawn solid. */
const OUTLINED = new Set<IconName>(["bell", "circle", "clock", "copy", "folder", "keyboard", "window-restore", "file-lines"]);

/** A Font Awesome Free glyph. Names are checked against web/src/icon-names.ts, and that list against the package by its test. */
export function Icon({ name, style = "solid", className, spin, label }: { name: IconName; style?: IconStyle; className?: string; spin?: boolean; label?: string }) {
  return (
    <i
      className={cx(`fa-${style === "regular" && !OUTLINED.has(name) ? "solid" : style} fa-${name}`, spin && "animate-spin", className)}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
    />
  );
}

export type Variant = "primary" | "signal" | "ghost" | "quiet" | "danger" | "outline";
const variants: Record<Variant, string> = {
  primary: "bg-accent text-accent-ink hover:brightness-110 active:brightness-95",
  signal: "bg-signal text-signal-ink hover:brightness-105 active:brightness-95 font-semibold",
  outline: "border border-line-strong bg-surface-2 text-fg hover:border-accent hover:text-fg",
  ghost: "text-muted hover:bg-raised hover:text-fg",
  quiet: "bg-raised text-fg hover:bg-line-strong/60",
  danger: "border border-fail/40 text-fail hover:bg-fail-soft",
};

export function Button({
  variant = "outline",
  icon,
  iconStyle,
  busy,
  size = "md",
  className,
  children,
  ...rest
}: ComponentProps<"button"> & { variant?: Variant; icon?: IconName; iconStyle?: IconStyle; busy?: boolean; size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: "min-h-9 px-3 text-sm gap-1.5 rounded-lg", md: "min-h-11 px-4 text-[15px] gap-2 rounded-lg", lg: "min-h-12 px-5 text-base gap-2.5 rounded-xl" };
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={cx(
        "inline-flex select-none items-center justify-center whitespace-nowrap font-medium transition-[filter,background-color,border-color,color] disabled:opacity-50",
        sizes[size],
        variants[variant],
        className,
      )}
    >
      {busy ? <Icon name="circle-notch" spin /> : icon ? <Icon name={icon} style={iconStyle} /> : null}
      {children}
    </button>
  );
}

/** Square icon-only button with a 44px touch target. `struck` draws a line through the icon (alerts muted). */
export function IconButton({ icon, label, className, iconStyle, badge, struck, ...rest }: ComponentProps<"button"> & { icon: IconName; label: string; iconStyle?: IconStyle; badge?: number; struck?: boolean }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx("relative inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-raised hover:text-fg disabled:opacity-40", className)}
    >
      <Icon name={icon} style={iconStyle} className="text-[17px]" />
      {struck && <span aria-hidden className="icon-strike" />}
      {!!badge && (
        <span className="absolute right-1 top-1 grid min-w-[18px] place-items-center rounded-full bg-signal px-1 text-[11px] font-semibold leading-[18px] text-signal-ink tabular">{badge}</span>
      )}
    </button>
  );
}

const phaseStyle: Record<Phase, { icon: IconName; cls: string; spin?: boolean }> = {
  needs: { icon: "hand", cls: "text-signal bg-signal-soft border-signal-line" },
  working: { icon: "circle-notch", cls: "text-work bg-work/10 border-work/25", spin: true },
  idle: { icon: "circle-pause", cls: "text-muted bg-raised border-line" },
  done: { icon: "circle-check", cls: "text-done bg-done-soft border-done/25" },
  failed: { icon: "circle-xmark", cls: "text-fail bg-fail-soft border-fail/30" },
  stopped: { icon: "stop", cls: "text-faint bg-raised border-line" },
};

export function StateBadge({ phase, className }: { phase: Phase; className?: string }) {
  const p = phaseStyle[phase];
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium", p.cls, className)}>
      <Icon name={p.icon} spin={p.spin} className="text-[11px]" />
      {phaseLabel[phase]}
    </span>
  );
}

/** Only the glyph, for dense rows. */
export function StateGlyph({ phase, small }: { phase: Phase; small?: boolean }) {
  const p = phaseStyle[phase];
  return (
    <span className={cx("grid shrink-0 place-items-center rounded-lg border", small ? "size-7" : "size-8", p.cls)} title={phaseLabel[phase]}>
      <Icon name={p.icon} spin={p.spin} className="text-[13px]" />
    </span>
  );
}

/**
 * Which account: a dot and a quiet label. Accounts are the smallest colour signal on the page;
 * state comes first, then the repo tile (components/repo.tsx).
 */
export function AccountChip({ label, color, className }: { label: string; color: string; className?: string }) {
  return (
    <span className={cx("inline-flex max-w-full items-center gap-1.5 truncate text-xs font-medium text-muted", className)}>
      <span className="size-[7px] shrink-0 rounded-full" style={{ background: color }} />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex h-11 w-14 shrink-0 items-center justify-center disabled:opacity-50"
    >
      <span className={cx("relative h-[26px] w-[44px] rounded-full transition-colors", checked ? "bg-done" : "bg-line-strong")}>
        <span className={cx("absolute top-[3px] size-5 rounded-full bg-white shadow transition-[left]", checked ? "left-[21px]" : "left-[3px]")} />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, className, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string; label?: string }) {
  return (
    <div className={cx("inline-flex rounded-lg border border-line bg-surface-2 p-0.5", className)} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx("seg min-h-9 flex-auto whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors", value === o.value ? "seg-on" : "text-muted hover:text-fg")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A filter chip: rounded, toggles, optional colour dot. */
export function Chip({ on, onClick, children, color }: { on: boolean; onClick: () => void; children: ReactNode; color?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={cx(
        "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors",
        on ? "border-accent/60 bg-accent-soft text-fg" : "border-line bg-surface text-muted hover:text-fg",
      )}
    >
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}
      {children}
    </button>
  );
}

export function Empty({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <Icon name={icon} style="regular" className="text-[34px] text-faint" />
      <div className="text-[15px] font-medium text-fg">{title}</div>
      {children && <div className="max-w-sm text-sm text-muted">{children}</div>}
      {action}
    </div>
  );
}

/** Section heading: sentence case, a count, optional trailing controls. */
export function SectionHead({ title, count, children, className, icon }: { title: string; count?: number; children?: ReactNode; className?: string; icon?: IconName }) {
  return (
    <div className={cx("flex min-h-11 items-center gap-2", className)}>
      {icon && <Icon name={icon} className="text-[14px] text-faint" />}
      <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-fg">{title}</h2>
      {count != null && <span className="rounded-md bg-raised px-1.5 text-xs font-medium leading-5 text-muted tabular">{count}</span>}
      <div className="flex-1" />
      {children}
    </div>
  );
}

export function Label({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <span className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-muted">
      <span>{children}</span>
      {hint && <span className="text-xs font-normal text-faint">{hint}</span>}
    </span>
  );
}

/** A key cap for shortcut hints. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cx("inline-grid h-5 min-w-5 place-items-center rounded-[5px] border border-line-strong bg-surface-2 px-1 text-[11px] font-medium leading-none text-muted", className)}>{children}</kbd>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-lg bg-raised", className)} />;
}

/**
 * Colour swatches as one radio group: Tab reaches it once (the chosen swatch), the arrow keys, Home and End
 * move along it, and Space or Enter picks the one the keyboard is on. `extra` adds a worded choice at the end
 * (Automatic).
 */
export function Swatches({ label, colors, value, onPick, size = "lg", extra, className }: { label: string; colors: { hex: string; name: string }[]; value: string | null; onPick: (hex: string | null) => void; size?: "md" | "lg"; extra?: { label: string; on: boolean }; className?: string }) {
  const group = useRef<HTMLDivElement>(null);
  const chosen = extra?.on ? colors.length : colors.findIndex((c) => c.hex.toLowerCase() === value?.toLowerCase());
  const [at, setAt] = useState<number | null>(null);
  const count = colors.length + (extra ? 1 : 0);
  // The one Tab stop: where the arrow keys last were, else the chosen swatch, else the first.
  const stop = at != null && at < count ? at : chosen >= 0 ? chosen : 0;
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? count - 1 : step ? (stop + step + count) % count : null;
    if (to == null) return;
    e.preventDefault();
    setAt(to);
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus();
  };
  return (
    <div ref={group} role="radiogroup" aria-label={label} className={cx("flex flex-wrap items-center", size === "lg" ? "gap-1" : "gap-0.5", className)} onKeyDown={onKey} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setAt(null)}>
      {colors.map((c, i) => {
        const on = i === chosen;
        return (
          <button key={c.hex} type="button" role="radio" aria-checked={on} aria-label={c.name} title={c.name} tabIndex={i === stop ? 0 : -1} onClick={() => (setAt(i), onPick(c.hex))} className={cx("grid place-items-center rounded-xl border-2 transition-colors", size === "lg" ? "size-12" : "size-10", on ? "border-fg" : "border-transparent hover:border-line-strong")}>
            <span className={cx("grid place-items-center rounded-lg", size === "lg" ? "size-9" : "size-7")} style={{ background: c.hex }}>
              {on && <Icon name="check" className={cx("text-black/80", size === "lg" ? "text-[14px]" : "text-[12px]")} />}
            </span>
          </button>
        );
      })}
      {extra && (
        <button type="button" role="radio" aria-checked={extra.on} tabIndex={stop === colors.length ? 0 : -1} onClick={() => (setAt(colors.length), onPick(null))} className={cx("ml-1 h-11 rounded-lg border px-3 text-sm font-medium", extra.on ? "border-accent/60 bg-accent-soft text-fg" : "border-line text-muted hover:text-fg")}>
          {extra.label}
        </button>
      )}
    </div>
  );
}

/** A command on a line of its own, with a button that copies it. */
export function CopyLine({ text, onCopied }: { text: string; onCopied?: (ok: boolean) => void }) {
  const [done, setDone] = useState(false);
  return (
    <span className="mt-1.5 flex items-center gap-1 rounded-lg border border-line bg-surface py-0.5 pl-3 pr-0.5">
      <code className="min-w-0 flex-1 break-all py-1.5 font-mono text-[13px] text-fg">{text}</code>
      <IconButton
        type="button"
        icon={done ? "check" : "copy"}
        label={done ? "Copied" : `Copy: ${text}`}
        className={cx("size-9 shrink-0", done && "text-done")}
        onClick={async () => {
          const ok = await copyText(text);
          onCopied?.(ok);
          setDone(ok);
          setTimeout(() => setDone(false), 1600);
        }}
      />
    </span>
  );
}

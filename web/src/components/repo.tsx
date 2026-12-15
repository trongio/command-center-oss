import { useState, type CSSProperties } from "react";
import { useApp } from "../lib/ctx";
import { monogram } from "../lib/repo";
import { Icon, cx } from "./ui";

/** Ink and fill for a repo colour that hold up on both grounds (`--chip-ink` differs per theme). */
export const repoInk = (color: string) => `color-mix(in oklab, ${color} var(--chip-ink), var(--c-fg))`;
export const repoFill = (color: string, pct = 16) => `color-mix(in oklab, ${color} ${pct}%, transparent)`;

const sizes = {
  xs: "size-[18px] rounded-[5px] text-[9px]",
  sm: "size-[22px] rounded-md text-[10px]",
  md: "size-7 rounded-lg text-[12px]",
  lg: "size-9 rounded-xl text-[14px]",
};

/**
 * A repo's tile: its logo when it has one, else its two letters in its colour. The chats folder
 * gets a neutral cup instead, since it is not a code project. `color` forces the lettered tile
 * (the colour picker shows swatches with it).
 */
export function RepoBadge({ name, size = "sm", className, color }: { name: string; size?: keyof typeof sizes; className?: string; color?: string }) {
  const { repoColor, logoUrl, st } = useApp();
  const [broken, setBroken] = useState<string | null>(null);
  const c = color ?? repoColor(name);
  if (!color && st.repos.some((r) => r.chat && r.name === name))
    return (
      <span className={cx("grid shrink-0 select-none place-items-center bg-raised text-muted", sizes[size], className)} aria-hidden>
        <Icon name="mug-hot" style="regular" className="text-[1.15em]" />
      </span>
    );
  const logo = color ? undefined : logoUrl(name);
  if (logo && broken !== logo)
    return (
      <span className={cx("repo-logo relative block shrink-0 select-none overflow-hidden", sizes[size], className)} style={{ boxShadow: `inset 0 0 0 1px ${repoFill(c, 45)}` }} aria-hidden>
        <img src={logo} alt="" draggable={false} decoding="async" onError={() => setBroken(logo)} className="absolute inset-[10%] size-[80%] object-contain" />
      </span>
    );
  const style: CSSProperties = { color: repoInk(c), background: repoFill(c, 18), boxShadow: `inset 0 0 0 1px ${repoFill(c, 34)}` };
  return (
    <span className={cx("grid shrink-0 select-none place-items-center font-mono font-semibold leading-none", sizes[size], className)} style={style} aria-hidden>
      {monogram(name)}
    </span>
  );
}

/** Tile plus name, for rows that mention a repo in passing. */
export function RepoTag({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cx("inline-flex min-w-0 items-center gap-1.5", className)}>
      <RepoBadge name={name} size="xs" />
      <span className="truncate font-mono text-xs text-muted">{name}</span>
    </span>
  );
}

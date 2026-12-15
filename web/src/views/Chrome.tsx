import { useState } from "react";
import type { IconName } from "../icon-names";
import { Icon, IconButton, cx } from "../components/ui";
import { Menu, Sheet, useUi, type MenuTrigger } from "../components/overlay";
import { FOREVER, HOUR, muteWords, useMute } from "../lib/alerts";
import { useApp } from "../lib/ctx";
import { ago, projectsOf } from "../lib/format";
import { useNow } from "../lib/live";
import { type Tab, popOut } from "../lib/router";
import { tallyOf } from "../lib/status";
import { flipTheme, useTheme } from "../lib/theme";
import { openAddFolder } from "./AddFolder";
import { openNewProject } from "./NewProject";
import { openFolderTerminal } from "../lib/history";
import { Mark } from "./Wall";

/** Every section. `chat` is its own tab only on phones; wider layouts keep the main chat on screen. */
export const TABS: { tab: Tab; label: string; /** For the narrow nav bars. */ short?: string; icon: IconName; outline?: boolean; phoneOnly?: boolean; }[] = [
  { tab: "chat", label: "Chat", icon: "bolt", phoneOnly: true },
  { tab: "sessions", label: "Projects", icon: "folder" },
  { tab: "terminals", label: "Terminals", icon: "table-columns" },
  { tab: "chats", label: "Chats", icon: "mug-hot" },
  { tab: "tasks", label: "Tasks", icon: "list-check" },
  { tab: "settings", label: "Settings", icon: "gear" },
];
const WIDE_TABS = TABS.filter((t) => !t.phoneOnly);

export function LiveStatus({ compact }: { compact?: boolean }) {
  const { conn, st } = useApp();
  const now = useNow(5000);
  const live = conn === "live";
  return (
    <span
      className={cx("inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-[13px] font-medium", live ? "border-done/25 text-done" : "border-signal-line text-signal")}
      title={live ? `Updated ${ago(st.updatedAt, now)} ago` : "Reconnecting"}
    >
      {live ? <span className="size-1.5 rounded-full bg-done" /> : <Icon name="circle-notch" spin className="text-[11px]" />}
      {/* On a phone the line under the bar says Reconnecting in words; the pill keeps its place and only spins. */}
      {live ? (compact ? "Live" : `Live, ${ago(st.updatedAt, now)} ago`) : compact ? <span className="sr-only">Reconnecting</span> : "Reconnecting"}
    </span>
  );
}

/** Light or dark in one click; Settings has System too. */
export function ThemeToggle({ className }: { className?: string }) {
  const [, , shown] = useTheme();
  return <IconButton icon="circle-half-stroke" label={shown === "light" ? "Switch to dark" : "Switch to light"} onClick={() => flipTheme(shown)} className={className} />;
}

const needsCount = (st: ReturnType<typeof useApp>["st"]) => tallyOf(st).waiting.length;
/** The count on a section's badge: sessions waiting for you. */
const badgeOf = (st: ReturnType<typeof useApp>["st"], tab: Tab) => (tab === "sessions" || tab === "terminals" ? needsCount(st) : 0);

export function ReconnectBanner() {
  const { conn } = useApp();
  if (conn !== "reconnecting") return null;
  return (
    <div className="flex items-center gap-3 border-b border-signal-line bg-signal-soft px-4 py-2 text-sm text-fg" role="alert">
      <Icon name="plug-circle-xmark" className="text-signal" />
      <span>Reconnecting… Showing the last state until the connection is back.</span>
    </div>
  );
}

/**
 * The bell: how many sessions wait for you, and the mute for this device. One tap opens the
 * choices (1 hour, 8 hours, until turned back on); a line through the bell says alerts are muted.
 * Muting quiets the notifications and the sound here and, in the Android app, the app's own.
 * What is waiting still shows everywhere on the page.
 */
export function AlertsBell({ className }: { className?: string }) {
  const { st } = useApp();
  const { toast } = useUi();
  const { muted, until, now, set } = useMute();
  const n = needsCount(st);
  const words = muteWords(until, now);
  const mute = (next: number, said: string) => (set(next), toast(said));
  return (
    <Menu
      icon="bell"
      iconStyle={n && !muted ? "solid" : "regular"}
      badge={n}
      struck={muted}
      className={cx(n && !muted ? "text-signal" : "", className)}
      label={`Alerts: ${words ? words.toLowerCase() : "on"}. ${n ? `${n} waiting for you` : "Nothing is waiting for you"}`}
      items={[
        {
          label: `Show the ${n} waiting for you`,
          icon: "hand",
          hidden: !n,
          onSelect: () => {
            location.hash = "#/sessions";
            window.scrollTo({ top: 0, behavior: "smooth" });
          },
        },
        { label: `Turn alerts back on (${words?.toLowerCase()})`, icon: "bell", hidden: !muted, onSelect: () => mute(0, "Alerts are back on") },
        { label: "Mute for 1 hour", icon: "clock", onSelect: () => mute(Date.now() + HOUR, "Alerts muted for 1 hour") },
        { label: "Mute for 8 hours", icon: "clock", onSelect: () => mute(Date.now() + 8 * HOUR, "Alerts muted for 8 hours") },
        { label: "Mute until I turn it back on", icon: "circle-pause", hidden: until === FOREVER, onSelect: () => mute(FOREVER, "Alerts muted until you turn them back on") },
      ]}
    />
  );
}

/**
 * The one place to start anything: a session in a project, a chat, a new project, or Claude Code in
 * any folder. Each choice says in a line what it is for.
 */
export function NewMenu({ trigger, className }: { trigger?: Partial<MenuTrigger>; className?: string }) {
  const { st, newSession, newChat } = useApp();
  return (
    <Menu
      label="Start something new"
      align="left"
      className={className}
      trigger={{ text: "New", icon: "plus", variant: "primary", ...trigger }}
      items={[
        { label: "Session in a project", hint: "Claude Code in one of your projects", icon: "terminal", onSelect: () => newSession() },
        { label: "Chat", hint: "Ask anything; it belongs to no project", icon: "mug-hot", hidden: !st.chats?.repo, onSelect: () => newChat() },
        { label: "Add a folder", hint: "A folder you already have becomes a project", icon: "folder-plus", onSelect: openAddFolder },
        { label: "New project", hint: "A new folder, set up and ready to work in", icon: "plus", onSelect: openNewProject },
        { label: "Terminal in a folder", hint: "Claude Code in any folder you pick", icon: "folder", onSelect: () => openFolderTerminal() },
      ]}
    />
  );
}

/** Phone: brand, live status, the theme and the alert bell. */
export function TopBar({ tab, children }: { tab: Tab; children?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      <div className="flex h-14 items-center gap-1 pl-[max(16px,env(safe-area-inset-left))] pr-[max(8px,env(safe-area-inset-right))]">
        <Mark className="mr-1 size-8 shrink-0" />
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-[-0.01em]">{TABS.find((t) => t.tab === tab)?.label}</h1>
        <LiveStatus compact />
        <ThemeToggle />
        <AlertsBell />
      </div>
      {children}
      <ReconnectBanner />
    </header>
  );
}

/** The sections a phone keeps one tap away. The rest sit behind More, so no label is squeezed. */
const PHONE_FIRST: Tab[] = ["chat", "chats", "sessions", "terminals", "tasks"];

export function BottomTabs({ tab }: { tab: Tab }) {
  const { st } = useApp();
  const [more, setMore] = useState(false);
  const all = TABS.filter((t) => (t.tab === "chat" ? st.conductor?.enabled : t.tab === "chats" ? !st.conductor?.enabled : true));
  const first = all.filter((t) => PHONE_FIRST.includes(t.tab));
  const rest = all.filter((t) => !PHONE_FIRST.includes(t.tab));
  // The chats list has no tab of its own on a phone: it lives behind the Chat screen.
  if (tab === "chats" && st.conductor?.enabled) tab = "chat";
  const inMore = rest.some((t) => t.tab === tab);
  const moreCount = rest.reduce((n, t) => n + badgeOf(st, t.tab), 0);
  const cell = "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap text-[12px] font-medium";
  const mark = <span className="absolute top-0 h-0.5 w-10 rounded-full bg-accent" />;
  // Hidden from screen readers: each tab says its count in words already.
  const count = (n: number) => n > 0 && <span aria-hidden className="absolute -right-2.5 -top-1.5 grid min-w-[17px] place-items-center rounded-full bg-signal px-1 text-[10px] font-semibold leading-[17px] text-signal-ink">{n}</span>;
  return (
    <nav data-toast-clear className="bottom-tabs fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md" aria-label="Sections">
      <div className="flex h-16 pl-[max(4px,env(safe-area-inset-left))] pr-[max(4px,env(safe-area-inset-right))]">
        {first.map((t) => {
          const n = badgeOf(st, t.tab);
          return (
            <a key={t.tab} href={`#/${t.tab}`} aria-current={tab === t.tab ? "page" : undefined} className={cx(cell, tab === t.tab ? "text-fg" : "text-muted")}>
              {tab === t.tab && mark}
              <span className="relative">
                <Icon name={t.icon} style={t.outline ? "regular" : "solid"} className="text-[19px]" />
                {count(n)}
              </span>
              {t.short ?? t.label}
              {n > 0 && <span className="sr-only">, {n} waiting for you</span>}
            </a>
          );
        })}
        <button aria-haspopup="dialog" aria-expanded={more} onClick={() => setMore(true)} className={cx(cell, inMore ? "text-fg" : "text-muted")}>
          {inMore && mark}
          <span className="relative">
            <Icon name="bars" className="text-[19px]" />
            {count(moreCount)}
          </span>
          More
          {moreCount > 0 && <span className="sr-only">, {moreCount} waiting for you</span>}
        </button>
      </div>
      <Sheet open={more} onClose={() => setMore(false)} title="More" icon="bars">
        <ul className="-mx-1 grid gap-1">
          {rest.map((t) => {
            const n = badgeOf(st, t.tab);
            return (
              <li key={t.tab}>
                <a href={`#/${t.tab}`} aria-current={tab === t.tab ? "page" : undefined} onClick={() => setMore(false)} className={cx("flex min-h-14 items-center gap-3.5 rounded-xl px-3 text-[16px] font-medium", tab === t.tab ? "bg-raised text-fg" : "text-fg hover:bg-raised/60")}>
                  <Icon name={t.icon} style={t.outline ? "regular" : "solid"} className={cx("w-6 text-center text-[18px]", tab === t.tab ? "text-accent" : "text-muted")} />
                  <span className="flex-1">{t.label}</span>
                  {n > 0 && (
                    <span className="rounded-md bg-signal px-1.5 text-xs font-semibold leading-5 text-signal-ink">
                      {n}
                      <span className="sr-only"> waiting for you</span>
                    </span>
                  )}
                  <Icon name="chevron-right" className="text-[12px] text-faint" />
                </a>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </nav>
  );
}

/**
 * The one desktop sidebar, on every page: a narrow strip of icons with short labels. The mark says
 * how many projects and accounts there are; the dot at the bottom says whether the page is live.
 */
export function Sidebar({ tab, asideOpen, toggleAside }: { tab: Tab; asideOpen?: boolean; toggleAside?: () => void }) {
  const { st, conn, openPalette } = useApp();
  const now = useNow(5000);
  const badge = (t: Tab) => badgeOf(st, t);
  const projects = projectsOf(st).length;
  const accounts = st.accounts.length;
  const counts = `${projects} project${projects === 1 ? "" : "s"}, ${accounts} account${accounts === 1 ? "" : "s"}`;
  const live = conn === "live";
  return (
    <nav data-region="nav" className="sticky top-0 flex h-dvh w-[84px] shrink-0 flex-col items-center gap-1 no-scrollbar overflow-y-auto overscroll-contain *:shrink-0 border-r border-line bg-surface/60 py-4" aria-label="Sections">
      <span className="mb-4" title={`Command Center: ${counts}`}>
        <Mark className="size-10" />
        <span className="sr-only">Command Center, {counts}</span>
      </span>
      <NewMenu trigger={{ className: "mb-1 w-[68px] px-0" }} />
      <IconButton icon="magnifying-glass" label="Find anything (Ctrl+K)" onClick={openPalette} className="mb-2" />
      {WIDE_TABS.map((t) => (
        <a
          key={t.tab}
          href={`#/${t.tab}`}
          aria-current={tab === t.tab ? "page" : undefined}
          className={cx("relative flex w-[72px] flex-col items-center gap-1 rounded-xl py-2.5 text-[11px] font-medium", tab === t.tab ? "bg-raised text-fg" : "text-muted hover:bg-raised/60 hover:text-fg")}
        >
          <Icon name={t.icon} style={t.outline ? "regular" : "solid"} className={cx("text-[18px]", tab === t.tab && "text-accent")} />
          {t.short ?? t.label}
          {badge(t.tab) > 0 && (
            <span className="absolute right-3 top-1.5 grid min-w-[17px] place-items-center rounded-full bg-signal px-1 text-[10px] font-semibold leading-[17px] text-signal-ink">
              {badge(t.tab)}
              <span className="sr-only"> waiting for you</span>
            </span>
          )}
        </a>
      ))}
      <div className="flex-1" />
      {toggleAside && <IconButton icon="bars-staggered" label={asideOpen ? "Hide the side column" : "Show the side column"} onClick={toggleAside} className={cx("-scale-x-100", asideOpen && "text-accent")} />}
      <ThemeToggle />
      <IconButton icon="window-restore" iconStyle="regular" label="Big-screen overview in its own window" onClick={() => popOut({ kind: "wall" })} />
      <span role="status" className="mt-2 grid size-6 place-items-center" title={live ? `Live, updated ${ago(st.updatedAt, now)} ago` : "Reconnecting"}>
        <span className={cx("size-2 rounded-full", live ? "bg-done" : "animate-pulse bg-signal")} />
        <span className="sr-only">{live ? "Live" : "Reconnecting"}</span>
      </span>
    </nav>
  );
}

import { useEffect, useRef, useState } from "react";
import type { Repo } from "../../../src/types";
import type { Tint } from "../lib/tint";
import { Menu, Sheet, useUi } from "../components/overlay";
import { RepoBadge } from "../components/repo";
import { Button, CopyLine, Icon, IconButton, Label, SectionHead, Segmented, Swatches, Switch, cx } from "../components/ui";
import { ALERT_NOTIFY, ALERT_SOUND, FOREVER, HOUR, chime, muteWords, useMute } from "../lib/alerts";
import { appVersion, checkAppUpdate, inAndroidApp } from "../lib/native";
import { DEFAULT_PHONE_KEYS, PHONE_KEYS, type PhoneKey, usePhoneKeys } from "../lib/phonekeys";
import type { Density } from "../lib/ctx";
import { usePref } from "../lib/prefs";
import { useMedia } from "../lib/live";
import { REPO_PALETTE } from "../lib/repo";
import { projectsOf } from "../lib/format";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { type Theme, useTheme } from "../lib/theme";
import { type TermColors, useTermColors } from "../components/Terminal";
import { popOut } from "../lib/router";
import { openAddFolder } from "./AddFolder";
import { UpdatesGroup } from "./SettingsUpdates";
import { RemoteSwitch, useRemoteMenu } from "./Hosts";
import { OPEN_WAITING_MAX, OPEN_WAITING_PREF } from "./Workspace";

const SWATCHES = ["#6aa5ff", "#c58af9", "#4ccb8f", "#f4b43c", "#f2727a", "#4fc3e8", "#e88fc7", "#9aa3b2"];
const SWATCH_NAMES = ["Blue", "Violet", "Green", "Amber", "Red", "Cyan", "Pink", "Grey"];

const slug = (label: string) => label.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** Adds an account in plain words: what to call it, where it is signed in, and what to run first. */
function AccountSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { st } = useApp();
  const { toast } = useUi();
  // Only one account can use the normal login; the others each have a folder of their own.
  const normalTaken = st.accounts.find((a) => !a.configDir);
  const blank = { id: "", idEdited: false, label: "", configDir: "", own: !!normalTaken, color: SWATCHES[2] };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setF(blank);
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const id = f.idEdited ? f.id : slug(f.label);
  const dir = f.configDir.trim();
  const folder = dir || "~/.claude-work";
  const why = !f.label.trim() ? "Give the account a name to save it." : !id ? "Give it a short id: letters, digits or dashes." : st.accounts.some((a) => a.id === id) ? `The id ${id} is already used. Change the short id.` : f.own && !dir ? "Type the login folder to save it." : null;
  const save = async () => {
    if (why) return;
    setBusy(true);
    try {
      const r = await call(api.config.accounts.$post({ json: { id, label: f.label.trim(), color: f.color, configDir: f.own ? dir : null } }));
      toast("demo" in r ? "Demo mode: account not saved" : `Saved ${f.label.trim()}`);
      onClose();
    } catch (e) {
      toast("Could not save the account", true, errText(e));
    } finally {
      setBusy(false);
    }
  };
  const choice = (own: boolean, title: string, sub: string, disabled?: boolean) => (
    <button
      role="radio"
      aria-checked={f.own === own}
      disabled={disabled}
      onClick={() => setF({ ...f, own })}
      className={cx("flex min-h-[60px] min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-60", f.own === own ? "border-accent bg-accent-soft" : "border-line bg-surface-2 hover:border-line-strong")}
    >
      <span className="text-[15px] font-medium">{title}</span>
      <span className="text-xs text-muted">{sub}</span>
    </button>
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Add an account"
      icon="user-plus"
      footer={
        <>
          {why && (
            <span className="basis-full text-sm text-muted" role="status">
              {why}
            </span>
          )}
          <Button variant="primary" className="w-full" busy={busy} disabled={!!why} onClick={save}>
            Save account
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted">An account is one Claude login, for example your own and the one from work. Each project uses the account you give it.</p>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)] gap-3">
          <label>
            <Label>Name</Label>
            <input className="field" data-autofocus value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Work" maxLength={40} />
          </label>
          <label>
            <Label hint="Filled in for you">Short id</Label>
            <input className="field font-mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={id} onChange={(e) => setF({ ...f, idEdited: true, id: e.target.value.replace(/[^A-Za-z0-9._-]/g, "-") })} placeholder="work" maxLength={40} />
          </label>
        </div>
        <div>
          <Label>Where is it signed in?</Label>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Where is it signed in?">
            {choice(false, "My normal Claude login", normalTaken ? `${normalTaken.label} already uses it` : "The one claude uses in a terminal", !!normalTaken)}
            {choice(true, "Its own login folder", "A second login, kept apart")}
          </div>
        </div>
        {f.own && (
          <label>
            <Label>Login folder</Label>
            <input className="field font-mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={f.configDir} onChange={(e) => setF({ ...f, configDir: e.target.value })} placeholder="~/.claude-work" />
            <span className="mt-1.5 block text-xs text-muted">The folder where that login is kept. It has to exist before you save.</span>
          </label>
        )}
        <div>
          <Label>Colour</Label>
          <Swatches label="Colour" colors={SWATCHES.map((hex, n) => ({ hex, name: SWATCH_NAMES[n] }))} value={f.color} onPick={(hex) => hex && setF({ ...f, color: hex })} />
        </div>
        {f.own && (
          <ol className="grid list-decimal gap-1.5 rounded-xl bg-surface-2 py-3 pl-8 pr-3 text-sm text-muted">
            <li>
              Sign it in once. Open a terminal window and run this, then type <code className="font-mono text-[13px] text-fg">/login</code>:
              <CopyLine text={st.windows ? `$env:CLAUDE_CONFIG_DIR=${folder.startsWith("~") ? `"$HOME${folder.slice(1)}"` : `'${folder.replaceAll("'", "''")}'`}; claude` : `CLAUDE_CONFIG_DIR=${folder} claude`} onCopied={(ok) => toast(ok ? "Copied" : "The browser did not allow copying", !ok)} />
            </li>
            <li>Save it here.</li>
            <li>
              Connect it to this page, so its sessions show up here. In a terminal window, in the Command Center folder, run:
              <CopyLine text={st.windows ? "bun scripts/win.ts hooks" : "just hooks"} onCopied={(ok) => toast(ok ? "Copied" : "The browser did not allow copying", !ok)} />
            </li>
          </ol>
        )}
      </div>
    </Sheet>
  );
}

function Group({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <SectionHead title={title}>{action}</SectionHead>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">{children}</div>
    </section>
  );
}

function Row({ title, children, control }: { title: string; children?: React.ReactNode; control: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 basis-40">
        <div className="font-medium">{title}</div>
        {children && <div className="text-sm text-muted">{children}</div>}
      </div>
      {control}
    </div>
  );
}

/** Twelve swatches and Automatic, shown under a project's row: one Tab stop, arrow keys inside. Escape or Done closes it. */
function ColourPicker({ name, current, explicit, onPick }: { name: string; current: string; explicit: boolean; onPick: (hex: string | null) => void }) {
  return <Swatches label={`Colour for ${name}`} colors={REPO_PALETTE} value={explicit ? current : null} onPick={onPick} extra={{ label: "Automatic", on: !explicit }} className="order-last basis-full pb-1 sm:pl-[52px]" />;
}

const LOGO_TYPES: Record<string, "png" | "svg" | "webp"> = { "image/png": "png", "image/svg+xml": "svg", "image/webp": "webp" };

/** How strongly a project's colour shows in its terminals, and its logo. Shown under the colours. */
function IdentityRow({ repo, run, onDone }: { repo: Repo; run: (f: () => Promise<unknown>, ok: string) => Promise<void>; onDone: () => void }) {
  const { st } = useApp();
  const { toast } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const version = st.logos?.[repo.name];
  const uploaded = !!version?.startsWith("u");
  const upload = async (file: File) => {
    const type = LOGO_TYPES[file.type];
    if (!type) return toast("A logo is a PNG, SVG or WebP picture", true);
    if (file.size > 512 * 1024) return toast("That picture is larger than 512 KB", true);
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    await run(() => call(api.repos[":name"].logo.$post({ param: { name: repo.name }, json: { type, data: btoa(bin) } })), `${repo.name} has a new logo`);
  };
  return (
    <div className="order-last flex basis-full flex-wrap items-center gap-x-6 gap-y-3 pb-2 sm:pl-[52px]">
      <div className="flex items-center gap-2.5">
        <span className="text-sm text-muted">Colour in its terminals</span>
        <Segmented<Tint>
          label={`Colour in the terminals of ${repo.name}`}
          value={repo.tint ?? "subtle"}
          onChange={(tint) => run(() => call(api.config.repos.$post({ json: { name: repo.name, account: repo.account, tint } })), tint === "off" ? `${repo.name} terminals stay plain` : `${repo.name} terminals have a ${tint} wash`)}
          options={[
            { value: "off", label: "Off" },
            { value: "subtle", label: "Subtle" },
            { value: "strong", label: "Strong" },
          ]}
        />
      </div>
      <div className="flex items-center gap-2.5">
        <span className="text-sm text-muted">Logo</span>
        <RepoBadge name={repo.name} size="md" />
        <Button size="sm" variant="quiet" onClick={() => input.current?.click()}>
          {version ? "Replace" : "Choose a picture"}
        </Button>
        {uploaded && (
          <Button size="sm" variant="ghost" onClick={() => run(() => call(api.repos[":name"].logo.$delete({ param: { name: repo.name } })), `${repo.name} uses its own logo again`)}>
            Remove
          </Button>
        )}
        {!version && <span className="text-xs text-faint">None found in the project. It shows its two letters.</span>}
        {version && !uploaded && <span className="text-xs text-faint">Found in the project.</span>}
        <input ref={input} type="file" accept="image/png,image/svg+xml,image/webp" hidden onChange={(e) => (e.target.files?.[0] && void upload(e.target.files[0]), (e.target.value = ""))} />
      </div>
      <span className="flex-1" />
      <Button size="sm" variant="primary" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

type MuteChoice = "off" | "1h" | "8h" | "open";

/** Mute for this device: the same choices as the bell in the phone's top bar. */
function MuteRow() {
  const { muted, until, now, set } = useMute();
  const value: MuteChoice = !muted ? "off" : until === FOREVER ? "open" : until - now > HOUR ? "8h" : "1h";
  return (
    <Row
      title="Mute alerts"
      control={
        <Segmented<MuteChoice>
          label="Mute alerts"
          value={value}
          onChange={(v) => set(v === "off" ? 0 : v === "open" ? FOREVER : Date.now() + (v === "8h" ? 8 : 1) * HOUR)}
          options={[
            { value: "off", label: "Off" },
            { value: "1h", label: "1 hour" },
            { value: "8h", label: "8 hours" },
            { value: "open", label: "Until I turn it back on" },
          ]}
        />
      }
    >
      {muteWords(until, now) ?? "No notifications and no sound on this device for a while"}
      {". "}
      {inAndroidApp() ? "The app's own notifications go quiet too. " : ""}What is waiting still shows on the page. The bell at the top of a phone screen does the same.
    </Row>
  );
}

/** The phone's key bar, edited: what is on it, in what order, and what else can go on it. */
function PhoneKeys() {
  const [keys, setIds] = usePhoneKeys();
  const ids = keys.map((k) => k.id);
  const spare = PHONE_KEYS.filter((k) => !ids.includes(k.id));
  const move = (i: number, by: number) => {
    const next = [...ids];
    const [k] = next.splice(i, 1);
    next.splice(i + by, 0, k);
    setIds(next);
  };
  const isDefault = ids.join() === DEFAULT_PHONE_KEYS.join();
  const cap = (k: PhoneKey) => <span className={cx("inline-flex h-8 min-w-11 shrink-0 items-center justify-center rounded-lg border border-line-strong bg-surface-2 px-2 text-[13px] font-medium", !k.text && "font-mono")}>{k.label}</span>;
  return (
    <Group
      title="Phone keys"
      action={
        <Button size="sm" variant="ghost" icon="rotate-right" disabled={isDefault} title={isDefault ? "These are the usual keys already" : undefined} onClick={() => setIds(DEFAULT_PHONE_KEYS)}>
          Usual keys
        </Button>
      }
    >
      <p className="px-4 py-3 text-sm text-muted">The row of keys under a terminal on a phone, left to right. Each sends that key to the session. Kept on this device.</p>
      <ol aria-label="Keys on the bar, in order">
        {keys.map((k, i) => (
          <li key={k.id} className="flex min-h-[52px] items-center gap-3 border-t border-line px-4 py-1">
            {cap(k)}
            <span className="min-w-0 flex-1 leading-snug">
              <span className="block truncate text-sm font-medium">{k.title.split(" (")[0]}</span>
              {k.title.includes(" (") && <span className="block truncate text-xs text-muted">{k.title.split(" (")[1].replace(/\)$/, "").replace(/^./, (c) => c.toUpperCase())}</span>}
            </span>
            <IconButton icon="arrow-up" label={`Move ${k.title} earlier`} disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon="arrow-down" label={`Move ${k.title} later`} disabled={i === keys.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon="xmark" label={`Take ${k.title} off the bar`} disabled={keys.length === 1} onClick={() => setIds(ids.filter((x) => x !== k.id))} className="hover:text-fail" />
          </li>
        ))}
      </ol>
      {spare.length > 0 && (
        <div className="bg-surface-2/60 px-4 py-3">
          <div className="mb-2 text-sm text-muted">Add a key</div>
          <div className="flex flex-wrap gap-2">
            {spare.map((k) => (
              <button key={k.id} title={k.title} aria-label={`Add ${k.title}`} onClick={() => setIds([...ids, k.id])} className={cx("inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium hover:border-accent", !k.text && "font-mono")}>
                <Icon name="plus" className="text-[10px] text-muted" />
                {k.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </Group>
  );
}

/** Whether new sessions in a project each get a git worktree of their own. Off: they edit the project folder itself. */
function WorktreeSwitch({ repo, run }: { repo: Repo; run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const on = repo.rcSpawn === "worktree";
  return (
    <span className="flex shrink-0 items-center gap-1 text-sm text-muted" title="On: every new session in this project works in its own copy of it (a git worktree). Off: sessions edit the project folder itself.">
      Worktrees
      <Switch checked={on} onChange={(v) => void run(() => call(api.config.repos.$post({ json: { name: repo.name, account: repo.account, rcSpawn: v ? "worktree" : "same-dir" } })), v ? `New sessions in ${repo.name} get their own worktree` : `New sessions in ${repo.name} work in its folder`)} label={`Worktrees for new sessions in ${repo.name}`} />
    </span>
  );
}

/** The main chat: off until switched on here, because it uses an account's limits for as long as it runs. */
function MainChatGroup({ run }: { run: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const { st } = useApp();
  const c = st.conductor;
  const account = c.wants?.account ?? (st.accounts.length === 1 ? st.accounts[0].id : "");
  const set = (json: { enabled?: boolean; account?: string; bypass?: boolean }, ok: string) => run(() => call(api.conductor.settings.$post({ json })), ok);
  return (
    <Group title="Main chat">
      <Row title="Keep a main chat running" control={<Switch checked={c.enabled} disabled={!c.enabled && !account} onChange={(enabled) => void set({ enabled }, enabled ? "The main chat is starting" : "The main chat is off. One that is running stays until you stop it.")} label="Keep a main chat running" />}>
        One Claude session that is always there, in a folder of its own. It counts against its account's limits whenever it works, and it is started again when it ends.
      </Row>
      <Row
        title="Account"
        control={
          <select className="field h-11 w-auto min-w-[8.5rem] text-sm" value={account} aria-label="Account of the main chat" onChange={(e) => e.target.value && void set({ account: e.target.value }, "The main chat uses this account from its next start")}>
            <option value="" disabled>
              Choose one
            </option>
            {st.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        }
      >
        {account ? "Used the next time it starts." : "Choose one to switch the main chat on."}
      </Row>
      <Row title="Let it work without asking" control={<Switch checked={!!c.wants?.bypass} onChange={(bypass) => void set({ bypass }, bypass ? "The main chat will not ask from its next start" : "The main chat asks from its next start")} label="Let the main chat work without asking" />}>
        On: it edits files and runs commands on this computer without stopping to ask.
      </Row>
    </Group>
  );
}

export function SettingsView() {
  const { st, repoColor, density, setDensity } = useApp();
  const [picking, setPicking] = useState<string | null>(null);
  const [notifyOn, setNotifyOn] = usePref(ALERT_NOTIFY, true);
  const [sound, setSound] = usePref(ALERT_SOUND, false);
  const [copyOnSelect, setCopyOnSelect] = usePref("cc.copyOnSelect", true);
  const [openWaiting, setOpenWaiting] = usePref(OPEN_WAITING_PREF, true);
  const { toast, confirm } = useUi();
  const [theme, setTheme] = useTheme();
  const [termColors, setTermColors] = useTermColors();
  const [bypass, setBypass] = usePref("cc.bypass", false);
  const [acctSheet, setAcctSheet] = useState(false);
  // The key bar only exists on a phone or a tablet, so its editor does too.
  const phone = useMedia("(pointer: coarse), (max-width: 1023px)");
  const [notif, setNotif] = useState(() => ("Notification" in window ? Notification.permission : "unsupported"));
  const remote = useRemoteMenu();

  const run = async (f: () => Promise<unknown>, ok: string) => {
    try {
      const r = (await f()) as { demo?: boolean };
      toast(r?.demo ? "Demo mode: nothing was changed" : ok);
    } catch (e) {
      toast(errText(e), true);
    }
  };
  // Closing the colour and logo panel puts the keyboard back on the button that opened it.
  const closePicker = (name: string) => {
    setPicking(null);
    document.querySelector<HTMLElement>(`[data-picker="${CSS.escape(name)}"]`)?.focus();
  };
  const removeAccount = async (id: string, label: string) => {
    if (await confirm({ title: `Remove ${label}?`, body: "Its sessions stop showing here. The account itself and its login stay as they are.", action: "Remove account", danger: true }))
      run(() => call(api.config.accounts[":id"].$delete({ param: { id } })), `Removed ${label}`);
  };
  const rcOf = (name: string) => st.rc.find((x) => x.repo === name);
  const removeRepo = async (name: string) => {
    if (await confirm({ title: `Remove ${name}?`, body: "It leaves this list and is switched off for the Claude app. The folder and its files are not touched.", action: "Remove project", danger: true }))
      run(() => call(api.config.repos[":name"].$delete({ param: { name } })), `Removed ${name}`);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* The phone's top bar already says Settings. */}
      <div className="max-lg:hidden 2xl:col-span-2">
        <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Settings</h2>
        <p className="text-sm text-muted">Accounts and projects are shared by every device. Everything under This device stays in this browser.</p>
      </div>
      <div className="flex flex-col gap-8">
        {st.reachable && (
          <p className="flex items-start gap-2.5 rounded-2xl border border-signal-line bg-signal-soft px-4 py-3 text-sm text-fg" role="note">
            <Icon name="triangle-exclamation" className="mt-1 text-signal" />
            <span>Other devices can reach this page, and the connection is not encrypted. Anyone on those networks who gets your login link can run commands as you. Use a VPN you trust, and never forward the port to the internet.</span>
          </p>
        )}
        <Group
          title="Accounts"
          action={
            <Button size="sm" variant="quiet" icon="user-plus" onClick={() => setAcctSheet(true)}>
              Add
            </Button>
          }
        >
          {st.accounts.map((a) => (
            <div key={a.id} className="flex min-h-[64px] items-center gap-3 px-4 py-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklab, ${a.color} 18%, transparent)`, color: a.color }}>
                <Icon name="user" className="text-[14px]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {a.label} <span className="font-mono text-xs font-normal text-faint">{a.id}</span>
                </div>
                <div className="truncate font-mono text-xs text-muted">{a.configDir ?? "Uses your normal Claude login"}</div>
              </div>
              <Menu label={`More for ${a.label}`} items={[{ label: "Remove account", icon: "trash", danger: true, onSelect: () => removeAccount(a.id, a.label) }]} />
            </div>
          ))}
        </Group>

        <Group
          title="Projects"
          action={
            <Button size="sm" variant="quiet" icon="folder-plus" onClick={openAddFolder}>
              Add a folder
            </Button>
          }
        >
          {projectsOf(st).map((r) => (
            <div key={r.name} className="flex min-h-[64px] flex-wrap items-center gap-3 px-4 py-2.5" onKeyDown={(e) => e.key === "Escape" && picking === r.name && (e.stopPropagation(), closePicker(r.name))}>
              <RepoBadge name={r.name} size="lg" />
              <div className="min-w-0 flex-1 basis-40">
                <div className="truncate font-mono text-[14px] font-medium">{r.name}</div>
                <div className="truncate font-mono text-xs text-faint">{r.path}</div>
              </div>
              <label className="flex shrink-0 items-center gap-2 text-sm text-muted">
                Account
                <select
                  className="field h-11 w-auto min-w-[8.5rem] text-sm"
                  value={r.account}
                  aria-label={`Account that works in ${r.name}`}
                  onChange={(e) => run(() => call(api.config.repos.$post({ json: { name: r.name, account: e.target.value } })), `${r.name} now uses ${st.accounts.find((a) => a.id === e.target.value)?.label ?? e.target.value}`)}
                >
                  {st.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
              <WorktreeSwitch repo={r} run={run} />
              {rcOf(r.name) && <RemoteSwitch r={rcOf(r.name)!} />}
              <Button size="sm" variant="outline" data-picker={r.name} aria-expanded={picking === r.name} onClick={() => setPicking(picking === r.name ? null : r.name)}>
                Colour and logo<span className="sr-only"> of {r.name}</span>
                <Icon name="chevron-down" className={cx("text-[10px] transition-transform", picking !== r.name && "-rotate-90")} />
              </Button>
              {/* In the page source the colours come before Remove, so Tab reaches them first; `order` draws them underneath. */}
              {picking === r.name && (
                <ColourPicker
                  name={r.name}
                  current={repoColor(r.name)}
                  explicit={!!r.color}
                  onPick={(hex) => run(() => call(api.config.repos.$post({ json: { name: r.name, account: r.account, color: hex } })), hex ? `${r.name} has a new colour` : `${r.name} picks its own colour again`)}
                />
              )}
              {picking === r.name && <IdentityRow repo={r} run={run} onDone={() => closePicker(r.name)} />}
              {/* Last in the row: the Claude app's restart and log, and Remove, which takes the whole project off this page. */}
              <span className="ml-auto flex shrink-0 items-center">
                <Menu label={`More for ${r.name}`} items={[...remote.items(rcOf(r.name)), { label: "Remove from Command Center", icon: "trash", danger: true, onSelect: () => removeRepo(r.name) }]} />
              </span>
            </div>
          ))}
          <p className="px-4 py-2.5 text-sm text-muted">Account is the Claude login that works in the project. Claude edits the project folder itself; with Worktrees on, each new session gets its own copy of the project (a git worktree), so sessions running side by side cannot overwrite each other. With Claude app on, you can start and steer sessions in it from claude.ai/code or the Claude app on your phone. Remove is in each row's menu; it leaves the folder alone.</p>
        </Group>
        <MainChatGroup run={run} />
        <UpdatesGroup />
        {remote.sheet}
      </div>

      <div className="flex flex-col gap-8">
        <Group title="This device">
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 basis-40">
              <div className="font-medium">Theme</div>
              <div className="text-sm text-muted">System follows this device. The half-moon button in the corner flips it from anywhere.</div>
            </div>
            <Segmented<Theme>
              label="Theme"
              value={theme}
              onChange={setTheme}
              options={[
                { value: "system", label: <span className="inline-flex items-center gap-1.5"><Icon name="circle-half-stroke" /> System</span> },
                { value: "light", label: <span className="inline-flex items-center gap-1.5"><Icon name="sun" /> Light</span> },
                { value: "dark", label: <span className="inline-flex items-center gap-1.5"><Icon name="moon" /> Dark</span> },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 basis-40">
              <div className="font-medium">Terminal colours</div>
              <div className="text-sm text-muted">Match the page, or keep terminals dark in light mode. Pair Match with Claude Code's /theme set to auto.</div>
            </div>
            <Segmented<TermColors>
              label="Terminal colours"
              value={termColors}
              onChange={setTermColors}
              options={[
                { value: "match", label: "Match" },
                { value: "dark", label: "Always dark" },
              ]}
            />
          </div>
          <Row
            title="Rows"
            control={
              <Segmented<Density>
                label="Rows"
                value={density}
                onChange={setDensity}
                options={[
                  { value: "comfortable", label: "Roomy, with previews" },
                  { value: "compact", label: "Compact" },
                ]}
              />
            }
          >
            Roomy shows each working session's last lines and its model, memory and cost.
          </Row>
          <Row title="Let Claude work without asking" control={<Switch checked={bypass} onChange={setBypass} label="Let Claude work without asking" />}>
            For sessions started from this device. On: Claude edits files and runs any command as you, without stopping to ask. Off: it stops and waits for you.
          </Row>
          <Row
            title="Notify me"
            control={
              notif === "default" ? (
                <Button size="sm" icon="bell" onClick={() => Notification.requestPermission().then((p) => (setNotif(p), setNotifyOn(true)))}>
                  Allow notifications
                </Button>
              ) : notif === "granted" ? (
                <>
                  <Button size="sm" variant="ghost" onClick={() => new Notification("Command Center", { body: "This is what a waiting session looks like." })}>
                    Send a test
                  </Button>
                  <Switch checked={notifyOn} onChange={setNotifyOn} label="Notify me when a session is waiting" />
                </>
              ) : null
            }
          >
            {notif === "granted"
              ? "A notification when a session starts waiting for you and this window is in the background."
              : notif === "denied"
                ? window.matchMedia("(pointer: coarse)").matches
                  ? "Notifications are blocked for this page. To allow them: open your browser's menu, go to Site settings, set Notifications to Allow, then reload this page."
                  : "Notifications are blocked for this page. To allow them: click the lock or settings icon at the left of the address bar, set Notifications to Allow, then reload this page."
                : notif === "unsupported"
                  ? "This browser has no notifications. The Android app sends its own."
                  : "A notification when a session starts waiting for you and this window is in the background. Press Allow notifications, then choose Allow when the browser asks."}
          </Row>
          <MuteRow />
          <Row title="Play a sound" control={<Switch checked={sound} onChange={(v) => (setSound(v), v && chime())} label="Play a sound when a session is waiting" />}>
            Two soft notes when a session starts waiting for you.
          </Row>
          <Row title="Open what is waiting" control={<Switch checked={openWaiting} onChange={setOpenWaiting} label="Open waiting sessions when Terminals is empty" />}>
            When you go to Terminals with nothing open, the sessions waiting for you open there (at most {OPEN_WAITING_MAX}).
          </Row>
          <Row title="Copy when I select" control={<Switch checked={copyOnSelect} onChange={setCopyOnSelect} label="Copy terminal text when selected" />}>
            Selecting text in a terminal copies it right away. Hold Shift to select when the program in it uses the mouse.
          </Row>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 basis-40">
              <div className="font-medium">Big-screen overview</div>
              <div className="text-sm text-muted">What is waiting for you, what is working and how much each account has used, for a second monitor.</div>
            </div>
            <Button size="sm" icon="window-restore" iconStyle="regular" onClick={() => popOut({ kind: "wall" })}>
              Open window
            </Button>
          </div>
        </Group>
        {phone && <PhoneKeys />}
        <Group title="About">
          {inAndroidApp() && (
            <Row
              title="Android app"
              control={
                <Button size="sm" icon="arrows-rotate" onClick={checkAppUpdate}>
                  Check for an update
                </Button>
              }
            >
              Version {appVersion() ?? "unknown"}. The app looks for a newer one on this computer each time it opens.
            </Row>
          )}
          <div className="grid gap-1 px-4 py-3 text-sm text-muted">
            <p>
              Every button runs the official <code className="font-mono text-[13px] text-fg">claude</code> binary as the right account. Command Center never reads credentials and never calls the API itself.
            </p>
            {st.demo && (
              <p className="mt-2 inline-flex items-center gap-2 text-signal">
                <Icon name="circle-exclamation" /> Demo mode: sample data, and actions change nothing.
              </p>
            )}
          </div>
        </Group>
      </div>
      <AccountSheet open={acctSheet} onClose={() => setAcctSheet(false)} />
    </div>
  );
}

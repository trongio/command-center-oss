import { useEffect, useRef, useState } from "react";
import { FolderBrowser, useFolder } from "../components/FolderBrowser";
import { Sheet, useUi } from "../components/overlay";
import { Button, Icon, Label, Switch, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { onFolderTerminalAsked } from "../lib/history";
import { usePref } from "../lib/prefs";

/**
 * "New terminal in a folder": browse the folders under your home folder (or type a path), pick the
 * account, and a Claude Code terminal opens there. A folder that account has not worked in before
 * is asked about first. Mounted once in the app; opened by `openFolderTerminal()`.
 */
export function FolderTerminalHost() {
  const { st, attach } = useApp();
  const { toast, confirm } = useUi();
  const [open, setOpen] = useState(false);
  const folder = useFolder();
  const { at, check, error, reset, go } = folder;
  const [acct, setAcct] = useState("");
  const [prompt, setPrompt] = useState("");
  const [bypass, setBypass] = usePref("cc.bypass", false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const label = (id: string | null | undefined) => st.accounts.find((a) => a.id === id)?.label ?? id ?? "";

  useEffect(
    () =>
      onFolderTerminalAsked((path) => {
        setPrompt("");
        setAcct("");
        setOpen(true);
        reset(path);
      }),
    [reset],
  );
  // Demo mode only, for screenshots: #/chats?folder=<path> opens the picker at that folder.
  const demoDone = useRef(false);
  useEffect(() => {
    if (!st.demo || demoDone.current) return;
    demoDone.current = true;
    const path = /[?&]folder=([^&]+)/.exec(location.hash)?.[1];
    if (path) (setOpen(true), void go(decodeURIComponent(path), false));
  }, [st.demo, go]);

  // What the project, or the last terminal in this folder, used is ready to go; otherwise you choose.
  const account = acct || check?.suggested || "";
  const trusted = check?.accounts.find((a) => a.id === account)?.trusted ?? true;

  const askTrust = (id: string) =>
    confirm({
      title: "Let Claude work in this folder?",
      body: (
        <>
          <span className="font-mono text-fg">{at?.label}</span> is new to {label(id)}. Claude will be able to read and change the files in it and run commands there. Say yes only for a folder you know. This is remembered for {label(id)} only.
        </>
      ),
      action: "Yes, go on",
    });

  const start = async (trust = false): Promise<void> => {
    if (!at || busy || !account) return;
    setBusy(true);
    try {
      const r = await call(api.folders.start.$post({ json: { path: at.path, account, prompt: prompt.trim() || undefined, bypass, ...(trust ? { trust: true } : {}) } }));
      if (r.needsTrust) {
        setBusy(false);
        if (await askTrust(r.account)) return start(true);
        return;
      }
      if (st.demo) toast("Demo mode: nothing was started");
      else if (!r.ok) return void toast(`Could not start a terminal in ${at.label}`, true, r.output);
      else if (r.id) attach({ account: r.account, id: r.id, kind: "background", cwd: r.path, startedAt: Date.now(), needsYou: false });
      else toast(`Started in ${at.label} on ${label(r.account)}. It will show in the list in a moment.`);
      setOpen(false);
    } catch (e) {
      toast(`Could not start a terminal in ${at.label}`, true, errText(e));
    } finally {
      setBusy(false);
    }
  };

  const addProject = async (trust = false): Promise<void> => {
    if (!at) return;
    setAdding(true);
    try {
      const r = await call(api.folders.projects.$post({ json: { paths: [at.path], account, ...(trust ? { trust: true } : {}) } }));
      if (r.needsTrust.length) {
        if (await askTrust(account)) return addProject(true);
        return;
      }
      toast(st.demo ? "Demo mode: nothing was changed" : `${r.added[0]} is a project now. It is on the Projects page.`);
      if (!st.demo) void go(at.path, folder.hidden);
    } catch (e) {
      toast("Could not add it as a project", true, errText(e));
    } finally {
      setAdding(false);
    }
  };

  const options = st.accounts.map((a) => ({ id: a.id, title: a.label, sub: check ? (check.lastUsed === a.id ? "Used here last" : check.accounts.find((x) => x.id === a.id)?.trusted ? "Has worked here" : "New here: asks first") : "", color: a.color }));

  return (
    <Sheet
      open={open}
      onClose={() => setOpen(false)}
      title="New terminal in a folder"
      icon="folder"
      footer={
        <>
          {check?.canAdd && (
            <Button variant="ghost" icon="folder-plus" busy={adding} disabled={!account} onClick={() => void addProject()} title="Lists this folder under Projects, with its own card">
              Add as a project
            </Button>
          )}
          <div className="flex-1" />
          <Button variant="primary" size="lg" icon="terminal" busy={busy} disabled={!at || !!error || !account} onClick={() => void start()} className="max-sm:w-full">
            {prompt.trim() ? "Start here" : "Open a terminal here"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4" onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && (e.preventDefault(), void start())}>
        <FolderBrowser f={folder} empty="No folders in here. The terminal can still open in this one." />

        {at && (
          <>
            <div>
              <Label hint={check?.repo ? `This is the project ${check.repo}` : undefined}>Account</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Account">
                {options.map((o) => (
                  <button key={o.id} role="radio" aria-checked={account === o.id} onClick={() => setAcct(o.id)} className={cx("flex min-h-[60px] min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors", account === o.id ? "border-accent bg-accent-soft" : "border-line bg-surface-2 hover:border-line-strong")}>
                    <span className="flex items-center gap-2 text-[15px] font-medium">
                      <span className="size-2 rounded-full" style={{ background: o.color }} />
                      {o.title}
                    </span>
                    <span className="truncate text-xs text-muted">{o.sub}</span>
                  </button>
                ))}
              </div>
              {check && !account && <p className="mt-2 text-[13px] text-muted">Choose the account that should work here.</p>}
              {check && account && !trusted && (
                <p className="mt-2 flex items-start gap-2 text-[13px] text-muted">
                  <Icon name="shield-halved" className="mt-0.5 text-[12px] text-signal" />
                  {label(account)} has not worked in this folder before, so you will be asked once whether Claude may.
                </p>
              )}
            </div>

            <label className="block">
              <Label hint="Leave empty to just open a terminal">What should Claude do?</Label>
              <textarea className="field min-h-[76px] resize-y" value={prompt} maxLength={20000} onChange={(e) => setPrompt(e.target.value)} placeholder="Sort these files by month" />
            </label>

            <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1 pl-4 pr-1">
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-medium">Let Claude work without asking</div>
                <div className="text-xs text-muted">{bypass ? "On: Claude edits files and runs commands without stopping to ask." : "Off: Claude stops and waits for you before it edits files or runs commands."}</div>
              </div>
              <Switch checked={bypass} onChange={setBypass} label="Let Claude work without asking" />
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

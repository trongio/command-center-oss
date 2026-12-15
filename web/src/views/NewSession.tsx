import { useEffect, useState } from "react";
import { Sheet, useUi } from "../components/overlay";
import { Button, Kbd, Label, Switch, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import type { Preset } from "../lib/ctx";
import { useApp } from "../lib/ctx";
import { projectsOf } from "../lib/format";
import { usePref } from "../lib/prefs";
import { usedWords } from "../lib/usage";

export function NewSessionSheet({ open, preset, onClose }: { open: boolean; preset?: Preset; onClose: () => void }) {
  const { st, attach } = useApp();
  const projects = projectsOf(st);
  const { toast } = useUi();
  const [savedBypass, saveBypass] = usePref("cc.bypass", false);
  const [repo, setRepo] = useState("");
  const [acct, setAcct] = useState("");
  const [prompt, setPrompt] = useState("");
  const [name, setName] = useState("");
  const [bypass, setBypass] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRepo(preset?.repo && projects.some((r) => r.name === preset.repo) ? preset.repo : projects[0]?.name ?? "");
    setPrompt(preset?.prompt ?? "");
    setName(preset?.name ?? "");
    setAcct("");
    // A prompt made from a task card or an issue points Claude at text others may have written: never without asking unless you say so now.
    setBypass(savedBypass && !preset?.prompt);
    // Only when the sheet opens; later state updates must not reset what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preset]);

  const label = (id: string | null) => st.accounts.find((a) => a.id === id)?.label ?? id ?? "";
  const repoAccount = st.repos.find((r) => r.name === repo)?.account ?? null;
  // The project's own account until another one is picked here. Nothing chooses by how much an account has used.
  const chosen = acct || repoAccount || "";

  // Session names allow letters, digits, dot, underscore and dash. Anything else becomes a dash, shown as you type.
  const cleanName = name.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  const submit = async () => {
    if (!repo || busy) return;
    setBusy(true);
    try {
      const r = await call(api.sessions.$post({ json: { repo, account: chosen, prompt: prompt.trim() || undefined, name: cleanName || undefined, bypass } }));
      if (!preset?.prompt) saveBypass(bypass);
      toast(st.demo ? "Demo mode: nothing was started" : `Started on ${label(r.account)}`);
      onClose();
      // Straight into its terminal, the same as New terminal on a project.
      if (r.id) attach({ account: r.account, id: r.id, kind: "background", cwd: "", startedAt: Date.now(), needsYou: false });
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };

  const options = st.accounts.map((a) => ({ id: a.id, title: a.id === repoAccount ? `${a.label} (project's)` : a.label, sub: usedWords(st.usage.find((u) => u.account === a.id)), color: a.color }));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New session"
      icon="terminal"
      footer={
        <>
          <Button variant="primary" size="lg" className="w-full" icon="play" busy={busy} disabled={!repo} onClick={submit}>
            {prompt.trim() ? "Start and open its terminal" : "Open a terminal"}
          </Button>
          <span className="basis-full text-center text-xs text-muted max-sm:hidden">
            <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd> starts it from anywhere in this form
          </span>
        </>
      }
    >
      {projects.length === 0 ? (
        <p className="py-6 text-center text-muted">Add a project in Settings first.</p>
      ) : (
        <div className="grid gap-5" onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && (e.preventDefault(), void submit())}>
          <label className="block">
            <Label>Project</Label>
            <select className="field font-mono text-[14px]" value={repo} onChange={(e) => (setRepo(e.target.value), setAcct(""))}>
              {projects.map((r) => (
                <option key={r.name}>{r.name}</option>
              ))}
            </select>
          </label>

          <div>
            <Label>Account</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Account">
              {options.map((o) => (
                <button
                  key={o.id}
                  role="radio"
                  aria-checked={chosen === o.id}
                  onClick={() => setAcct(o.id)}
                  className={cx(
                    "flex min-h-[60px] min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors",
                    chosen === o.id ? "border-accent bg-accent-soft" : "border-line bg-surface-2 hover:border-line-strong",
                  )}
                >
                  <span className="flex items-center gap-2 text-[15px] font-medium">
                    <span className="size-2 rounded-full" style={{ background: o.color }} />
                    {o.title}
                  </span>
                  <span className="truncate text-xs text-muted">{o.sub}</span>
                </button>
              ))}
            </div>
          </div>

          <label className="block">
            <Label hint="Leave empty to just open a terminal">What should Claude do?</Label>
            <textarea className="field min-h-[132px] resize-y" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Fix the flaky checkout test and open a draft PR" autoFocus={!preset?.prompt} />
          </label>

          <label className="block">
            <Label hint="Optional">Name</Label>
            <input className="field font-mono text-[14px]" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} placeholder="checkout-flaky-test" aria-describedby="cc-name-note" />
            <span id="cc-name-note" className="mt-1.5 block text-xs text-muted" aria-live="polite">
              {cleanName && cleanName !== name ? (
                <>
                  It will be called <span className="font-mono font-medium text-fg">{cleanName}</span> (names use letters, digits, dots and dashes).
                </>
              ) : (
                "A short name to find it by. Leave it empty and Claude names it."
              )}
            </span>
          </label>

          <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1 pl-4 pr-1">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-medium">Let Claude work without asking</div>
              <div className="text-xs text-muted">{bypass ? "On: Claude edits files and runs commands without stopping to ask." : "Off: Claude stops and waits for you before it edits files or runs commands."}</div>
            </div>
            <Switch checked={bypass} onChange={setBypass} label="Let Claude work without asking" />
          </div>
        </div>
      )}
    </Sheet>
  );
}

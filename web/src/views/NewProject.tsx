import { useEffect, useRef, useState } from "react";
import type { Job, Step } from "../../../src/projects";
import { TEMPLATES, type TemplateId, aboutProblem, cloneUrlProblem, nameFromUrl, nameProblem } from "../../../src/project-rules";
import { Sheet, useUi } from "../components/overlay";
import { repoFill, repoInk } from "../components/repo";
import { Button, Icon, Label, Swatches, Switch, cx } from "../components/ui";
import type { IconName } from "../icon-names";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { REPO_PALETTE, hashColor, monogram } from "../lib/repo";
import { usedWords } from "../lib/usage";

const EVENT = "cc:new-project";
/** Opens the New project wizard from anywhere (sidebar button, command palette). */
export const openNewProject = () => window.dispatchEvent(new CustomEvent(EVENT));

type Form = { name: string; about: string; template: TemplateId; cloneUrl: string; account: string; github: boolean; remote: boolean; trust: boolean; color: string | null; logo: string | null };
const EMPTY: Form = { name: "", about: "", template: "empty", cloneUrl: "", account: "", github: false, remote: false, trust: false, color: null, logo: null };
const DEMO_FORM: Form = { ...EMPTY, name: "trail-maps", about: "Offline trail maps for weekend hikers.", template: "bun", account: "personal", github: true };

const TEMPLATE_ICON: Record<TemplateId, { icon: IconName; style?: "solid" | "brands" }> = {
  empty: { icon: "folder" },
  laravel: { icon: "server" },
  bun: { icon: "bolt" },
  static: { icon: "file-lines" },
  remotion: { icon: "play" },
  clone: { icon: "github", style: "brands" },
};

const STEPS = ["What is it?", "Start from", "Set it up"];

/** Lowercase letters, digits and dashes as you type; a space becomes a dash. */
const typedName = (v: string) => v.toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-{2,}/g, "-").slice(0, 40);

function Choice({ on, onClick, children, className }: { on: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cx("flex min-h-[60px] min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2.5 text-left transition-colors", on ? "border-accent bg-accent-soft" : "border-line bg-surface-2 hover:border-line-strong", className)}
    >
      {children}
    </button>
  );
}

const Problem = ({ children }: { children: React.ReactNode }) => (children ? <p className="mt-1.5 text-sm text-fail" role="alert">{children}</p> : null);

/** The tile a project gets: its logo, or two letters in its colour. */
function Tile({ name, color, logo }: { name: string; color: string; logo: string | null }) {
  if (logo) return <img src={logo} alt="" className="size-12 shrink-0 rounded-xl object-cover" />;
  return (
    <span className="grid size-12 shrink-0 select-none place-items-center rounded-xl font-mono text-[17px] font-semibold" style={{ color: repoInk(color), background: repoFill(color, 18), boxShadow: `inset 0 0 0 1px ${repoFill(color, 34)}` }} aria-hidden>
      {monogram(name || "new")}
    </span>
  );
}

const STEP_LOOK: Record<Step["status"], { icon: IconName; cls: string; spin?: boolean; style?: "regular" }> = {
  pending: { icon: "circle", cls: "text-faint", style: "regular" },
  running: { icon: "circle-notch", cls: "text-work", spin: true },
  done: { icon: "circle-check", cls: "text-done" },
  skipped: { icon: "circle-exclamation", cls: "text-signal" },
  failed: { icon: "circle-xmark", cls: "text-fail" },
};

function Progress({ job, onRetryGithub, retrying }: { job: Job; onRetryGithub: () => void; retrying: boolean }) {
  return (
    <ol className="grid gap-0.5" aria-live="polite">
      {job.steps.map((s) => {
        const look = STEP_LOOK[s.status];
        return (
          <li key={s.id} className="flex gap-3 py-2">
            <Icon name={look.icon} style={look.style} spin={look.spin} className={cx("mt-[3px] w-4 text-[15px]", look.cls)} />
            <div className="min-w-0 flex-1">
              <div className={cx("text-[15px]", s.status === "pending" ? "text-muted" : "font-medium text-fg")}>
                {s.label}
                {s.status === "skipped" && <span className="ml-2 text-sm font-normal text-signal">Skipped</span>}
              </div>
              {s.detail && s.status !== "pending" && <div className={cx("break-words text-sm", s.status === "failed" ? "text-fail" : "text-muted")}>{s.detail}</div>}
              {s.id === "github" && s.status === "skipped" && job.ok && (
                <Button size="sm" variant="outline" icon="rotate-right" className="mt-2" busy={retrying} onClick={onRetryGithub}>
                  Try GitHub again
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Mounted once in the app. Listens for openNewProject() and shows the wizard, then the live progress. */
export function NewProjectHost() {
  const { st, openTerminal, repoColor } = useApp();
  const { toast } = useUi();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Form>(EMPTY);
  const [taken, setTaken] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [retrying, setRetrying] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const set = (p: Partial<Form>) => setF((old) => ({ ...old, ...p }));

  useEffect(() => {
    const on = () => {
      setF(EMPTY);
      setStep(0);
      setJob(null);
      setTouched(false);
      setTaken(null);
      setOpen(true);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  // Demo mode only, for screenshots: #newproject, #newproject-2, #newproject-3 and #newproject-run.
  const demoDone = useRef(false);
  useEffect(() => {
    if (!st.demo || demoDone.current) return;
    demoDone.current = true;
    const m = /^#newproject(?:-(2|3|run))?$/.exec(location.hash);
    if (!m) return;
    setF(m[1] ? DEMO_FORM : { ...DEMO_FORM, template: "empty", github: false });
    setStep(m[1] === "2" ? 1 : m[1] ? 2 : 0);
    setOpen(true);
    if (m[1] === "run") void create(DEMO_FORM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.demo]);

  // Is the name free? Asked a moment after typing stops.
  const nameRule = nameProblem(f.name);
  useEffect(() => {
    setTaken(null);
    if (!open || nameRule) return;
    const t = setTimeout(() => {
      call(api.projects.check.$get({ query: { name: f.name } }))
        .then((r) => setTaken(r.ok ? null : r.problem))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [f.name, nameRule, open]);

  // Poll the job until it ends.
  useEffect(() => {
    if (!job || job.ok !== null) return;
    const t = setInterval(() => {
      call(api.projects.jobs[":id"].$get({ param: { id: job.id } }))
        .then((j) => setJob(j as Job))
        .catch(() => {});
    }, 400);
    return () => clearInterval(t);
  }, [job]);

  const nameBad = nameRule ?? taken;
  const aboutBad = aboutProblem(f.about);
  const urlBad = f.template === "clone" ? cloneUrlProblem(f.cloneUrl) : null;
  // One account: that one. Several: you choose, nothing is picked for you.
  const account = f.account || (st.accounts.length === 1 ? st.accounts[0].id : "");
  const stepOk = [!nameBad && !aboutBad, !urlBad, !!account][step];
  const color = f.color ?? (st.repos.some((r) => r.name === f.name) ? repoColor(f.name) : hashColor(f.name || "new"));
  const accounts = st.accounts.map((a) => ({ id: a.id, title: a.label, sub: usedWords(st.usage.find((u) => u.account === a.id)), color: a.color }));

  async function create(form: Form) {
    setBusy(true);
    try {
      const r = await call(api.projects.$post({ json: { name: form.name, about: form.about, template: form.template, cloneUrl: form.template === "clone" ? form.cloneUrl : undefined, account: form.account || (st.accounts.length === 1 ? st.accounts[0].id : undefined), github: form.github, remote: form.remote, trust: form.trust, color: form.color, logo: form.logo } }));
      setJob(await call(api.projects.jobs[":id"].$get({ param: { id: r.jobId } })) as Job);
    } catch (e) {
      toast("Could not start", true, errText(e));
    } finally {
      setBusy(false);
    }
  }

  const next = () => {
    setTouched(true);
    if (!stepOk) return;
    setTouched(false);
    if (step < 2) setStep(step + 1);
    else void create(f);
  };

  const pickLogo = (files: FileList | null) => {
    const picked = files?.[0];
    if (!picked) return;
    if (!/^image\/(png|jpeg|webp)$/.test(picked.type)) return toast("Use a PNG, JPEG or WebP image", true);
    if (picked.size > 512 * 1024) return toast("Keep the logo under 512 KB", true);
    const reader = new FileReader();
    reader.onload = () => set({ logo: String(reader.result) });
    reader.readAsDataURL(picked);
  };

  const retryGithub = async () => {
    if (!job) return;
    setRetrying(true);
    try {
      const r = await call(api.projects[":name"].github.$post({ param: { name: job.name } }));
      setJob({ ...job, steps: job.steps.map((s) => (s.id === "github" ? { ...s, status: r.status, detail: r.detail } : s)) });
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setRetrying(false);
    }
  };

  const close = () => setOpen(false);
  const running = job?.ok === null;
  const title = !job ? "New project" : running ? `Creating ${job.name}` : job.ok ? `${job.name} is ready` : `Could not create ${job.name}`;

  const footer = !job ? (
    <>
      {step > 0 && (
        <Button variant="ghost" icon="arrow-left" onClick={() => setStep(step - 1)}>
          Back
        </Button>
      )}
      <div className="flex-1" />
      <Button variant="primary" size="lg" className={cx(step === 0 && "w-full sm:w-auto")} busy={busy} onClick={next}>
        {step < 2 ? "Next" : `Create ${f.name}`}
        {step < 2 && <Icon name="arrow-right" />}
      </Button>
    </>
  ) : running ? (
    <p className="py-2 text-sm text-muted">You can close this. It keeps going, and the project appears in the list when it is done.</p>
  ) : job.ok ? (
    <>
      <Button variant="ghost" onClick={close}>
        Done
      </Button>
      <div className="flex-1" />
      <Button
        variant="primary"
        size="lg"
        icon="terminal"
        onClick={() => {
          close();
          if (st.demo) toast("Demo mode: nothing was created");
          else void openTerminal(job.name);
        }}
      >
        Open terminal in it
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={close}>
        Close
      </Button>
      <div className="flex-1" />
      <Button variant="primary" icon="arrow-left" onClick={() => setJob(null)}>
        Back to the form
      </Button>
    </>
  );

  return (
    <Sheet open={open} onClose={close} title={title} icon={job ? (running ? "circle-notch" : job.ok ? "circle-check" : "triangle-exclamation") : "folder-plus"} footer={footer}>
      {job ? (
        <div className="grid gap-3">
          {job.ok === false && job.error && <p className="rounded-xl border border-fail/30 bg-fail-soft px-3 py-2.5 text-[15px] text-fg">{job.error}</p>}
          <Progress job={job} onRetryGithub={retryGithub} retrying={retrying} />
        </div>
      ) : (
        <div className="grid gap-5">
          <div>
            <div className="flex gap-1.5" aria-hidden>
              {STEPS.map((s, i) => (
                <span key={s} className={cx("h-1 flex-1 rounded-full", i <= step ? "bg-accent" : "bg-line-strong")} />
              ))}
            </div>
            <p className="mt-2 text-sm text-muted">
              Step {step + 1} of 3: <span className="font-medium text-fg">{STEPS[step]}</span>
            </p>
          </div>

          {step === 0 && (
            <>
              <label className="block">
                <Label hint="Lowercase, with dashes">Name</Label>
                <input className="field font-mono text-[15px]" autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} value={f.name} onChange={(e) => set({ name: typedName(e.target.value) })} placeholder="trail-maps" aria-invalid={!!nameBad && (touched || !!f.name)} />
                <Problem>{(touched || f.name.length > 1) && nameBad}</Problem>
              </label>
              <label className="block">
                <Label hint={`${f.about.trim().length}/140`}>What is it, in one line?</Label>
                <input className="field" value={f.about} maxLength={140} onChange={(e) => set({ about: e.target.value })} placeholder="Offline trail maps for weekend hikers." />
                <Problem>{touched && aboutBad}</Problem>
              </label>
            </>
          )}

          {step === 1 && (
            <>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Template">
                {TEMPLATES.map((t) => (
                  <Choice key={t.id} on={f.template === t.id} onClick={() => set({ template: t.id })} className="min-h-[104px] justify-start gap-1">
                    <span className="flex items-center gap-2 text-[15px] font-medium">
                      <Icon name={TEMPLATE_ICON[t.id].icon} style={TEMPLATE_ICON[t.id].style} className={cx("w-4 text-[14px]", f.template === t.id ? "text-accent" : "text-muted")} />
                      {t.label}
                    </span>
                    <span className="text-[13px] leading-snug text-muted">{t.blurb}</span>
                    <span className="mt-auto max-w-full truncate font-mono text-[11px] text-faint">{t.how}</span>
                  </Choice>
                ))}
              </div>
              {f.template === "clone" && (
                <label className="block">
                  <Label>GitHub link</Label>
                  <input
                    className="field font-mono text-[14px]"
                    autoFocus
                    autoCapitalize="none"
                    spellCheck={false}
                    value={f.cloneUrl}
                    onChange={(e) => set({ cloneUrl: e.target.value.trim(), trust: false })}
                    placeholder="https://github.com/owner/repo"
                  />
                  <Problem>{(touched || f.cloneUrl.length > 8) && urlBad}</Problem>
                  {!urlBad && nameFromUrl(f.cloneUrl) !== f.name && <p className="mt-1.5 text-sm text-muted">It will be cloned into a folder called <span className="font-mono text-fg">{f.name}</span>.</p>}
                </label>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <Label>Which account runs Claude here?</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup">
                  {accounts.map((o) => (
                    <Choice key={o.id} on={account === o.id} onClick={() => set({ account: o.id })}>
                      <span className="flex items-center gap-2 text-[15px] font-medium">
                        <span className="size-2 rounded-full" style={{ background: o.color }} />
                        {o.title}
                      </span>
                      <span className="truncate text-xs text-muted">{o.sub}</span>
                    </Choice>
                  ))}
                </div>
                <Problem>{touched && !account && "Choose the account that works in this project."}</Problem>
              </div>

              {f.template === "clone" && (
                <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-4 pr-1">
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-medium">Let Claude work in this folder</div>
                    <div className="text-xs text-muted">{f.trust ? "On: Claude may read, change and run what is in it. Only for code you know." : "Off: open it the first time with New, Terminal in a folder. That asks you."}</div>
                  </div>
                  <Switch checked={f.trust} onChange={(trust) => set({ trust })} label="Let Claude work in this folder" />
                </div>
              )}

              <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-4 pr-1">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-medium">Reach it from the Claude app</div>
                  <div className="text-xs text-muted">{f.remote ? "On: you can start sessions in it from claude.ai/code and the Claude app." : "Off: only this page starts sessions in it. You can switch it on later in Settings."}</div>
                </div>
                <Switch checked={f.remote} onChange={(remote) => set({ remote })} label="Reach it from the Claude app" />
              </div>

              {f.template !== "clone" && (
                <div className="flex items-center gap-3 rounded-xl bg-surface-2 py-1.5 pl-4 pr-1">
                  <Icon name="github" style="brands" className="text-[18px] text-muted" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-medium">Private repo on GitHub</div>
                    <div className="text-xs text-muted">{f.github ? `Makes a private copy called ${f.name} on your GitHub account and keeps it up to date.` : "Off: it stays on this machine only."}</div>
                  </div>
                  <Switch checked={f.github} onChange={(github) => set({ github })} label="Private repo on GitHub" />
                </div>
              )}

              <div>
                <Label hint="Optional">Colour and logo</Label>
                <div className="flex items-start gap-3">
                  <Tile name={f.name} color={color} logo={f.logo} />
                  <div className="min-w-0 flex-1">
                    <Swatches label="Colour" size="md" colors={REPO_PALETTE} value={f.color} onPick={(hex) => set({ color: hex })} />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button size="sm" variant={f.color ? "outline" : "quiet"} onClick={() => set({ color: null })}>
                        {f.color ? "Pick one for me" : "Picked for you"}
                      </Button>
                      <Button size="sm" variant="outline" icon={f.logo ? "xmark" : "plus"} onClick={() => (f.logo ? set({ logo: null }) : file.current?.click())}>
                        {f.logo ? "Remove logo" : "Add a logo"}
                      </Button>
                      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => (pickLogo(e.target.files), (e.target.value = ""))} />
                    </div>
                  </div>
                </div>
              </div>

              <p className="rounded-xl border border-line px-3 py-2.5 text-sm text-muted">
                <span className="font-mono text-fg">{f.name}</span> starts as <span className="text-fg">{TEMPLATES.find((t) => t.id === f.template)?.label}</span>, with notes for Claude (CLAUDE.md) and a first saved version.
              </p>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

import { useCallback, useEffect, useState } from "react";
import type { UpdateStatus } from "../../../src/update";
import { useUi } from "../components/overlay";
import { Button, Icon, Label, SectionHead, Switch } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { useNow } from "../lib/live";
import { agoWords } from "../lib/words";

const BUSY: Record<Exclude<UpdateStatus["phase"], "idle">, string> = {
  checking: "Looking for a newer version",
  preparing: "Building the newer version beside this one. This can take a minute or two.",
  restarting: "Restarting into the newer version. The page comes back by itself.",
};

function Changes({ title, list, notes }: { title: string; list: { sha: string; subject: string }[]; notes: string[] }) {
  return (
    <div className="px-4 py-3">
      <Label>{title}</Label>
      <ul className="grid gap-1 text-sm">
        {list.map((c) => (
          <li key={c.sha} className="flex min-w-0 gap-2.5">
            <span className="shrink-0 font-mono text-xs leading-5 text-faint">{c.sha}</span>
            <span className="min-w-0 break-words">{c.subject}</span>
          </li>
        ))}
      </ul>
      {notes.map((n) => (
        <p key={n} className="mt-2 flex items-start gap-2 text-sm text-muted">
          <Icon name="circle-exclamation" className="mt-1 text-[12px] text-signal" /> {n}
        </p>
      ))}
    </div>
  );
}

/** Settings, Updates: the version that runs, the last check, what changed, the switch and "Update now". */
export function UpdatesGroup() {
  const { st, conn } = useApp();
  const { toast, confirm } = useUi();
  const now = useNow(15_000);
  const [u, setU] = useState<UpdateStatus | null>(null);
  const load = useCallback(() => {
    call(api.updates.$get())
      .then(setU)
      .catch(() => {});
  }, []);
  const busy = !!u && u.phase !== "idle";
  // Again when the page reconnects: that is what an update looks like from here.
  useEffect(() => {
    if (conn !== "live") return;
    load();
    const t = setInterval(load, busy ? 1_500 : 30_000);
    return () => clearInterval(t);
  }, [load, busy, conn]);
  if (!u) return null;

  const run = async () => {
    let endShells = false;
    if (u.supervised && u.shells > 0) {
      const many = u.shells > 1;
      if (!(await confirm({ title: "Update and restart now?", body: `Updating restarts Command Center, which ends the ${many ? `${u.shells} plain shells` : "plain shell"} you have open. Claude sessions keep running.`, action: "Update now" }))) return;
      endShells = true;
    }
    try {
      await call(api.updates.run.$post({ json: { endShells } }));
      if (st.demo) return toast("Demo mode: nothing was checked");
      setU({ ...u, phase: "checking" });
    } catch (e) {
      toast("Could not start the update", true, errText(e));
    }
  };
  const setEnabled = async (enabled: boolean) => {
    try {
      await call(api.updates.settings.$post({ json: { enabled } }));
      if (st.demo) return toast("Demo mode: nothing was changed");
      setU({ ...u, enabled });
    } catch (e) {
      toast(errText(e), true);
    }
  };
  const back = u.last?.result === "rolled-back";

  return (
    <section className="flex flex-col gap-2" aria-label="Updates">
      <SectionHead title="Updates" />
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1 basis-40">
            <div className="font-medium">
              Version <span className="font-mono text-[14px]">{u.version.sha || "unknown"}</span>
              {u.version.date && <span className="font-normal text-muted"> from {u.version.date}</span>}
            </div>
            <div className="text-sm text-muted" role="status">
              {busy ? BUSY[u.phase as keyof typeof BUSY] : (u.notSetUp ?? (u.lastCheck ? `${u.lastCheck.message} Checked ${agoWords(u.lastCheck.at, now)} ago.` : "Not checked yet since it was installed."))}
            </div>
            {!busy && u.ready && !u.supervised && <div className="mt-1 text-sm text-fg">Stop Command Center and start it again to use the newer version.</div>}
            {!busy && u.ready && u.supervised && <div className="mt-1 text-sm text-fg">It is used from the next start, or press Update now.</div>}
          </div>
          <Button size="sm" variant={u.ready ? "primary" : "outline"} icon="arrows-rotate" busy={busy} disabled={!!u.notSetUp} onClick={run}>
            Update now
          </Button>
        </div>
        {back && (
          <p className="flex items-start gap-2 px-4 py-3 text-sm text-fg" role="alert">
            <Icon name="triangle-exclamation" className="mt-1 text-[12px] text-fail" />
            <span className="min-w-0 break-words">
              The update to <span className="font-mono text-[13px]">{u.last!.sha}</span> did not work, so the version before it runs again: {u.last!.reason}
            </span>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1 basis-40">
            <div className="font-medium">Update by itself</div>
            <div className="text-sm text-muted">After each start it gets what is new on the project's main branch, checks its signature, builds and tests it, and restarts into it. That runs the project's code on this computer without asking. Claude sessions keep running.</div>
          </div>
          <Switch checked={u.enabled} onChange={setEnabled} label="Update by itself" />
        </div>
        {u.ready ? <Changes title="New in the version that is ready" list={u.ready.changes} notes={u.ready.notes} /> : u.last?.result === "updated" && <Changes title={`Changed ${agoWords(u.last.at, now)} ago`} list={u.last.changes} notes={u.last.notes} />}
        <p className="break-all px-4 py-2.5 text-xs text-faint">From {u.source}</p>
      </div>
    </section>
  );
}

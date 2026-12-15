import { useState } from "react";
import type { RcHost } from "../../../src/types";
import { type MenuItem, Sheet, useUi } from "../components/overlay";
import { Switch, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";

export function OutputSheet({ out, onClose }: { out: { title: string; text: string } | null; onClose: () => void }) {
  return (
    <Sheet open={!!out} onClose={onClose} title={out?.title} icon="file-lines" wide>
      <pre className="scroll-thin max-h-[65dvh] overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--term-bg)] p-4 font-mono text-[12.5px] leading-relaxed text-[#dfe5ef]">
        {out?.text || "(no output)"}
      </pre>
    </Sheet>
  );
}

const sentenceState = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : "Unknown");

/**
 * A project's Claude app switch (Claude Code's Remote Control), for the project's row in Settings.
 * The switch says on or off by itself; the words beside it appear only when it is on but not
 * running (starting, or failed).
 */
export function RemoteSwitch({ r }: { r: RcHost }) {
  const { st } = useApp();
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const trouble = r.wanted && !r.active ? (r.state === "activating" ? "Starting" : sentenceState(r.state)) : null;
  const toggle = async (wanted: boolean) => {
    setBusy(true);
    try {
      const res = await call(api.rc[":repo"].$post({ param: { repo: r.repo }, json: { wanted } }));
      res.ok ? toast(st.demo ? "Demo mode: nothing was changed" : `${r.repo} is ${wanted ? "now reachable from the Claude app" : "no longer reachable from the Claude app"}`) : toast(`Could not switch ${r.repo}`, true, res.output);
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex shrink-0 items-center gap-1 text-sm text-muted" title="Start and steer sessions in this project from claude.ai/code or the Claude app on your phone. Claude Code calls this Remote Control.">
      Claude app
      {trouble && <span className={cx("ml-1 text-[13px] font-medium", trouble === "Starting" ? "text-work" : "text-fail")}>{trouble}</span>}
      <Switch checked={r.wanted} onChange={toggle} label={`Reach ${r.repo} from the Claude app`} disabled={busy} />
    </span>
  );
}

/** Restart and log for a project's Claude app link, as menu items, and the sheet the log opens in. */
export function useRemoteMenu() {
  const { toast } = useUi();
  const [out, setOut] = useState<{ title: string; text: string } | null>(null);
  const items = (r: RcHost | undefined): MenuItem[] =>
    r
      ? [
          {
            label: "Restart its Claude app link",
            icon: "rotate-right",
            hidden: !r.wanted,
            onSelect: async () => {
              try {
                const res = await call(api.rc[":repo"].restart.$post({ param: { repo: r.repo } }));
                res.ok ? toast(`Restarted ${r.repo}`) : toast(`Restart failed for ${r.repo}`, true, res.output);
              } catch (e) {
                toast(errText(e), true);
              }
            },
          },
          {
            label: "Show its Claude app log",
            icon: "file-lines",
            onSelect: async () => {
              try {
                const res = await call(api.rc[":repo"].logs.$get({ param: { repo: r.repo } }));
                setOut({ title: `${r.repo}: Claude app log`, text: res.output });
              } catch (e) {
                toast(errText(e), true);
              }
            },
          },
        ]
      : [];
  return { items, sheet: <OutputSheet out={out} onClose={() => setOut(null)} /> };
}

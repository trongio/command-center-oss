import { useCallback, useRef, useState } from "react";
import { api, call, errText } from "../lib/api";
import { Button, Chip, Icon, Label, cx } from "./ui";

type Listing = { path: string; label: string; home: string; parent: string | null; crumbs: { name: string; path: string }[]; dirs: { name: string; git: boolean }[]; truncated: boolean; recent: { path: string; label: string; account: string; at: number }[] };
export type FolderCheck = { path: string; label: string; git: boolean; repo: string | null; canAdd: boolean; name: string; suggested: string | null; lastUsed: string | null; accounts: { id: string; trusted: boolean }[] };

/** Where a folder picker stands: the folder on screen and what the server says about it. One request at a time counts. */
export function useFolder() {
  const [at, setAt] = useState<Listing | null>(null);
  const [check, setCheck] = useState<FolderCheck | null>(null);
  const [typed, setTyped] = useState("");
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const go = useCallback(async (path: string | undefined, showHidden: boolean) => {
    const mine = ++seq.current;
    setHidden(showHidden);
    setLoading(true);
    try {
      const l = await call(api.folders.$get({ query: { ...(path ? { path } : {}), ...(showHidden ? { hidden: "1" as const } : {}) } }));
      if (mine !== seq.current) return;
      setAt(l);
      setTyped(l.label);
      setError("");
      setCheck(null);
      const c = await call(api.folders.check.$get({ query: { path: l.path } }));
      if (mine === seq.current) setCheck(c);
    } catch (e) {
      if (mine === seq.current) setError(errText(e));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);
  /** Back to the start, at a folder when one is given. */
  const reset = useCallback(
    (path?: string) => {
      setAt(null);
      setCheck(null);
      setError("");
      void go(path, false);
    },
    [go],
  );
  return { at, check, typed, setTyped, hidden, error, loading, go, reset };
}

/** Type or paste a path, take one used lately, or walk the folders under the home folder. */
export function FolderBrowser({ f, empty }: { f: ReturnType<typeof useFolder>; empty: string }) {
  const { at, typed, setTyped, hidden, error, loading, go } = f;
  return (
    <>
      <form
        className="block"
        onSubmit={(e) => {
          e.preventDefault();
          void go(typed.trim() || "~", hidden);
        }}
      >
        <Label hint="Under your home folder">Folder</Label>
        <div className="flex gap-2">
          <input className="field min-w-0 flex-1 font-mono text-[14px]" value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="~/Documents" aria-label="Folder path" aria-invalid={!!error} />
          <Button type="submit" variant="quiet" disabled={loading}>
            Go
          </Button>
        </div>
        {error && (
          <p className="mt-1.5 text-sm text-fail" role="alert">
            {error}
          </p>
        )}
      </form>

      {at && at.recent.length > 0 && (
        <div>
          <Label>Used lately</Label>
          <div className="flex flex-wrap gap-2">
            {at.recent.slice(0, 6).map((r) => (
              <button key={r.path} onClick={() => void go(r.path, hidden)} className={cx("inline-flex h-9 max-w-full items-center gap-2 rounded-full border px-3.5 font-mono text-[13px] transition-colors", r.path === at.path ? "border-accent/60 bg-accent-soft text-fg" : "border-line bg-surface text-muted hover:text-fg")}>
                <Icon name="clock" className="text-[10px] text-faint" />
                <span className="truncate">{r.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {at && (
        <div>
          <div className="mb-1.5 flex min-h-9 flex-wrap items-center gap-x-1 gap-y-1 text-sm">
            <nav aria-label="Folders above this one" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-0.5">
              {at.crumbs.map((c, i) => (
                <span key={c.path} className="inline-flex min-w-0 items-center">
                  {i > 0 && <Icon name="chevron-right" className="mx-0.5 text-[8px] text-faint" />}
                  <button onClick={() => void go(c.path, hidden)} aria-current={c.path === at.path ? "location" : undefined} className={cx("min-h-9 truncate rounded-md px-1.5 font-medium hover:bg-raised", c.path === at.path ? "text-fg" : "text-muted")}>
                    {c.name}
                  </button>
                </span>
              ))}
            </nav>
            <Chip on={hidden} onClick={() => void go(at.path, !hidden)}>
              Hidden folders
            </Chip>
          </div>
          <ul className="scroll-thin max-h-[236px] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface-2" aria-label={`Folders in ${at.label}`} aria-busy={loading}>
            {at.dirs.length === 0 && <li className="px-3 py-4 text-sm text-muted">{empty}</li>}
            {at.dirs.map((d) => (
              <li key={d.name}>
                <button onClick={() => void go(`${at.path}/${d.name}`, hidden)} className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-[15px] hover:bg-raised">
                  <Icon name="folder" style="regular" className="w-4 text-[14px] text-muted" />
                  <span className="min-w-0 flex-1 truncate">{d.name}</span>
                  {d.git && <Icon name="code-branch" className="text-[11px] text-faint" label="Has a git repository" />}
                  <Icon name="chevron-right" className="text-[9px] text-faint" />
                </button>
              </li>
            ))}
            {at.truncated && <li className="px-3 py-2 text-xs text-muted">Only the first {at.dirs.length} folders are shown. Type the path to go to another one.</li>}
          </ul>
        </div>
      )}
    </>
  );
}

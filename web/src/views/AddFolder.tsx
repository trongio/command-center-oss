import { useEffect, useRef, useState } from "react";
import { FolderBrowser, useFolder } from "../components/FolderBrowser";
import { Sheet, useUi } from "../components/overlay";
import { Button, Icon, Label, Segmented, cx } from "../components/ui";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { projectsOf } from "../lib/format";

const EVENT = "cc:add-folder";
/** Opens "Add a folder" from anywhere: an existing folder becomes a project. */
export const openAddFolder = () => window.dispatchEvent(new CustomEvent(EVENT));

type Mode = "found" | "browse";

/**
 * Makes folders that already exist projects: tick repositories found on this computer, or pick any
 * folder under the home folder. Asks before an account may work in a folder it does not know. Mounted once.
 */
export function AddFolderHost() {
  const { st } = useApp();
  const { toast, confirm } = useUi();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("browse");
  const [found, setFound] = useState<{ path: string; label: string }[] | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [acct, setAcct] = useState("");
  const [busy, setBusy] = useState(false);
  const folder = useFolder();
  const { reset } = folder;

  const first = projectsOf(st).length === 0;
  useEffect(() => {
    const on = () => {
      setTicked([]);
      setAcct("");
      setFound(null);
      setMode(first ? "found" : "browse");
      setOpen(true);
      reset();
      call(api.folders.suggest.$get())
        .then((r) => {
          setFound(r.found);
          if (!r.found.length) setMode("browse");
        })
        .catch(() => (setFound([]), setMode("browse")));
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [reset, first]);
  // Demo mode only, for screenshots: #addfolder and #addfolder-browse.
  const demoDone = useRef(false);
  useEffect(() => {
    if (!st.demo || demoDone.current) return;
    demoDone.current = true;
    const m = /^#addfolder(-browse)?$/.exec(location.hash);
    if (!m) return;
    openAddFolder();
    if (!m[1]) setTimeout(() => setMode("found"), 0);
  }, [st.demo]);

  const account = acct || (st.accounts.length === 1 ? st.accounts[0].id : mode === "browse" ? (folder.check?.suggested ?? "") : "");
  const label = st.accounts.find((a) => a.id === account)?.label ?? "";
  const { at, check } = folder;
  const paths = mode === "found" ? ticked : at && check?.canAdd ? [at.path] : [];
  const why = mode === "browse" && check && !check.canAdd ? (check.repo ? `This is already the project ${check.repo}.` : "Pick a folder in here: the whole home folder cannot be a project.") : !account && paths.length ? "Choose the account that works there." : null;

  const add = async (trust = false): Promise<void> => {
    if (!paths.length || !account || busy) return;
    setBusy(true);
    try {
      const r = await call(api.folders.projects.$post({ json: { paths, account, ...(trust ? { trust: true } : {}) } }));
      if (r.needsTrust.length) {
        setBusy(false);
        const many = r.needsTrust.length > 1;
        const yes = await confirm({
          title: many ? "Let Claude work in these folders?" : "Let Claude work in this folder?",
          body: (
            <>
              <span className="mb-2 block max-h-40 overflow-y-auto break-all font-mono text-[13px] text-fg">
                {r.needsTrust.map((p) => (
                  <span key={p} className="block">
                    {p}
                  </span>
                ))}
              </span>
              {many ? "They are" : "It is"} new to {label}. Claude will be able to read and change the files in {many ? "them" : "it"} and run commands there. Say yes only for folders you know.
            </>
          ),
          action: many ? `Yes, add ${r.needsTrust.length === paths.length ? "them" : "them all"}` : "Yes, add it",
        });
        if (yes) return add(true);
        return;
      }
      toast(st.demo ? "Demo mode: nothing was added" : r.added.length === 1 ? `${r.added[0]} is a project now` : `${r.added.length} projects added`);
      setOpen(false);
    } catch (e) {
      toast("Could not add it", true, errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={() => setOpen(false)}
      title="Add a folder"
      icon="folder-plus"
      footer={
        <>
          {why && (
            <span className="basis-full text-sm text-muted" role="status">
              {why}
            </span>
          )}
          <Button variant="primary" size="lg" className="w-full" icon="folder-plus" busy={busy} disabled={!paths.length || !account || (mode === "browse" && !!folder.error)} onClick={() => void add()}>
            {mode === "found" && ticked.length > 1 ? `Add ${ticked.length} projects` : mode === "browse" && check?.canAdd ? `Add ${check.name}` : "Add as a project"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 outline-none" tabIndex={-1} data-autofocus>
        <p className="text-sm text-muted">A folder you already have becomes a project: one click opens Claude Code in it. Nothing in the folder is changed or moved.</p>
        {found !== null && found.length > 0 && (
          <Segmented<Mode>
            label="Where from"
            value={mode}
            onChange={setMode}
            options={[
              { value: "found", label: `Found here (${found.length})` },
              { value: "browse", label: "Pick a folder" },
            ]}
          />
        )}
        {mode === "found" ? (
          found === null ? (
            <p className="flex items-center gap-2 text-sm text-muted" role="status">
              <Icon name="circle-notch" spin /> Looking for code in your home folder
            </p>
          ) : (
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-muted">Git repositories in your home folder</legend>
              <ul className="scroll-thin max-h-[320px] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface-2">
                {found.map((r) => (
                  <li key={r.path}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-[15px] hover:bg-raised">
                      <input type="checkbox" className="size-5 shrink-0 accent-[var(--accent)]" checked={ticked.includes(r.path)} onChange={(e) => setTicked((l) => (e.target.checked ? [...l, r.path] : l.filter((p) => p !== r.path)))} />
                      <span className="min-w-0 flex-1 truncate font-mono text-[14px]">{r.label}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )
        ) : (
          <FolderBrowser f={folder} empty="No folders in here. You can still add this one." />
        )}
        {st.accounts.length > 1 && (
          <div>
            <Label>Account</Label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Account">
              {st.accounts.map((a) => (
                <button key={a.id} role="radio" aria-checked={account === a.id} onClick={() => setAcct(a.id)} className={cx("flex min-h-11 min-w-0 items-center gap-2 rounded-xl border px-3 text-left text-[15px] font-medium transition-colors", account === a.id ? "border-accent bg-accent-soft" : "border-line bg-surface-2 hover:border-line-strong")}>
                  <span className="size-2 shrink-0 rounded-full" style={{ background: a.color }} />
                  <span className="truncate">{a.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}

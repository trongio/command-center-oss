import { useCallback, useEffect, useRef, useState } from "react";
import type { Picked } from "../lib/clipboard";
import { errText } from "../lib/api";
import { type Problem, accept, canShow, showName, uploadFile } from "../lib/upload";
import { Icon, IconButton } from "./ui";

/** A picture this browser cannot draw leaves its place empty instead of showing a broken one. */
export const hide = (e: React.SyntheticEvent<HTMLImageElement>) => void (e.currentTarget.style.visibility = "hidden");

type Adding = {
  /** The file on its way, or null when all are done. */
  now: { name: string; at: number; of: number; part: number } | null;
  /** A small look at the picture, when the file is one. */
  url: string | null;
  added: number;
  problems: Problem[];
};

/**
 * Adds files to a session's message: one upload at a time, in the order they were given. `onPath` gets
 * each file's path as it lands and `onDone` runs when the last one has. Leaving the session stops them.
 */
export function useAddFiles(acct: string, id: string, onPath: (path: string) => void, onDone: () => void) {
  const [adding, setAdding] = useState<Adding | null>(null);
  const cb = useRef({ onPath, onDone });
  cb.current = { onPath, onDone };
  const queue = useRef<File[]>([]);
  const job = useRef<{ stop: AbortController; at: number; of: number; added: number; problems: Problem[] } | null>(null);
  const look = useRef<string | null>(null);
  const setLook = useCallback((f: Blob | null) => {
    if (look.current) URL.revokeObjectURL(look.current);
    return (look.current = f ? URL.createObjectURL(f) : null);
  }, []);
  const clear = useCallback(() => {
    queue.current = [];
    job.current?.stop.abort();
    job.current = null;
    setLook(null);
    setAdding(null);
  }, [setLook]);
  const add = useCallback(
    async (picked: Picked) => {
      const { files, problems } = accept(picked);
      if (!files.length && !problems.length) return;
      queue.current.push(...files);
      const running = job.current;
      if (running) {
        running.of += files.length;
        running.problems.push(...problems);
        return setAdding((a) => a && { ...a, now: a.now && { ...a.now, of: running.of }, problems: [...running.problems] });
      }
      const j = { stop: new AbortController(), at: 0, of: files.length, added: 0, problems };
      job.current = j;
      for (let file = queue.current.shift(); file; file = queue.current.shift()) {
        const now = { name: showName(file.name), at: ++j.at, of: j.of, part: 0 };
        setAdding({ now, url: setLook(canShow(file) ? file : null), added: j.added, problems: [...j.problems] });
        try {
          const path = await uploadFile({ acct, id }, file, { signal: j.stop.signal, onProgress: (part) => job.current === j && setAdding((a) => (a?.now ? { ...a, now: { ...a.now, part } } : a)) });
          if (job.current !== j) return;
          j.added++;
          cb.current.onPath(path);
        } catch (e) {
          if (job.current !== j) return;
          j.problems.push({ name: now.name, why: errText(e) });
          setLook(null);
        }
      }
      job.current = null;
      setAdding({ now: null, url: look.current, added: j.added, problems: [...j.problems] });
      if (j.added) cb.current.onDone();
    },
    [acct, id, setLook],
  );
  useEffect(() => clear, [acct, id, clear]);
  // What went well goes away by itself; what did not stays until you have read it.
  const settled = !!adding && !adding.now && !adding.problems.length;
  useEffect(() => {
    if (!settled) return;
    const t = setTimeout(clear, 4000);
    return () => clearTimeout(t);
  }, [settled, clear]);
  return { adding, add, clear };
}

/** What is being added to the message, how far it is, and what could not be. Sits at the top of a terminal. */
export function AddingCard({ adding, onClose }: { adding: Adding; onClose: () => void }) {
  const { now, url, added, problems } = adding;
  const percent = now ? Math.round(now.part * 100) : 100;
  return (
    <div data-adding className="absolute left-3 top-3 z-[8] flex max-w-[min(26rem,calc(100%-24px))] animate-pop flex-col gap-1 rounded-xl border border-[var(--term-line)] bg-[var(--term-bar)] p-1.5 text-[13px] text-[var(--term-fg)] shadow-[0_10px_30px_-10px_rgb(0_0_0/0.5)]">
      {(now || added > 0) && (
        <div className="flex items-center gap-3">
          {url ? <img src={url} alt="" onError={hide} className="size-12 shrink-0 rounded-lg object-cover" /> : <Icon name={now ? "circle-notch" : "file-lines"} spin={!!now} className="ml-2.5 shrink-0 text-[14px] text-[var(--term-muted)]" />}
          <div className="min-w-0 flex-1 pr-1.5">
            <div role="status" className="flex min-w-0 gap-1.5">
              {now ? (
                <>
                  <span className="min-w-0 truncate">Adding {now.name}</span>
                  {now.of > 1 && (
                    <span className="shrink-0 text-[var(--term-muted)] tabular">
                      {now.at} of {now.of}
                    </span>
                  )}
                </>
              ) : (
                <span>
                  <span className="font-medium">{added === 1 ? "File added." : `${added} files added.`}</span> <span className="text-[var(--term-muted)]">{added === 1 ? "Its path is" : "Their paths are"} in your message.</span>
                </span>
              )}
            </div>
            {now && (
              <div className="mt-1.5 h-1 w-44 max-w-full overflow-hidden rounded-full bg-[var(--term-key)]" role="progressbar" aria-label={`Adding ${now.name}`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-[var(--ansi-4)] transition-[width] duration-150" style={{ width: `${percent}%` }} />
              </div>
            )}
          </div>
          {(now || !problems.length) && <IconButton icon="xmark" label={now ? "Stop adding" : "Close"} onClick={onClose} className="!text-[var(--term-muted)] hover:!bg-[var(--term-key)] hover:!text-[var(--term-fg)]" />}
        </div>
      )}
      {problems.length > 0 && (
        <div className="flex items-start gap-2 pl-2">
          <ul role="alert" className="scroll-thin max-h-40 min-w-0 flex-1 space-y-1 overflow-y-auto py-1.5">
            {problems.map((p, i) => (
              <li key={i} className="flex gap-2 [overflow-wrap:anywhere]">
                <Icon name="triangle-exclamation" className="mt-1 shrink-0 text-[11px] text-[var(--ansi-1)]" />
                <span>
                  <span className="font-medium">{showName(p.name)}</span> was not added. <span className="text-[var(--term-muted)]">{p.why}</span>
                </span>
              </li>
            ))}
          </ul>
          {!now && <IconButton icon="xmark" label="Close" onClick={onClose} className="!text-[var(--term-muted)] hover:!bg-[var(--term-key)] hover:!text-[var(--term-fg)]" />}
        </div>
      )}
    </div>
  );
}

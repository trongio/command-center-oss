import { useCallback, useEffect, useMemo, useState } from "react";
import type { Card, GhItem, Session, Tasks } from "../../../src/types";
import { repoOf } from "../lib/format";
import { RepoBadge, RepoTag } from "../components/repo";
import { Button, Chip, Empty, Icon, IconButton, SectionHead, Skeleton, cx } from "../components/ui";
import { useUi } from "../components/overlay";
import { api, call, errText } from "../lib/api";
import { useApp } from "../lib/ctx";
import { cardPrompt, ghPrompt } from "../lib/tasks";

export { cardPrompt };

const OPEN = ["in-progress", "owner-review", "code-review", "ux-review", "verifying", "todo"];
const STATUS_LABEL: Record<string, string> = {
  "in-progress": "In progress",
  "owner-review": "Owner review",
  "code-review": "Code review",
  "ux-review": "UX review",
  verifying: "Verifying",
  todo: "To do",
};
const GH_RANK: Record<string, number> = { "Owner-review": 0, "Agent-ready": 1, "In progress": 2, Inbox: 3, Todo: 4 };

/** Tasks load on mount and every minute; the server caches GitHub for a minute too. */
export function useTasks() {
  const [data, setData] = useState<Tasks | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await call(api.tasks.$get()));
      setError(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    const h = setInterval(load, 60_000);
    return () => clearInterval(h);
  }, [load]);
  return { data, error, loading, load };
}

function Priority({ p }: { p: string | number | null | undefined }) {
  if (p == null || p === "") return null;
  const label = typeof p === "number" ? `P${p}` : p;
  const hot = label === "P1" || label === "P0";
  return <span className={cx("rounded-md px-1.5 text-xs font-semibold leading-5 tabular", hot ? "bg-fail-soft text-fail" : "bg-raised text-muted")}>{label}</span>;
}

function CardRow({ c, showRepo }: { c: Card; showRepo?: boolean }) {
  const { st, newSession, attach } = useApp();
  const { confirm } = useUi();
  const name = c.id.toLowerCase();
  // A session started from this card carries the card's id as its name; one started by hand is
  // found by its branch, which by habit starts with the card's id (sf-412-tax-rounding).
  const onCard = (s: Session) => s.name === name || (repoOf(s, st.repos) === c.repo && (s.line?.branch?.toLowerCase() === name || !!s.line?.branch?.toLowerCase().startsWith(`${name}-`)));
  const running = st.sessions.find((s) => onCard(s) && (!!s.pid || s.needsYou));
  const start = async () => {
    // Its card says someone is on it already: say so before a second session starts on the same task.
    if (c.status === "in-progress" && !(await confirm({ title: `${c.id} is already in progress`, body: "Its card says work on it has started. Starting now puts a second session on the same task.", action: "Start anyway" }))) return;
    newSession({ repo: c.repo, name, prompt: cardPrompt(c) });
  };
  return (
    <div className="flex min-h-[60px] items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="shrink-0 whitespace-nowrap font-mono text-xs font-medium text-muted">{c.id}</span>
          <Priority p={c.priority} />
          {showRepo && <RepoTag name={c.repo} />}
          {c.size && <span className="text-xs text-faint">{c.size}</span>}
          {c.blocked && (
            <span className="inline-flex items-center gap-1 text-xs text-fail" title={c.blocked}>
              <Icon name="hand" className="text-[10px]" /> Blocked
            </span>
          )}
        </div>
        <div className="mt-0.5 line-clamp-2 text-[15px] leading-snug text-fg">{c.title}</div>
        {c.status === "in-progress" && !running && <div className="mt-0.5 text-xs text-signal">Marked in progress, but no session here is working on it.</div>}
      </div>
      {running ? (
        <Button size="sm" variant="quiet" icon="terminal" title="A session is already working on this task. Opens it." onClick={() => attach(running)}>
          Open
        </Button>
      ) : c.status === "in-progress" ? (
        // Never a plain Start on a task that says it is under way: the button says what it would do.
        <Button size="sm" variant="quiet" icon="play" title="Its card says work on it has started. This starts another session on the same task." onClick={() => void start()}>
          Start again
        </Button>
      ) : (
        <Button size="sm" variant="quiet" icon="play" onClick={() => void start()}>
          Start
        </Button>
      )}
    </div>
  );
}

function GhRow({ g, canStart }: { g: GhItem; canStart: boolean }) {
  const { newSession } = useApp();
  return (
    <div className="flex min-h-[60px] items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {g.repo && <RepoBadge name={g.repo} size="xs" />}
          <span className="font-mono text-xs font-medium text-muted">{g.repo ? `${g.repo}#${g.number ?? ""}` : g.project}</span>
          <span className={cx("rounded-md px-1.5 text-xs font-medium leading-5", g.status === "Agent-ready" ? "bg-accent-soft text-accent" : g.status === "Owner-review" ? "bg-signal-soft text-signal" : "bg-raised text-muted")}>{g.status}</span>
          <Priority p={g.priority} />
        </div>
        <div className="mt-0.5 line-clamp-2 text-[15px] leading-snug">
          {g.url ? (
            <a href={g.url} target="_blank" rel="noreferrer" className="hover:text-accent hover:underline">
              {g.title}
            </a>
          ) : (
            g.title
          )}
        </div>
      </div>
      {canStart && g.status === "Agent-ready" && g.url ? (
        <Button size="sm" variant="quiet" icon="play" onClick={() => newSession({ repo: g.repo, name: `${g.repo ?? "hub"}-${g.number ?? ""}`, prompt: ghPrompt(g) })}>
          Start
        </Button>
      ) : (
        // No Start button: say why, so it does not look broken.
        <span className="max-w-[9.5rem] shrink-0 text-right text-xs leading-snug text-muted">{!g.url ? "A draft, with no issue to work from" : !canStart ? `Add ${g.repo ?? "its project"} in Settings to start it here` : `Start appears when it is Agent-ready`}</span>
      )}
    </div>
  );
}

export function openCards(cards: Card[]) {
  return cards
    .filter((c) => OPEN.includes(c.status))
    .sort((a, b) => OPEN.indexOf(a.status) - OPEN.indexOf(b.status) || (a.priority ?? 9) - (b.priority ?? 9) || a.id.localeCompare(b.id));
}

/** Compact list for side columns: the next few cards to start. */
export function NextUp({ tasks }: { tasks: ReturnType<typeof useTasks> }) {
  const cards = openCards(tasks.data?.cards ?? []).filter((c) => c.status === "todo" || c.status === "in-progress").slice(0, 5);
  return (
    <section className="flex flex-col gap-2">
      <SectionHead title="Next up" icon="list-check">
        <a href="#/tasks" className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-accent hover:underline">
          All tasks
        </a>
      </SectionHead>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        {!tasks.data && !tasks.error && <Skeleton className="m-4 h-10" />}
        {tasks.data && cards.length === 0 && <div className="px-4 py-5 text-sm text-muted">No open task cards in your projects.</div>}
        {cards.map((c) => (
          <CardRow key={`${c.repo}-${c.id}`} c={c} showRepo />
        ))}
      </div>
    </section>
  );
}

export function TasksView({ tasks }: { tasks: ReturnType<typeof useTasks> }) {
  const { st, repoColor } = useApp();
  const [repo, setRepo] = useState<string | null>(null);
  const { data, error, loading, load } = tasks;
  const cards = useMemo(() => openCards(data?.cards ?? []).filter((c) => !repo || c.repo === repo), [data, repo]);
  const repos = useMemo(() => [...new Set((data?.cards ?? []).map((c) => c.repo))].sort(), [data]);
  const gh = useMemo(
    () =>
      (data?.github ?? [])
        .filter((g) => !/done|won't/i.test(g.status))
        .filter((g) => !repo || g.repo === repo)
        .sort((a, b) => Number(b.project === "Hub") - Number(a.project === "Hub") || (GH_RANK[a.status] ?? 9) - (GH_RANK[b.status] ?? 9) || (a.priority ?? "P9").localeCompare(b.priority ?? "P9")),
    [data, repo],
  );
  const byStatus = OPEN.map((s) => [s, cards.filter((c) => c.status === s)] as const).filter(([, l]) => l.length);
  const byProject = [...new Set(gh.map((g) => g.project))].map((p) => [p, gh.filter((g) => g.project === p)] as const);

  return (
    <div className="flex flex-col gap-5">
      <SectionHead title="Tasks" count={data ? cards.length + gh.length : undefined}>
        {st.hubUrl && (
          <a href={st.hubUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-accent hover:underline">
            <Icon name="github" style="brands" /> Hub
          </a>
        )}
        <IconButton icon="arrows-rotate" label="Refresh tasks" onClick={load} className={cx(loading && "[&_i]:animate-spin")} />
      </SectionHead>

      {repos.length > 1 && (
        <div className="no-scrollbar -mx-4 -mt-2 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          <Chip on={!repo} onClick={() => setRepo(null)}>
            All projects
          </Chip>
          {repos.map((r) => (
            <Chip key={r} on={repo === r} onClick={() => setRepo(repo === r ? null : r)} color={repoColor(r)}>
              <span className="font-mono text-[13px]">{r}</span>
            </Chip>
          ))}
        </div>
      )}

      {error && (
        <div className="flex items-center gap-3 rounded-xl border border-fail/35 bg-fail-soft px-4 py-3 text-sm">
          <Icon name="triangle-exclamation" className="text-fail" />
          <span className="flex-1">Could not load tasks: {error}</span>
          <Button size="sm" onClick={load}>
            Try again
          </Button>
        </div>
      )}

      {!data && !error && (
        <div className="grid gap-3">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}

      {data && byStatus.length === 0 && gh.length === 0 && (
        <div className="rounded-2xl border border-line bg-surface">
          <Empty icon="list-check" title="No open tasks">
            Cards come from <code className="font-mono text-[13px]">tasks/*.md</code> in each configured repo, and items from the GitHub Projects in your config.
          </Empty>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {byStatus.length > 0 && (
          <div className="flex flex-col gap-4">
            {byStatus.map(([status, list]) => (
              <div key={status} className="flex flex-col gap-2">
                <div className="flex items-center gap-2 px-1 text-sm font-semibold text-muted">
                  {STATUS_LABEL[status] ?? status}
                  <span className="text-xs font-normal text-faint tabular">{list.length}</span>
                </div>
                <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
                  {list.map((c) => (
                    <CardRow key={`${c.repo}-${c.id}`} c={c} showRepo={!repo} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {byProject.length > 0 && (
          <div className="flex flex-col gap-4">
            {byProject.map(([project, list]) => (
              <div key={project} className="flex flex-col gap-2">
                <div className="flex items-center gap-2 px-1 text-sm font-semibold text-muted">
                  <Icon name="github" style="brands" className="text-[13px]" />
                  {project}
                  <span className="text-xs font-normal text-faint tabular">{list.length}</span>
                </div>
                <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
                  {list.map((g) => (
                    <GhRow key={g.id} g={g} canStart={!!st.repos.find((r) => r.name === g.repo) || g.project === "Hub"} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {data?.githubErrors.map((e, i) => (
        <div key={i} className="rounded-xl border border-fail/35 bg-fail-soft px-4 py-3 font-mono text-xs text-muted">
          {e}
        </div>
      ))}
    </div>
  );
}

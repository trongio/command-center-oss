import { Children, createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./ui";

/** Height of the "+N more" line at the foot of a list that leaves rows out. */
const MORE = 34;

/** How many rows each list of a column shows, by the list's id. A list not in here shows them all. */
const Fit = createContext<Record<string, number>>({});

/**
 * How many rows each list may show so that everything fits `room`. Rows are handed out one at a
 * time, list after list, so every list gets its first row before any gets its second. A list that
 * leaves rows out needs room for its "+N more" line. `atLeast` rows of every list show whatever the
 * room (a list that says only "+4 more" tells nobody anything). Pure, so it can be tested.
 */
export function shareRows(room: number, fixed: number, lists: { heights: number[]; gap: number }[], atLeast = 0): number[] {
  const counts = lists.map((l) => Math.min(atLeast, l.heights.length));
  const need = (c: number[]) => fixed + lists.reduce((sum, l, i) => sum + l.heights.slice(0, c[i]).reduce((a, h) => a + h, 0) + Math.max(0, c[i] - 1) * l.gap + (c[i] < l.heights.length ? MORE + (c[i] ? l.gap : 0) : 0), 0);
  for (let added = true; added; ) {
    added = false;
    for (let i = 0; i < lists.length; i++) {
      if (counts[i] >= lists[i].heights.length) continue;
      const next = counts.map((c, n) => (n === i ? c + 1 : c));
      if (need(next) <= room + 1) (counts.splice(0, counts.length, ...next), (added = true));
    }
  }
  return counts;
}

/**
 * A column that never scrolls: it has a height from its parent, and the lists inside it (FitList)
 * show only as many whole rows as fit, each ending in "+N more" when it leaves some out. Used by
 * the big-screen overview, which has to fit one screen.
 */
export function FitColumn({ children, className, gap, spread }: { children: ReactNode; className?: string; /** Classes for the stack inside, such as the gap between its sections. */ gap?: string; /** Room left over goes between the sections, so the column reaches its foot. */ spread?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  useLayoutEffect(() => {
    const el = box.current;
    const stack = inner.current;
    if (!el || !stack) return;
    const measure = () => {
      const lists = [...el.querySelectorAll<HTMLElement>("[data-fitlist]")];
      const rowsOf = (l: HTMLElement) => [...l.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.fit !== undefined);
      // Everything in the column that is not a row: headings, gaps, borders, and the parts that never shrink.
      const shownNow = (l: HTMLElement) => {
        const rows = rowsOf(l).filter((r) => r.style.position !== "absolute");
        const gap = parseFloat(getComputedStyle(l).rowGap) || 0;
        const more = l.querySelector<HTMLElement>(":scope > [data-fitmore]");
        return rows.reduce((a, r) => a + r.offsetHeight, 0) + Math.max(0, rows.length - 1) * gap + (more ? more.offsetHeight + (rows.length ? gap : 0) : 0);
      };
      // The stack's own height, not the stretched one: spreading adds room between sections that is not theirs.
      const natural = [...stack.children].reduce((a, c) => a + (c as HTMLElement).offsetHeight, 0) + Math.max(0, stack.children.length - 1) * (parseFloat(getComputedStyle(stack).rowGap) || 0);
      const fixed = natural - lists.reduce((a, l) => a + shownNow(l), 0);
      const shared = shareRows(
        el.clientHeight,
        fixed,
        lists.map((l) => ({ heights: rowsOf(l).map((r) => r.offsetHeight), gap: parseFloat(getComputedStyle(l).rowGap) || 0 })),
        1,
      );
      const next = Object.fromEntries(lists.map((l, i) => [l.dataset.fitlist!, shared[i]]));
      setCounts((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const watch = () => el.querySelectorAll("[data-fit]").forEach((r) => ro.observe(r));
    watch();
    // Rows come and go as sessions do.
    const mo = new MutationObserver(() => (watch(), measure()));
    mo.observe(el, { childList: true, subtree: true });
    return () => (ro.disconnect(), mo.disconnect());
  }, []);
  return (
    <Fit.Provider value={counts}>
      {/* The top row of each list always shows; on the rare screen too short even for that, the column scrolls instead of cutting a card. */}
      <div ref={box} className={cx("no-scrollbar min-h-0 overflow-x-hidden overflow-y-auto", className)}>
        <div ref={inner} className={cx("flex flex-col", gap, spread && "min-h-full justify-between")}>
          {children}
        </div>
      </div>
    </Fit.Provider>
  );
}

/** A list inside a FitColumn: the rows that fit are shown, the rest are counted in a "+N more" line. Never half a row. */
export function FitList({ children, className, what = "more" }: { children: ReactNode; className?: string; /** What the rows left out are: "+2 more waiting". */ what?: string }) {
  const id = useId();
  const items = Children.toArray(children);
  const fits = Math.min(useContext(Fit)[id] ?? items.length, items.length);
  const hidden = items.length - fits;
  return (
    <div data-fitlist={id} className={cx("relative", className)}>
      {items.map((c, i) => (
        // A row left out stays measurable (it may fit again when the window grows) but takes no room and is not read out.
        <div key={i} data-fit className="min-w-0" style={i >= fits ? { position: "absolute", left: 0, right: 0, top: 0, visibility: "hidden" } : undefined} aria-hidden={i >= fits || undefined}>
          {c}
        </div>
      ))}
      {hidden > 0 && (
        <div data-fitmore className="flex items-center px-4 text-sm font-medium text-muted" style={{ height: MORE }}>
          +{hidden} {what}
        </div>
      )}
    </div>
  );
}

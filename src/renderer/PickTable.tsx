// A table whose rows can be picked, many at a time, and changed together (the user, 2026-12-24): press on a row and drag over the ones that follow, as in
// Windows' own file list. Ctrl and a press add a row or take it out, Shift and a press reach from the last one, and Shift with the
// arrow keys does the same from a row's control. Escape lets them go. A change made in one picked row is made in all of them, so
// what is marked is always what changes: a control pressed in a row that is not picked lets the picked ones go first.
//
// Its columns of tick boxes are painted by a drag that starts on one of them (tick-paint.ts), whatever is picked.
//
// A row that can be picked carries data-pick with its id. Rows that a fold hides are never picked, and a picked row that is folded away
// is let go, so nothing changes unseen.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type RefObject } from "react";
import { followDrag, nearest, rangeOf } from "./table-drag.ts";
import { useTickPaint, type Painted } from "./tick-paint.ts";

export interface RowPicks {
  has: (id: string) => boolean;
  /** The rows a change in this row is for: every picked row when it is one of them, else this row alone. */
  of: (id: string) => string[];
  /** What a drag that runs now is painting a box: ticked or not, or null for a box it has not reached. */
  painting: (id: string, column: string) => boolean | null;
}

const ALONE: RowPicks = { has: () => false, of: (id) => [id], painting: () => null };
const RowPicksContext = createContext<RowPicks>(ALONE);
/** The picked rows of the table round this part. In a table without picking, each row stands for itself. */
export const useRowPicks = (): RowPicks => useContext(RowPicksContext);

const CONTROLS = "button, a, input, select, textarea, label";

interface Props extends ComponentProps<"table"> {
  /** A drag has painted boxes of one column in these rows. */
  onPaint: (column: string, ids: string[], ticked: boolean) => void;
}

/** The table itself, drawn like any other. Its rows read what is picked and painted with useRowPicks. */
export function PickTable({ onPaint, ...table }: Props): ReactElement {
  const ref = useRef<HTMLTableElement>(null);
  const picks = useRowPick(ref);
  const painted = useTickPaint(ref, ({ ticked, rows }: Painted) => {
    const columns = new Set([...rows.values()].flat());
    for (const column of columns) onPaint(column, [...rows].filter(([, ticks]) => ticks.includes(column)).map(([id]) => id), ticked);
  });
  const value = useMemo<RowPicks>(() => ({ ...picks, painting: (id, column) => (painted?.rows.get(id)?.includes(column) === true ? painted.ticked : null) }), [picks, painted]);
  return (
    <RowPicksContext.Provider value={value}>
      <table {...table} ref={ref} />
    </RowPicksContext.Provider>
  );
}

function useRowPick(table: RefObject<HTMLTableElement | null>): Omit<RowPicks, "painting"> {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const el = table.current;
    if (el === null) return undefined;
    const doc = el.ownerDocument;
    const win = doc.defaultView ?? window;
    let now: ReadonlySet<string> = new Set();
    /** The row that Shift reaches from. */
    let anchor: string | null = null;
    const set = (ids: Iterable<string>): void => {
      now = new Set(ids);
      setPicked(now);
    };
    const rows = (): HTMLTableRowElement[] => [...el.querySelectorAll<HTMLTableRowElement>("tr[data-pick]")].filter((r) => r.getClientRects().length > 0);
    const idOf = (row: HTMLTableRowElement): string => row.dataset["pick"] as string;
    const rowOf = (target: EventTarget | null): HTMLTableRowElement | null => (target instanceof win.Element ? target.closest<HTMLTableRowElement>("tr[data-pick]") : null);
    const controlOf = (target: EventTarget | null): Element | null => (target instanceof win.Element ? target.closest(CONTROLS) : null);
    let endDrag: (() => void) | null = null;

    const onDown = (e: PointerEvent): void => {
      const row = rowOf(e.target);
      if (row === null || e.button !== 0 || e.pointerType === "touch") return;
      const id = idOf(row);
      const control = controlOf(e.target);
      const box = e.target instanceof win.Element && e.target.closest("[data-tick]") !== null;
      const many = e.ctrlKey || e.metaKey;
      const kept = many ? now : new Set<string>();
      if ((control !== null || box) && !now.has(id)) set([]);
      // A drag from a tick box paints (tick-paint.ts).
      if (box) return;
      const reaches = control === null && e.shiftKey && anchor !== null;
      const from = reaches ? (anchor as string) : id;
      anchor = from;
      if (reaches) set([...kept, ...rangeOf(rows().map(idOf), from, id)]);
      const before = now;
      let last: HTMLTableRowElement | null = null;
      endDrag = followDrag(el, e, {
        reach: (_x, y) => {
          const to = nearest(rows(), y, "y");
          // A press that stays on its row is a press, not a drag.
          if (to === null || (last === null && to === row)) return last !== null;
          if (last === null) (doc.activeElement as HTMLElement | null)?.blur();
          if (to !== last) set([...kept, ...rangeOf(rows().map(idOf), from, idOf(to))]);
          last = to;
          return true;
        },
        done: (dragged) => {
          if (dragged || control !== null || reaches) return;
          const alone = now.size === 1 && now.has(id);
          set(many ? (now.has(id) ? [...now].filter((p) => p !== id) : [...now, id]) : alone ? [] : [id]);
        },
        cancel: () => set(before),
      });
    };
    // A drag picks rows, not their words.
    const onMouseDown = (e: MouseEvent): void => {
      if (rowOf(e.target) !== null && controlOf(e.target) === null) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (!e.shiftKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      const row = rowOf(e.target);
      if (row === null) return;
      e.preventDefault();
      const all = rows();
      const next = all[all.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next === undefined) return;
      if (anchor === null || !now.has(anchor)) anchor = idOf(row);
      set(rangeOf(all.map(idOf), anchor, idOf(next)));
      const cell = (e.target as Element).closest<HTMLTableCellElement>("td, th");
      (next.cells[cell?.cellIndex ?? 0]?.querySelector<HTMLElement>(CONTROLS) ?? next.querySelector<HTMLElement>(CONTROLS))?.focus();
    };
    // An open menu or window takes its own Escape first.
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || now.size === 0 || doc.querySelector(".pop-box") !== null) return;
      const dialog = doc.querySelector("dialog[open]");
      if (dialog !== null && !dialog.contains(el)) return;
      e.preventDefault();
      e.stopPropagation();
      set([]);
    };
    const folds = new MutationObserver(() => {
      if (now.size === 0) return;
      const here = new Set(rows().map(idOf));
      if ([...now].some((id) => !here.has(id))) set([...now].filter((id) => here.has(id)));
    });
    folds.observe(el, { childList: true, subtree: true });
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("mousedown", onMouseDown);
    el.addEventListener("keydown", onKey);
    win.addEventListener("keydown", onEscape, true);
    return () => {
      endDrag?.();
      folds.disconnect();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("mousedown", onMouseDown);
      el.removeEventListener("keydown", onKey);
      win.removeEventListener("keydown", onEscape, true);
    };
  }, [table]);

  return useMemo(() => ({ has: (id) => picked.has(id), of: (id) => (picked.has(id) ? [...picked] : [id]) }), [picked]);
}

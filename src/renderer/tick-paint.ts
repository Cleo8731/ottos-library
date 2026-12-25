// Tick boxes in a table that a drag paints (the user, 2026-12-24): a press on a box, held and dragged down its column or along its row,
// gives every box it passes what the first one turned to. A drag across several rows and columns paints the whole block between its two
// corners. While it runs the boxes show what they will be, and letting go keeps them all in one change. The whole cell answers the
// pointer, not only the box in it.
//
// A cell with such a box carries data-tick with its column's name, and its row carries data-tick-row with the row's id.
import { useEffect, useRef, useState, type RefObject } from "react";
import { followDrag, nearest, rangeOf } from "./table-drag.ts";

export interface Painted {
  /** What every painted box turns to. */
  ticked: boolean;
  /** The columns painted in each row, by the row's id. The one nearest to where the drag began comes first. */
  rows: ReadonlyMap<string, readonly string[]>;
}

/** Paints the boxes of `table`. The answer is what a drag that runs now has painted so far. */
export function useTickPaint(table: RefObject<HTMLTableElement | null>, onPaint: (painted: Painted) => void): Painted | null {
  const [painted, setPainted] = useState<Painted | null>(null);
  const keep = useRef(onPaint);
  keep.current = onPaint;
  useEffect(() => {
    const el = table.current;
    if (el === null) return undefined;
    let stop: (() => void) | null = null;
    const boxOf = (row: Element, column: string): HTMLInputElement | null => row.querySelector<HTMLInputElement>(`[data-tick="${CSS.escape(column)}"] input:not(:disabled)`);
    const onDown = (e: PointerEvent): void => {
      const target = e.target instanceof Element ? e.target : null;
      const cell = target?.closest<HTMLElement>("[data-tick]") ?? null;
      const row = cell?.closest<HTMLElement>("[data-tick-row]") ?? null;
      if (cell === null || row === null || e.button !== 0 || e.pointerType === "touch") return;
      const column = cell.dataset["tick"] as string;
      const box = boxOf(row, column);
      if (box === null) return;
      const ticked = !box.checked;
      const columns = [...row.querySelectorAll<HTMLElement>("[data-tick]")];
      const names = columns.map((c) => c.dataset["tick"] as string);
      let now: Painted | null = null;
      let last = "";
      stop = followDrag(el, e, {
        sideways: true,
        reach: (x, y) => {
          const rows = [...el.querySelectorAll<HTMLElement>("[data-tick-row]")].filter((r) => r.getClientRects().length > 0);
          const toRow = nearest(rows, y, "y");
          const toColumn = nearest(columns, x, "x")?.dataset["tick"];
          if (toRow === null || toColumn === undefined || (now === null && toRow === row && toColumn === column)) return now !== null;
          const id = (r: HTMLElement): string => r.dataset["tickRow"] as string;
          const place = `${id(toRow)} ${toColumn}`;
          if (place === last) return true;
          last = place;
          const across = rangeOf(names, column, toColumn).sort((a, b) => Math.abs(names.indexOf(a) - names.indexOf(column)) - Math.abs(names.indexOf(b) - names.indexOf(column)));
          const within = new Set(rangeOf(rows.map(id), id(row), id(toRow)));
          now = { ticked, rows: new Map(rows.filter((r) => within.has(id(r))).map((r) => [id(r), across.filter((c) => boxOf(r, c) !== null)])) };
          setPainted(now);
          return true;
        },
        done: (dragged) => {
          setPainted(null);
          if (dragged && now !== null) keep.current(now);
          // A press on the cell beside its box is a press on the box.
          else if (!dragged && target !== box) box.click();
        },
        cancel: () => setPainted(null),
      });
    };
    // A drag paints boxes, it does not mark the words it passes. The keyboard goes to the box pressed.
    const onMouseDown = (e: MouseEvent): void => {
      const cell = e.target instanceof Element ? e.target.closest("[data-tick]") : null;
      const box = cell?.querySelector("input") ?? null;
      if (box === null || e.target === box) return;
      e.preventDefault();
      box.focus({ preventScroll: true });
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("mousedown", onMouseDown);
    return () => {
      stop?.();
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("mousedown", onMouseDown);
    };
  }, [table]);
  return painted;
}

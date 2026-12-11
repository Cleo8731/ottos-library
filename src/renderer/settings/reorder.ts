// Reordering a short list by dragging a row's handle, or by the arrow keys on the focused handle. The list's
// owner keeps the order; this only says what the new order is.
import { useState, type DragEvent, type KeyboardEvent } from "react";

/** The list with `item` one place earlier (-1) or later (+1); the same list when it is already at that end. */
export function moveBy<T>(items: readonly T[], item: T, by: -1 | 1): T[] {
  const from = items.indexOf(item);
  const to = from + by;
  if (from < 0 || to < 0 || to >= items.length) return [...items];
  const next = [...items];
  next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** The list with `item` taken out and put just before `target` (or just after it, when `after`). */
export function moveNear<T>(items: readonly T[], item: T, target: T, after: boolean): T[] {
  if (item === target || !items.includes(item) || !items.includes(target)) return [...items];
  const next = items.filter((i) => i !== item);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, item);
  return next;
}

/** Where a dragged row would land: just before or just after another row. */
export interface DropMark<T> {
  id: T;
  after: boolean;
}

export interface Reorder<T> {
  dragging: T | null;
  mark: DropMark<T> | null;
  /** Props for the row's handle: the thing that is picked up, and the arrow keys for a keyboard. */
  handle(id: T): { draggable: true; onDragStart(e: DragEvent): void; onDragEnd(): void; onKeyDown(e: KeyboardEvent): void };
  /** Props for the row itself: where a dragged row can be dropped. */
  row(id: T): { onDragOver(e: DragEvent): void; onDragLeave(): void; onDrop(e: DragEvent): void };
}

/** Drag-and-drop and keyboard reordering of `ids`; `onReorder` is called with the new order only when it changed. */
export function useReorder<T extends string | number>(ids: readonly T[], onReorder: (next: T[]) => void): Reorder<T> {
  const [dragging, setDragging] = useState<T | null>(null);
  const [mark, setMark] = useState<DropMark<T> | null>(null);
  const settle = (next: T[]): void => {
    if (next.some((id, i) => id !== ids[i])) onReorder(next);
  };
  return {
    dragging,
    mark,
    handle: (id) => ({
      draggable: true,
      onDragStart: (e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(id));
        // The whole row is the picture that moves, not the small handle.
        const row = (e.currentTarget as HTMLElement).closest("[data-reorder-row]");
        if (row !== null) e.dataTransfer.setDragImage(row, 16, 16);
        setDragging(id);
      },
      onDragEnd: () => {
        setDragging(null);
        setMark(null);
      },
      onKeyDown: (e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        settle(moveBy(ids, id, e.key === "ArrowUp" ? -1 : 1));
      },
    }),
    row: (id) => ({
      onDragOver: (e) => {
        if (dragging === null || dragging === id) return;
        e.preventDefault();
        const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const after = e.clientY > box.top + box.height / 2;
        if (mark?.id !== id || mark.after !== after) setMark({ id, after });
      },
      onDragLeave: () => setMark(null),
      onDrop: (e) => {
        e.preventDefault();
        if (dragging !== null && mark !== null) settle(moveNear(ids, dragging, mark.id, mark.after));
        setDragging(null);
        setMark(null);
      },
    }),
  };
}

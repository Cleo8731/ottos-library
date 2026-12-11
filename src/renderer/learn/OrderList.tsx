// The steps of a put-in-order question, in the lesson and in Review's quiz. A step moves three ways: dragged with the
// mouse to its place, with the arrow buttons beside it, or with Alt+Up and Alt+Down while the step has the keyboard
// focus (M5). During a drag the other steps make room as the dragged one passes them, so the list always shows the
// order the answer would have; a step that changes place slides there.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { LessonMarkdown } from "./LessonMarkdown.tsx";

/** `order` with the step at `index` swapped with its neighbour one place `by` away; the same order when there is no such neighbour. */
export function movedOrder(order: readonly string[], index: number, by: -1 | 1): string[] {
  const next = [...order];
  const target = index + by;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target] as string, next[index] as string];
  return next;
}

/** `order` with the step at index `from` taken out and put back at index `to`. */
export function placedOrder(order: readonly string[], from: number, to: number): string[] {
  const next = [...order];
  const [step] = next.splice(from, 1);
  if (step !== undefined) next.splice(to, 0, step);
  return next;
}

/** Where a row sits in the list as it is drawn now: its top edge and its height, in pixels. */
export interface Row {
  top: number;
  height: number;
}

/**
 * The index a dragged step belongs at. `held` is the dragged step where the pointer holds it, `index` its place in the list
 * now, and `rows` the places of every step as drawn now. The step moves past a neighbour once its leading edge (its bottom
 * edge going down, its top edge going up) has passed the neighbour's middle, so it covers more than half of the neighbour.
 * After that move the neighbour's middle lies further away by the gap between steps, so the two never flip back and forth.
 * A step held at the very top or bottom of the list covers the end step and so takes its place.
 */
export function indexWhileDragging(held: Row, index: number, rows: readonly Row[]): number {
  const middle = (r: Row): number => r.top + r.height / 2;
  let at = index;
  while (at + 1 < rows.length && held.top + held.height > middle(rows[at + 1] as Row)) at++;
  while (at - 1 >= 0 && held.top < middle(rows[at - 1] as Row)) at--;
  return at;
}

/** The pointer must move this many pixels before a press becomes a drag, so a click on a step only gives it the focus. */
const DRAG_START_PX = 4;
/** How far past the list's first and last place a dragged step may be pulled, in pixels: enough to feel it reach the end, not enough to cover the buttons below. */
const PAST_END_PX = 12;
/** How long a step takes to slide to a new place, in milliseconds. */
const SLIDE_MS = 170;

interface Props {
  order: readonly string[];
  /** The words of a step, from its id. */
  text: (id: string) => string;
  /** False once the answer is locked in: the steps then show no buttons and take no keys. */
  movable: boolean;
  /** Holds the buttons and keys while a call runs. */
  disabled?: boolean;
  onOrder: (next: string[]) => void;
}

export function OrderList({ order, text, movable, disabled = false, onOrder }: Props): ReactElement {
  const list = useRef<HTMLOListElement>(null);
  // The step a key or a drag moved: it gets the focus back once the list has been redrawn in its new place.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    refocus.current = null;
    if (id === null) return;
    list.current?.querySelector<HTMLElement>(`li[data-step="${id}"]`)?.focus({ preventScroll: true });
  }, [order]);
  const move = (index: number, by: -1 | 1): void => onOrder(movedOrder(order, index, by));

  // The step being dragged, and where the pointer holds its top edge, in pixels from the top of the list.
  const [drag, setDrag] = useState<{ id: string; top: number } | null>(null);
  // What the window's listeners need during a drag, kept current.
  const latest = useRef({ order, onOrder });
  latest.current = { order, onOrder };
  // Takes the window's listeners off: set while a button is held down on a step.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  // After every redraw: the dragged step is shifted to where the pointer holds it, and each other step that changed
  // place slides from where it was. `offsetTop` is a step's place in the list without any shift, so a slide under way
  // does not confuse the next one.
  const seenTops = useRef(new Map<string, number>());
  const heldShift = useRef<{ id: string; by: number } | null>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (el === null) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const slide = (li: HTMLElement, from: number): void => {
      if (!still && from !== 0) li.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], { duration: SLIDE_MS, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
    };
    const tops = new Map<string, number>();
    for (const li of el.querySelectorAll<HTMLElement>(":scope > li[data-step]")) {
      const id = li.dataset["step"] ?? "";
      const top = li.offsetTop;
      tops.set(id, top);
      if (drag?.id === id) {
        heldShift.current = { id, by: drag.top - top };
        li.style.transform = `translateY(${heldShift.current.by}px)`;
        continue;
      }
      if (heldShift.current?.id === id) {
        // Let go: the step settles from where it was held into its place.
        li.style.transform = "";
        slide(li, heldShift.current.by);
        heldShift.current = null;
        continue;
      }
      const before = seenTops.current.get(id);
      if (before !== undefined) slide(li, before - top);
    }
    seenTops.current = tops;
  });

  const onPointerDown = (e: ReactPointerEvent<HTMLLIElement>, id: string): void => {
    if (!movable || disabled || e.button !== 0) return;
    // The arrow buttons and a link in the step's words keep their own click.
    if ((e.target as HTMLElement).closest("button, a") !== null) return;
    const li = e.currentTarget;
    const startY = e.clientY;
    // How far below the step's top edge the pointer took hold of it.
    const hold = e.clientY - li.getBoundingClientRect().top;
    let dragging = false;
    const onMove = (m: PointerEvent): void => {
      const el = list.current;
      if (el === null) return;
      if (!dragging && Math.abs(m.clientY - startY) < DRAG_START_PX) return;
      dragging = true;
      const now = latest.current.order;
      const items = now.map((step) => el.querySelector<HTMLElement>(`:scope > li[data-step="${step}"]`));
      const index = now.indexOf(id);
      const self = items[index];
      if (self === null || self === undefined) return;
      // The step follows the pointer, and stops a little past the list's two ends.
      const top = Math.max(-PAST_END_PX, Math.min(m.clientY - el.getBoundingClientRect().top - hold, el.offsetHeight - self.offsetHeight + PAST_END_PX));
      const rows = items.map((item) => ({ top: item?.offsetTop ?? 0, height: item?.offsetHeight ?? 0 }));
      const to = indexWhileDragging({ top, height: self.offsetHeight }, index, rows);
      if (to !== index) {
        refocus.current = id;
        latest.current.onOrder(placedOrder(now, index, to));
      }
      setDrag({ id, top });
    };
    const stop = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      stopDrag.current = null;
      setDrag(null);
    };
    stopDrag.current?.();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    stopDrag.current = stop;
  };

  return (
    <ol className={["order-list", ...(movable && !disabled ? ["movable"] : []), ...(drag === null ? [] : ["dragging"])].join(" ")} ref={list}>
      {order.map((id, i) => (
        <li
          key={id}
          data-step={id}
          className={drag?.id === id ? "order-item dragged" : "order-item"}
          tabIndex={movable && !disabled ? 0 : undefined}
          aria-keyshortcuts={movable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
          onPointerDown={(e) => onPointerDown(e, id)}
          onKeyDown={(e) => {
            if (!movable || disabled || !e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            const by = e.key === "ArrowUp" ? -1 : 1;
            if (i + by < 0 || i + by >= order.length) return;
            refocus.current = id;
            move(i, by);
          }}
        >
          {movable && (
            <svg className="order-grip" viewBox="0 0 10 16" width="10" height="16" aria-hidden="true">
              {[3, 8, 13].flatMap((y) => [2, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" />))}
            </svg>
          )}
          <span className="order-number">{i + 1}</span>
          <span className="order-text">
            <LessonMarkdown text={text(id)} inline />
          </span>
          {movable && (
            <span className="order-moves">
              <button type="button" className="lesson-button icon" aria-label={`Move step ${i + 1} up`} title="Move up (Alt+↑)" aria-keyshortcuts="Alt+ArrowUp" disabled={disabled || i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button type="button" className="lesson-button icon" aria-label={`Move step ${i + 1} down`} title="Move down (Alt+↓)" aria-keyshortcuts="Alt+ArrowDown" disabled={disabled || i === order.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

// A drag over a table: the pointer is followed from a press until it is let go, and the box round the table scrolls while the pointer
// is held near one of its edges. What the drag does is the table's own: it picks rows (PickTable.tsx) or paints tick boxes
// (tick-paint.ts). Escape puts a drag away with nothing done.

/** Pixels from the edge of the box where a drag starts to scroll it, and the most it scrolls in one frame. */
const EDGE = 28;
const MOST_A_FRAME = 18;

export interface Drag {
  /** The pointer is here now. Returns true once it has left what the press was on, which is what makes the press a drag. */
  reach: (x: number, y: number) => boolean;
  /** The pointer was let go: after a drag, or on what it was pressed on. */
  done: (dragged: boolean) => void;
  /** The drag was put away, or the pointer was lost. */
  cancel?: () => void;
  /** The drag runs along a row too, so the box also scrolls sideways. */
  sideways?: boolean;
}

/** The nearest box round `from` with more in it than it shows, up and down or sideways. */
function scrollerFor(from: HTMLElement, way: "x" | "y"): HTMLElement | null {
  for (let el: HTMLElement | null = from.parentElement; el !== null; el = el.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(el);
    const more = way === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
    if (more > 1 && ["auto", "scroll"].includes(way === "y" ? overflowY : overflowX)) return el;
  }
  return null;
}

/** How far to scroll in this frame, for a pointer at `at` between two edges. */
function step(at: number, start: number, end: number): number {
  const past = at > end - EDGE ? at - (end - EDGE) : at < start + EDGE ? at - (start + EDGE) : 0;
  return past === 0 ? 0 : Math.sign(past) * Math.min(MOST_A_FRAME, 2 + Math.abs(past) / 3);
}

/** Follows the pointer from the press `e` on `table`. The answer stops it, for a table that goes away during a drag. */
export function followDrag(table: HTMLTableElement, e: PointerEvent, drag: Drag): () => void {
  const doc = table.ownerDocument;
  const win = doc.defaultView ?? window;
  const up = scrollerFor(table, "y");
  const across = drag.sideways === true ? scrollerFor(table, "x") : null;
  let [x, y] = [e.clientX, e.clientY];
  let dragged = false;
  const reach = (): void => {
    if (!drag.reach(x, y) || dragged) return;
    dragged = true;
    doc.documentElement.classList.add("table-drag");
    // The box would jump back to a whole row at each step of the scroll.
    if (up !== null) up.style.scrollSnapType = "none";
  };
  let frame = 0;
  const scroll = (): void => {
    frame = win.requestAnimationFrame(scroll);
    if (!dragged) return;
    const was = [up?.scrollTop, across?.scrollLeft].join();
    if (up !== null) {
      const box = up.getBoundingClientRect();
      up.scrollTop += step(y, box.top, box.bottom);
    }
    if (across !== null) {
      const box = across.getBoundingClientRect();
      // The names' column stands still at the left, so the boxes start at its edge.
      const names = table.querySelector("thead th")?.getBoundingClientRect().right ?? box.left;
      across.scrollLeft += step(x, Math.max(box.left, names), box.right);
    }
    if ([up?.scrollTop, across?.scrollLeft].join() !== was) reach();
  };
  frame = win.requestAnimationFrame(scroll);
  const stop = (): void => {
    win.cancelAnimationFrame(frame);
    win.removeEventListener("pointermove", onMove);
    win.removeEventListener("pointerup", onUp);
    win.removeEventListener("pointercancel", putAway);
    win.removeEventListener("keydown", onKey, true);
    doc.documentElement.classList.remove("table-drag");
    up?.style.removeProperty("scroll-snap-type");
  };
  const putAway = (): void => {
    stop();
    drag.cancel?.();
  };
  const onMove = (m: PointerEvent): void => {
    // The button was let go outside the window.
    if (m.buttons === 0) return onUp();
    [x, y] = [m.clientX, m.clientY];
    reach();
  };
  const onUp = (): void => {
    stop();
    if (dragged) {
      // The press that began the drag may have been on a control, which would take the end of it for a press.
      const swallow = (c: Event): void => {
        c.stopPropagation();
        c.preventDefault();
      };
      win.addEventListener("click", swallow, { capture: true, once: true });
      win.setTimeout(() => win.removeEventListener("click", swallow, true));
    }
    drag.done(dragged);
  };
  const onKey = (k: KeyboardEvent): void => {
    if (k.key !== "Escape" || !dragged) return;
    k.preventDefault();
    k.stopPropagation();
    putAway();
  };
  win.addEventListener("pointermove", onMove);
  win.addEventListener("pointerup", onUp);
  win.addEventListener("pointercancel", putAway);
  win.addEventListener("keydown", onKey, true);
  return putAway;
}

/** The one of these that the point is on, or else the nearest: `way` says whether they stand one under another or side by side. */
export function nearest<T extends Element>(of: readonly T[], at: number, way: "x" | "y"): T | null {
  let best: T | null = null;
  let least = Infinity;
  for (const el of of) {
    const box = el.getBoundingClientRect();
    const [start, end] = way === "y" ? [box.top, box.bottom] : [box.left, box.right];
    const far = at < start ? start - at : at >= end ? at - end + 1 : 0;
    if (far < least) [best, least] = [el, far];
  }
  return best;
}

/** The ids from one to another, both included, in the order given. */
export function rangeOf(order: readonly string[], from: string, to: string): string[] {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0) return b < 0 ? [] : [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

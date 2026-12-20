// A table whose head stays in view while its rows scroll under it never comes to rest with a row cut in half under that head (the
// user, 2026-12-20). When a scroll ends with a row partly hidden under the head (and under the section's row that stays with it), the
// box moves the few pixels that show the row whole or hide it, whichever is nearer; half a row goes the way the user was scrolling.
//
// At the end of the box the rows cannot move on, so the room after the table grows or shrinks by those pixels instead (the CSS
// variable --rows-end, which the box's styles add to its end), and the box ends on a whole row too.
//
// CSS scroll snapping was the first thought, but in a window that scrolls as a whole (a course's settings) it would also pull the
// page to the table's rows while the user reads the cards above the table.
import { useEffect, type RefObject } from "react";

/** The cells that stay in view at the top: the head's, and the row of the chapter or section the rows under it belong to. */
const STAYING = ":scope > thead th, :scope > tbody > tr:is(.plan-section-row, .plan-chapter-row) > :first-child";

/** Pixels below which two edges count as one: rows sit on whole pixels, but the page's zoom can leave a fraction. */
const EDGE = 1;

/** The nearest box round `from` (or `from` itself) that scrolls up and down. */
function scrollerOf(from: HTMLElement): HTMLElement | null {
  for (let el: HTMLElement | null = from; el !== null; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") return el;
  }
  return null;
}

/** Where the cells that stay in view end, for the table that holds the box's top; null when no table's head is held there now. */
function heldTable(box: HTMLElement): { table: HTMLTableElement; bottom: number } | null {
  const top = box.getBoundingClientRect().top;
  for (const table of box.querySelectorAll<HTMLTableElement>(".plan-table")) {
    const rect = table.getBoundingClientRect();
    if (rect.height === 0 || rect.top >= top || rect.bottom <= top) continue;
    const head = table.querySelector(":scope > thead th")?.getBoundingClientRect();
    // The head is held only while it stands at the box's top, not while the table's top is still in view.
    if (head === undefined || head.top > top + EDGE) continue;
    let bottom = head.bottom;
    for (const cell of table.querySelectorAll(STAYING)) {
      const r = cell.getBoundingClientRect();
      if (r.top <= head.bottom + EDGE && r.bottom > bottom && r.top >= head.top) bottom = r.bottom;
    }
    return { table, bottom };
  }
  return null;
}

/** The row cut by the bottom of the cells that stay in view: how much of it is hidden and how much shows. Null when none is cut. */
function cutRow(table: HTMLTableElement, bottom: number): { hidden: number; shown: number } | null {
  for (const row of table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr, :scope > tfoot > tr")) {
    const r = row.getBoundingClientRect();
    if (r.height === 0 || r.bottom <= bottom + EDGE) continue;
    if (r.top >= bottom - EDGE) return null;
    return { hidden: bottom - r.top, shown: r.bottom - bottom };
  }
  return null;
}

/** Keeps the rows of the tables in the box round `inside` (or in `inside` itself, when it scrolls) whole at the top. */
export function useWholeRows(inside: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const from = inside.current;
    const box = from === null ? null : scrollerOf(from);
    if (box === null) return;
    let last = box.scrollTop;
    let down = true;
    let end = 0;
    const setEnd = (px: number): void => {
      end = Math.max(0, Math.round(px));
      box.style.setProperty("--rows-end", `${end}px`);
    };
    const onScroll = (): void => {
      if (box.scrollTop !== last) down = box.scrollTop > last;
      last = box.scrollTop;
    };
    const onEnd = (): void => {
      if (box.scrollHeight <= box.clientHeight + EDGE) {
        if (end !== 0) setEnd(0);
        return;
      }
      const held = heldTable(box);
      const cut = held === null ? null : cutRow(held.table, held.bottom);
      if (cut === null) return;
      const showIt = cut.hidden < cut.shown || (cut.hidden === cut.shown && !down);
      const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - EDGE;
      if (!atEnd) {
        box.scrollBy({ top: showIt ? -cut.hidden : cut.shown, behavior: "smooth" });
      } else if (end >= cut.hidden) {
        // Less room after the table: the box's end moves up, and the cut row shows whole.
        setEnd(end - cut.hidden);
      } else {
        // More room after the table, then on to the new end: the cut row goes under the head.
        setEnd(end + cut.shown);
        box.scrollBy({ top: cut.shown, behavior: "smooth" });
      }
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    box.addEventListener("scrollend", onEnd);
    return () => {
      box.removeEventListener("scroll", onScroll);
      box.removeEventListener("scrollend", onEnd);
      box.style.removeProperty("--rows-end");
    };
  }, [inside]);
}

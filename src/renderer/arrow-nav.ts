// Arrow keys inside a group (the user, 2026-12-04). Tab moves between groups; the arrow keys move inside one.
//
// The contract, which every screen that wants it follows:
//   - A container carries data-arrow-nav="vertical" or data-arrow-nav="horizontal".
//   - Its items are the focusable elements inside it that carry data-arrow-item, in document order. Hidden and disabled ones are skipped.
//   - With focus on an item, or on anything inside an item: in a vertical group Down moves to the next item and Up to the previous one;
//     in a horizontal group Right moves to the next and Left to the previous. Home goes to the first item and End to the last.
//   - There is no wrapping. At an end the focus stays, and the key is still taken, so the page does not scroll instead.
//   - A move calls preventDefault() (so the page does not scroll too) and brings the item into view with block "nearest".
//   - The key is left alone when a modifier (Ctrl, Alt, Meta, Shift) is held, when the target is a text box, a text area, a drop-down
//     list or an editable element, when the target sits inside something that already takes arrows (a radio, role radiogroup, tablist,
//     listbox or menu), and when the event was already defaultPrevented.
//   - Groups may nest: the closest data-arrow-nav ancestor of the focus is the group.
// The choice of next item is a pure function, tested without a window. `installArrowNav` adds the one keydown listener.
import { focusKind } from "./answer-keys.ts";

export type ArrowDirection = "vertical" | "horizontal";

/**
 * The index the focus moves to, or null when the key is not one of this group's keys (or `current` is not in the list).
 * At an end the same index comes back: the key is taken, and the focus stays.
 */
export function nextArrowIndex(items: readonly unknown[], current: number, key: string, direction: ArrowDirection): number | null {
  if (current < 0 || current >= items.length) return null;
  const forward = direction === "vertical" ? "ArrowDown" : "ArrowRight";
  const back = direction === "vertical" ? "ArrowUp" : "ArrowLeft";
  if (key === "Home") return 0;
  if (key === "End") return items.length - 1;
  if (key === forward) return Math.min(current + 1, items.length - 1);
  if (key === back) return Math.max(current - 1, 0);
  return null;
}

/** Things that already use the arrow keys themselves, so a group around or beside them must not. */
const TAKES_ARROWS = 'input[type="radio"], [role="radiogroup"], [role="tablist"], [role="listbox"], [role="menu"]';

/** Whether an item can take the focus now: it is drawn (not hidden or display: none) and not disabled. */
function usable(el: HTMLElement): boolean {
  return !el.hidden && !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0;
}

/** Handles one key press: moves the focus when the key belongs to the group around the target. */
function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;
  const kind = focusKind(target);
  if (kind === "typing" || kind === "writing" || kind === "choosing") return;
  if (target.closest(TAKES_ARROWS) !== null) return;
  const group = target.closest<HTMLElement>("[data-arrow-nav]");
  if (group === null) return;
  const direction = group.dataset.arrowNav;
  if (direction !== "vertical" && direction !== "horizontal") return;
  const here = target.closest<HTMLElement>("[data-arrow-item]");
  if (here === null || !group.contains(here)) return;
  const items = Array.from(group.querySelectorAll<HTMLElement>("[data-arrow-item]")).filter((el) => el === here || usable(el));
  const next = nextArrowIndex(items, items.indexOf(here), e.key, direction);
  if (next === null) return;
  e.preventDefault();
  const item = items[next];
  if (item === undefined || item === here) return;
  item.focus();
  item.scrollIntoView({ block: "nearest" });
}

/** Starts the one keydown listener for every group on the page. Returns the call that stops it. */
export function installArrowNav(): () => void {
  document.addEventListener("keydown", onKeyDown);
  return () => document.removeEventListener("keydown", onKeyDown);
}

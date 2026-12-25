// A table whose head stays in view while its rows scroll under it never comes to rest with a row cut in half under that head (the
// user, 2026-12-20). The browser's own scroll snapping does it, as part of the scroll itself, so a scroll lands on a whole row
// instead of being corrected after it has stopped (the user, 2026-12-20, of a correction that came a second after the scroll).
//
// The box holds a layer of empty marks, each a place where the box may come to rest (`scroll-snap-align: start`), and the box
// snaps to the nearest (`scroll-snap-type: y proximity`, set in the box's styles). Inside a table there is a mark for each row: the
// place where that row stands whole just under the cells that stay in view (the head, and the row of the chapter or section it
// belongs to), and one where the last row has gone under them. Outside the tables (the cards above the course settings' table,
// the space between tables) there is a mark every few pixels, so the box rests where the user leaves it there.
//
// At the end of the box the rows cannot move on, so the room after the table grows by the pixels that let the box end on a whole
// row too (the CSS variable --rows-end, which the box's styles add to its end).
//
// A mark rests at the top of the box's view less its scroll padding (which keeps a key that Tab moves to clear of the head), so each
// mark stands that much lower than its place.
//
// The marks are placed again when what the box holds changes size or rows come or go, never while it scrolls. A mark that stays
// where it was is kept, because the browser keeps the box on the mark it rests on when the page changes under it.
import { useEffect, type RefObject } from "react";

/**
 * The room at the end is set again only when it is off by more than this. The browser gives a box's height and the length of what it
 * holds in whole pixels, so the room worked out from them can be off by a pixel at a screen scaling such as 125%. Setting it for less
 * changed the box's height by that much, which gave another number, and so on without end: the box shook at its end, and each shake was
 * a scroll that closed the menu just opened there (the user, 2026-12-24).
 */
const ROOM_SLACK = 1;

/** Pixels between two marks outside a table: a scroll there comes to rest at most half of this from where the user left it. */
const FREE_STEP = 2;

/** The nearest box round `from` (or `from` itself) that scrolls up and down. */
export function scrollerOf(from: HTMLElement): HTMLElement | null {
  for (let el: HTMLElement | null = from; el !== null; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") return el;
  }
  return null;
}

/**
 * Where a sticky cell stands while it is held, from the top of the box's view; null when the cell is not sticky, or is held only at the
 * box's side, as the names of a wide table are. The browser counts
 * a cell's `top` from the inner edge of the box's padding, `padding` pixels down from the view's top.
 */
function heldAt(cell: Element | null, padding: number): number | null {
  if (cell === null) return null;
  const style = getComputedStyle(cell);
  return style.position === "sticky" && style.top !== "auto" ? padding + (parseFloat(style.top) || 0) : null;
}

/**
 * The scroll places of one table, from the top of the box's content: where each row stands whole under what is held, and the end.
 * `padding` is the box's own, over its content.
 */
function tableStops(table: HTMLTableElement, origin: number, padding: number): number[] {
  const head = table.querySelector(":scope > thead th");
  const headAt = heldAt(head, padding);
  if (head === null || headAt === null) return [];
  const headBottom = headAt + head.getBoundingClientRect().height;
  // The bottom of what is held over the rows that follow: the head, then the latest chapter's or section's row under it.
  let held = headBottom;
  let end: number | null = null;
  const stops: number[] = [];
  for (const row of table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr, :scope > tfoot > tr")) {
    const rect = row.getBoundingClientRect();
    if (rect.height === 0) continue;
    const top = rect.top - origin;
    const cell = row.firstElementChild;
    const at = heldAt(cell, padding);
    if (cell !== null && at !== null) {
      // A row that is held itself is whole twice: when it comes up under what is held (the rows before it have all gone under),
      // and when it stands in its held place, over the row it takes over from.
      stops.push(top - held, top - at);
      held = Math.max(headBottom, at + cell.getBoundingClientRect().height);
    } else stops.push(top - held);
    end = rect.bottom - origin;
  }
  if (end !== null) stops.push(end - held);
  return stops;
}

/**
 * Every place the box may rest, in order, and the room to add at its end. `room` is the room already added, which is taken off
 * first, so the room comes out the same however often it is worked out.
 */
function restingPlaces(box: HTMLElement, room: number): { places: number[]; room: number } {
  const rect = box.getBoundingClientRect();
  const origin = rect.top + box.clientTop - box.scrollTop;
  const last = box.scrollHeight - box.clientHeight - room;
  if (last <= 0) return { places: [], room: 0 };
  const padding = parseFloat(getComputedStyle(box).paddingTop) || 0;
  const tables = [...box.querySelectorAll<HTMLTableElement>(".plan-table")].map((t) => tableStops(t, origin, padding)).filter((s) => s.length > 0);
  // When the end of the box falls among a table's rows, the room that brings it to the next whole row.
  let added = 0;
  for (const stops of tables) {
    const next = stops.find((s) => s >= last - 0.5);
    if (next !== undefined && (stops[0] as number) < last) added = Math.max(0, next - last);
  }
  const end = last + added;
  // The top of the box: nothing has gone under the head there.
  const places: number[] = [0];
  const free = (from: number, to: number): void => {
    for (let at = Math.max(0, from); at < to; at += FREE_STEP) places.push(at);
  };
  let from = 0;
  for (const stops of tables) {
    free(from, Math.min(stops[0] as number, end));
    for (const s of stops) if (s >= 0 && s <= end) places.push(s);
    from = Math.max(from, stops[stops.length - 1] as number);
  }
  free(from, end);
  places.push(end);
  return { places, room: added };
}

/**
 * Keeps the rows of the tables in the box round `inside` (or in `inside` itself, when it scrolls) whole at the top. `inPage` tells
 * of a tab whose page scrolls in its stead (tab-room.ts): when it changes, the box that scrolls is another one.
 */
export function useWholeRows(inside: RefObject<HTMLElement | null>, inPage = false): void {
  useEffect(() => {
    const from = inside.current;
    const box = from === null ? null : scrollerOf(from);
    if (box === null) return;
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    // Clipped, so no mark can make the box longer; "clip" rather than "hidden", which would make the layer a scroller of its own.
    Object.assign(layer.style, { position: "absolute", top: "0", left: "0", width: "0", height: "0", overflow: "clip", pointerEvents: "none" });
    box.append(layer);
    const marks = new Map<string, HTMLElement>();
    let room = 0;

    const place = (): void => {
      const next = restingPlaces(box, room);
      const padding = parseFloat(getComputedStyle(box).scrollPaddingTop) || 0;
      // Rounded, so a fraction of a pixel in how the page is drawn never sets it again and again.
      const rounded = Math.round(next.room * 100) / 100;
      if (Math.abs(next.room - room) > ROOM_SLACK) {
        room = rounded;
        box.style.setProperty("--rows-end", `${room}px`);
      }
      const wanted = new Set(next.places.map((p) => (p + padding).toFixed(2)));
      for (const [key, mark] of marks) {
        if (wanted.has(key)) continue;
        mark.remove();
        marks.delete(key);
      }
      for (const key of wanted) {
        if (marks.has(key)) continue;
        const mark = document.createElement("div");
        Object.assign(mark.style, { position: "absolute", left: "0", top: `${key}px`, width: "1px", height: "1px", scrollSnapAlign: "start" });
        layer.append(mark);
        marks.set(key, mark);
      }
    };

    const sizes = new ResizeObserver(() => later());
    const watched = new Set<Element>();
    // The box, what it holds and its tables: a change of size in any of them can move the rows.
    const watch = (): void => {
      for (const el of [box, ...box.children, ...box.querySelectorAll(".plan-table")]) {
        if (el === layer || watched.has(el)) continue;
        watched.add(el);
        sizes.observe(el);
      }
    };
    let frame = 0;
    const later = (): void => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        watch();
        place();
      });
    };
    const changes = new MutationObserver((list) => {
      if (list.some((m) => !layer.contains(m.target))) later();
    });
    changes.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open"] });
    later();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      changes.disconnect();
      layer.remove();
      box.style.removeProperty("--rows-end");
    };
  }, [inside, inPage]);
}

// Where a box that scrolls was scrolled to, kept so that coming back finds the same passage (the user, 2026-12-16; drawn with
// Astra, docs/reviews/scroll-consult/). A page names what its box shows ("note/ab-08/<version>", "lesson/412", "library/courses"), and the
// box's place is kept under that name in two stores:
//   - the entry of the Back and Forward list it was shown in (nav.ts), so Back, Forward and a side bar press that returns to a page
//     lead back to where that visit was, and two visits to one note each keep their own;
//   - for a thing whose place outlives the visit (a list, a tab, an unfinished lesson), the app's store above the pages (lasting.ts),
//     so opening it again by any way finds it where it was left.
// What the user opens by themself (a note from a list, the search or a link) starts at its top unless it has such a lasting place.
//
// A place is the block at the box's top and how far past that block's top the box was, with the pixels as a fallback, so a figure
// that loads above it, a margin that folds or a window that is narrower still leads back to the same passage. It is put back before
// the page is first painted, and held there for a moment while late content (a figure, maths, the margins' layout) moves it; any
// wheel, press, key or touch of the user's, or any scroll the hook did not make itself, ends that at once.
//
// Kept in memory only, as both stores are: the places start again each time the app opens (the user, 2026-12-16).
import { useLayoutEffect, useRef, type RefObject } from "react";
import { lasting, setLasting } from "./lasting.ts";
import { isReturn, keepScroll, scrollOf, type ScrollPos } from "./nav.ts";

/**
 * How long a place that was put back is held while late content moves the page: a guard well above the latest move measured in the
 * dummy app on 2026-12-16, 14 ms for a note with a figure and 28 ms for a lesson brought back by the side bar. The user's own wheel,
 * press, key or touch ends it sooner.
 */
const SETTLE_MS = 1000;

/** What the user does that takes the box out of the hook's hands. */
const USER_INPUTS = ["wheel", "pointerdown", "keydown", "touchstart"] as const;

interface Options {
  /** A name in lasting.ts for a place that outlives the visit: a list's, a tab's, an unfinished lesson's. */
  keep?: string | undefined;
  /** A CSS selector of the blocks a place is told by: a note's paragraphs, a lesson's blocks. Without it a place is pixels alone. */
  anchors?: string | undefined;
  /** Where the box starts when no place is kept for it: an unfinished lesson's first passage not yet read. */
  start?: (() => ScrollPos | null) | undefined;
  /**
   * Where the thing whose place is kept begins in the box, when other things stand over it: a tab under its page's title and banners.
   * Its place is counted from there, and its top is wherever the box shows it whole.
   */
  from?: (() => number) | undefined;
}

/**
 * A block of the box with its name: its id, or the name of the nearest group round it (an element with an id, or one marked
 * `data-scroll-group`) and its place among the blocks there.
 */
interface Named {
  el: Element;
  name: string;
}

function namedBlocks(box: HTMLElement, selector: string): Named[] {
  const counts = new Map<string, number>();
  const blocks: Named[] = [];
  for (const el of box.querySelectorAll(selector)) {
    if (el.id !== "") {
      blocks.push({ el, name: el.id });
      continue;
    }
    const holder = el.parentElement?.closest("[id], [data-scroll-group]") ?? null;
    const group = holder !== null && box.contains(holder) ? holder.id || (holder.getAttribute("data-scroll-group") ?? "") : "";
    const n = counts.get(group) ?? 0;
    counts.set(group, n + 1);
    blocks.push({ el, name: `${group}#${n}` });
  }
  return blocks;
}

/** The line the box's content scrolls under: the top of its inside. */
function lineOf(box: HTMLElement): number {
  return box.getBoundingClientRect().top + box.clientTop;
}

/**
 * Where the box is scrolled to now. The block is the innermost one the box's top line crosses, or, in a gap between blocks, the
 * nearest one below the line. `from` is where the thing whose place this is begins in the box.
 */
export function readPlace(box: HTMLElement, anchors: string | undefined, from = 0): ScrollPos {
  const top = box.scrollTop - from;
  if (top <= 0) return { top: 0 };
  if (anchors === undefined) return { top };
  const line = lineOf(box);
  let crossing: { name: string; top: number } | null = null;
  let below: { name: string; top: number } | null = null;
  for (const { el, name } of namedBlocks(box, anchors)) {
    const r = el.getBoundingClientRect();
    // A block that is not drawn (in a tab not shown, a closed fold) has no place.
    if (r.width === 0 && r.height === 0) continue;
    if (r.top <= line && r.bottom > line) crossing = { name, top: r.top };
    else if (r.top > line && (below === null || r.top < below.top)) below = { name, top: r.top };
  }
  const at = crossing ?? below;
  return at === null ? { top } : { top, anchor: at.name, offset: line - at.top };
}

/** Scrolls the box to a place: its block back where it stood under the line, or its pixels when the block is not there. */
export function putPlace(box: HTMLElement, pos: ScrollPos, anchors: string | undefined, from = 0): void {
  if (pos.anchor !== undefined && anchors !== undefined) {
    const block = namedBlocks(box, anchors).find((b) => b.name === pos.anchor);
    if (block !== undefined) {
      const past = lineOf(box) - block.el.getBoundingClientRect().top;
      box.scrollTop += (pos.offset ?? 0) - past;
      return;
    }
  }
  // At its top, the thing is left where it is while what stands over it is in view.
  box.scrollTop = pos.top > 0 ? from + pos.top : Math.min(box.scrollTop, from);
}

/**
 * Keeps and puts back where `box` is scrolled to while it shows `name`; null while what it shows is not drawn yet (a note still
 * loading), when nothing is kept or put back. A new name is a new thing in the box: it goes to its own place, or to its top.
 */
export function useScrollPlace(box: RefObject<HTMLElement | null>, name: string | null, options: Options = {}): void {
  const { keep, anchors } = options;
  const start = useRef(options.start);
  start.current = options.start;
  const from = useRef(options.from);
  from.current = options.from;
  /** The scroll position the hook last set, so the scroll event that follows is not taken for the user's. */
  const setTo = useRef<number | null>(null);
  /** Ends the hold on a place that was put back, while one runs. */
  const endHold = useRef<(() => void) | null>(null);

  // What the box shows has changed: it goes to its place, before the page is painted, and is held there for a moment.
  useLayoutEffect(() => {
    const el = box.current;
    if (name === null || el === null) return undefined;
    // The note windows and the pop-outs are not in the Back and Forward list: only a place kept in lasting.ts reaches them.
    const inMain = el.ownerDocument === document;
    const kept = keep === undefined ? undefined : lasting<ScrollPos | undefined>(keep, undefined);
    const pos = (inMain && isReturn() ? scrollOf(name) : undefined) ?? kept ?? start.current?.() ?? { top: 0 };
    const put = (): void => {
      putPlace(el, pos, anchors, from.current?.());
      setTo.current = el.scrollTop;
    };
    put();
    // A box at its top stays there by itself.
    if (pos.top <= 0 && pos.anchor === undefined) return undefined;
    const win = el.ownerDocument.defaultView ?? window;
    const observer = new win.ResizeObserver(put);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      observer.disconnect();
      win.clearTimeout(timer);
      for (const input of USER_INPUTS) win.removeEventListener(input, end, true);
      if (endHold.current === end) endHold.current = null;
    };
    const timer = win.setTimeout(end, SETTLE_MS);
    for (const input of USER_INPUTS) win.addEventListener(input, end, { capture: true, passive: true });
    endHold.current = end;
    return end;
    // The options are read when the name changes; a page gives the same ones for the same name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, name]);

  // The user scrolls: the place is kept at once, in the entry shown and under the lasting name. A box hears at most one scroll event a
  // frame, so measuring each one costs a frame's worth, and the last scroll before the user leaves is always kept.
  useLayoutEffect(() => {
    const el = box.current;
    if (name === null || el === null) return undefined;
    const inMain = el.ownerDocument === document;
    const onScroll = (): void => {
      // The scroll the hook's own setting made says nothing new.
      if (setTo.current !== null && Math.abs(el.scrollTop - setTo.current) < 1) return;
      setTo.current = null;
      endHold.current?.();
      const pos = readPlace(el, anchors, from.current?.());
      if (inMain) keepScroll(name, pos);
      if (keep !== undefined) setLasting<ScrollPos | undefined>(keep, pos, undefined);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
    // As above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, name]);
}

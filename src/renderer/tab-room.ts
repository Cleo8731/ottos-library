// Which part scrolls on a page that is a title and banners over a row of tabs (TabsBox.tsx). The page stands still while the chosen
// tab scrolls. When what stands over the tab leaves it too little room, the page scrolls instead and the tab grows to its full
// height, with the row of tabs held at the top of the page. One of the two scrolls, never both, so a turn of the wheel has one effect.
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { scrollerOf } from "./whole-rows.ts";

/**
 * The least room, in pixels, in which a tab scrolls by itself. It holds a place to drop files, a table's head and the first two rows
 * (250 pixels in a course's Materials); with less, no file would be in view when the tab opens.
 */
const LEAST_ROOM = 256;

/** How far down the page's content an element begins, however far the page is scrolled. */
function startIn(page: HTMLElement, el: HTMLElement): number {
  return el.getBoundingClientRect().top - page.getBoundingClientRect().top - page.clientTop + page.scrollTop;
}

interface PageScroll {
  /** The element of the page that scrolls when the tab does not. */
  page: RefObject<HTMLElement | null>;
  /** The height of the row of tabs while the page scrolls, which a table's head is held under; null while the tab scrolls by itself. */
  bar: number | null;
  /** Where the row of tabs begins in the page: what is above it is scrolled away before anything of the tab is. */
  tabsStart: () => number;
}

/** Watches the room of `tab`, the part of `tabs` under its row of names. With `on` false the tab always scrolls by itself. */
export function usePageScroll(tabs: RefObject<HTMLElement | null>, tab: RefObject<HTMLElement | null>, on: boolean): PageScroll {
  const page = useRef<HTMLElement | null>(null);
  const [bar, setBar] = useState<number | null>(null);
  useLayoutEffect(() => {
    const whole = tabs.current;
    const el = tab.current;
    const scroller = on && whole?.parentElement ? scrollerOf(whole.parentElement) : null;
    page.current = scroller;
    if (scroller === null || whole === null || el === null) return undefined;
    const measure = (): void => {
      const start = startIn(scroller, el);
      setBar(scroller.clientHeight - start < LEAST_ROOM ? start - startIn(scroller, whole) : null);
    };
    measure();
    // The window's height, a banner that comes, goes or wraps, and a tab that grows each change one of these.
    const sizes = new ResizeObserver(measure);
    for (const part of [scroller, ...scroller.children, el]) sizes.observe(part);
    return () => sizes.disconnect();
  }, [tabs, tab, on]);
  return {
    page,
    bar,
    tabsStart: () => (page.current !== null && tabs.current !== null ? startIn(page.current, tabs.current) : 0),
  };
}

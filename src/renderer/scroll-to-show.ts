// Brings an element into view in its scrolling area, over a short time (about 200 ms), or at once when the system asks for reduced motion.
// The browser's own smooth scroll takes as long as it likes, so this moves the scroll position itself.

/** How far the scrolling area must move to show a block: its top and height as the user sees them, and the visible band's top and bottom. */
export function scrollDelta(top: number, height: number, viewTop: number, viewBottom: number): number {
  // A block taller than the band cannot fit: its top (the heading) goes to the top of the band.
  if (height > viewBottom - viewTop || top < viewTop) return top - viewTop;
  if (top + height > viewBottom) return top + height - viewBottom;
  return 0;
}

/** The nearest ancestor that scrolls up and down; the page itself when none does. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p !== null; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/**
 * Scrolls so that `el` is in view, leaving the room the scroller keeps free (its scroll padding, which clears the stuck bottom bar).
 * With `placeAt`, it scrolls instead so the top of `el` sits that many pixels below the top of the scrolling area, even when `el` is in view already.
 * The scroller cannot move past its own ends, so near the end of a short page the element stays lower.
 */
export function scrollToShow(el: HTMLElement, ms = 200, placeAt?: number): void {
  const scroller = scrollerOf(el);
  const style = getComputedStyle(scroller);
  const isPage = scroller === document.scrollingElement || scroller === document.documentElement;
  const areaTop = isPage ? 0 : scroller.getBoundingClientRect().top;
  const rect = el.getBoundingClientRect();
  const viewTop = (Number.parseFloat(style.scrollPaddingTop) || 0) + 12;
  const viewBottom = scroller.clientHeight - (Number.parseFloat(style.scrollPaddingBottom) || 0);
  const delta = placeAt === undefined ? scrollDelta(rect.top - areaTop, rect.height, viewTop, viewBottom) : rect.top - areaTop - placeAt;
  const from = scroller.scrollTop;
  const to = Math.max(0, Math.min(from + delta, scroller.scrollHeight - scroller.clientHeight));
  if (Math.abs(to - from) < 1) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    scroller.scrollTop = to;
    return;
  }
  const start = performance.now();
  const step = (now: number): void => {
    const t = Math.min(1, (now - start) / ms);
    scroller.scrollTop = from + (to - from) * (1 - (1 - t) * (1 - t));
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

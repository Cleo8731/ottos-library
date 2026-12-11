// How much room the page's column has: the window's width less the side bar's. A part whose markup changes with its room (a
// table that leaves a column out) asks here and not the window, because collapsing the side bar widens the column while the
// window stays as it is. A part that only changes its styles uses a container query in its stylesheet instead.
import { useSyncExternalStore } from "react";

/** The column's width in pixels. Until the frame is drawn nothing is known, and no part counts as narrow. */
let width = Number.POSITIVE_INFINITY;
const listeners = new Set<() => void>();

/**
 * Measures the room beside this side bar for as long as it is drawn, and returns the stop. The frame gives it to the side bar
 * as its `ref` (App.tsx), so the first measure is taken before the first page is painted.
 */
export function watchPageRoom(sideBar: HTMLElement | null): (() => void) | undefined {
  if (sideBar === null) return undefined;
  const measure = (): void => {
    const next = document.documentElement.clientWidth - sideBar.getBoundingClientRect().width;
    if (next === width) return;
    width = next;
    for (const listener of listeners) listener();
  };
  // The side bar's own width changes when it collapses; the window's, when the user drags its edge.
  const observer = new ResizeObserver(measure);
  observer.observe(sideBar);
  window.addEventListener("resize", measure);
  measure();
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", measure);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while the page's column is narrower than this many pixels. A page drawn as text, with no window, is not narrow. */
export function usePageNarrowerThan(px: number): boolean {
  return useSyncExternalStore(
    subscribe,
    () => width < px,
    () => false,
  );
}

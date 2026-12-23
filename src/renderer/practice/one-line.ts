// The row of tabs over a written problem's work is one line of text high at every width (the user, 2026-12-22): a count, the "Empty" tag and
// a failed upload's mark stand beside their tab's name, never under it. How long the row is depends on what the tabs hold, so it is measured:
// while it is longer than its room, things give way one after another, and ink.css draws each step.
import { useLayoutEffect, type RefObject } from "react";
import { useHostWindow } from "../host-window.ts";

/**
 * What gives way, in turn: the wide gaps, the icon before Final answer, the word in its tag (a ring is left), the gaps again, and last the
 * ends of the names, the longest first, so that the short ones stay whole for as long as they can.
 */
const STEPS = ["gaps", "icon", "word", "close", "final", "handwrite", "names"];

function fit(row: HTMLElement): void {
  for (let n = 0; n <= STEPS.length; n++) {
    row.dataset["tight"] = STEPS.slice(0, n).join(" ");
    if (row.scrollWidth <= row.clientWidth) break;
  }
  // A name that is cut is whole at the pointer.
  for (const name of row.querySelectorAll<HTMLElement>(".item-work-name")) {
    if (name.scrollWidth > name.clientWidth) name.title = name.textContent;
    else name.removeAttribute("title");
  }
}

/** Fits the row again when its room changes, and when `words` do: what the tabs say, as one string. */
export function useOneLine(row: RefObject<HTMLElement | null>, words: string): void {
  // A side in a window of its own is measured by that window.
  const host = useHostWindow();
  useLayoutEffect(() => {
    const el = row.current;
    if (el === null) return undefined;
    fit(el);
    const observer = new host.ResizeObserver(() => fit(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [row, words, host]);
}

// The outline beside a long page's reading column: a lesson's (learn/LessonPage.tsx) and a note's (library/ReaderFrame.tsx). One
// list in the left margin names the page's parts, marks the part being read, and scrolls to a part when it is pressed. When the
// page is too narrow for its margins the list folds above the text. Both pages draw it with the same classes, so it looks the same
// on each (learn.css; Reading Room marks the place with a dot, theme-reading-room.css).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { foldMargins, MARGIN_MIN_PX, readingAnchor } from "./learn/outline.ts";

export interface OutlineEntry {
  /** The words in the outline. */
  label: string;
  /** The id of the element to scroll to. */
  anchor: string;
  /** A class that styles the entry by its kind (a lesson's "heading", "recap", ...). */
  kind?: string;
  /** 0 for a main entry, 1 for an entry listed under the heading above it. */
  level?: 0 | 1;
}

/** The outline's list. `label` names it for a screen reader ("Lesson outline"). */
export function OutlineList({ label, entries, active, onGo }: { label: string; entries: readonly OutlineEntry[]; active: string | null; onGo: (anchor: string) => void }) {
  return (
    <nav aria-label={label}>
      <ol className="lesson-outline">
        {entries.map((entry) => (
          <li key={entry.anchor} className={`level-${entry.level ?? 0}`}>
            <button
              type="button"
              className={`lesson-outline-item ${entry.kind ?? ""} level-${entry.level ?? 0}`}
              aria-current={entry.anchor === active ? "location" : undefined}
              onClick={() => onGo(entry.anchor)}
            >
              {entry.label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Scrolls the box to a part, without the animation when the user asks the system for less motion. The part is looked for in the
 * box's own window: a note in a window of its own has the same ids as the same note in the app's.
 */
export function scrollToAnchor(box: HTMLElement | null, anchor: string): void {
  const doc = box?.ownerDocument ?? document;
  const reduce = (doc.defaultView ?? window).matchMedia("(prefers-reduced-motion: reduce)").matches;
  doc.getElementById(anchor)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/**
 * The part being read, as `readingAnchor` (learn/outline.ts) picks it from where each part's top stands in the scrolling box.
 * A part chosen in the outline stays marked until the user scrolls or presses a key: the scroll it starts can end with a later
 * part's top past the reading line, or at the box's bottom, which would otherwise take the mark.
 */
export function useActiveAnchor(scroller: RefObject<HTMLElement | null>, entries: readonly OutlineEntry[]): [string | null, (anchor: string) => void] {
  const [active, setActive] = useState<string | null>(null);
  const chosen = useRef(false);
  const key = entries.map((e) => e.anchor).join("|");
  useEffect(() => {
    const root = scroller.current;
    if (root === null || typeof IntersectionObserver === "undefined") return;
    const anchors = key === "" ? [] : key.split("|");
    // The parts are looked for in the box's own window, as in scrollToAnchor.
    const doc = root.ownerDocument;
    const mark = (): void => {
      if (chosen.current) return;
      // The bottom counts only on a page that scrolls, and within 2 px of it, as the box's height may have a fraction.
      const atBottom = root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
      const boxTop = root.getBoundingClientRect().top;
      const parts = anchors.flatMap((anchor) => {
        const el = doc.getElementById(anchor);
        return el === null ? [] : [{ anchor, top: el.getBoundingClientRect().top - boxTop }];
      });
      const reading = readingAnchor(parts, atBottom);
      if (reading !== null) setActive(reading);
    };
    // Scrolling moves the parts; the observer also hears a part move in or out of view without a scroll (a figure that
    // finishes loading pushes the text down), and it reports every part once at the start.
    const observer = new (doc.defaultView ?? window).IntersectionObserver(mark, { root });
    for (const anchor of anchors) {
      const el = doc.getElementById(anchor);
      if (el !== null) observer.observe(el);
    }
    const release = (): void => {
      chosen.current = false;
    };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const input of inputs) root.addEventListener(input, release, { passive: true });
    root.addEventListener("scroll", mark, { passive: true });
    return () => {
      observer.disconnect();
      for (const input of inputs) root.removeEventListener(input, release);
      root.removeEventListener("scroll", mark);
    };
  }, [scroller, key]);
  const choose = useCallback((anchor: string): void => {
    chosen.current = true;
    setActive(anchor);
  }, []);
  return [active, choose];
}

/**
 * True when the box is too narrow for both margins beside the reading column, each `marginMin` pixels wide; measured again whenever
 * the box or the column's width changes. The probe is as wide as the reading column is when the margins stand beside it.
 */
export function useFoldedMargins(panel: RefObject<HTMLElement | null>, probe: RefObject<HTMLElement | null>, marginMin = MARGIN_MIN_PX): boolean {
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const panelEl = panel.current;
    const probeEl = probe.current;
    if (panelEl === null || probeEl === null) return;
    const measure = (): void => setFolded(foldMargins(panelEl.clientWidth, probeEl.offsetWidth, marginMin));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panelEl);
    observer.observe(probeEl);
    return () => observer.disconnect();
  }, [panel, probe, marginMin]);
  return folded;
}

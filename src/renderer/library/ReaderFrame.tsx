// The frame of a note's page, written or not (NoteReader, ShellReader): the reading column in the middle, and where the page is wide
// enough, the outline of the note's parts and the sections under them in the left margin and the Sources and Metadata in the right one. Where it is not, the
// outline folds above the text, as a lesson's does (page-outline.tsx), and the Sources and Metadata keep their own narrow layouts
// (library.css). A note not written yet has no outline but the same frame, so stepping through a course keeps the text in one place.
// The frame keeps where the note was scrolled to (scroll-place.ts), told by the paragraph at the top of the box.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { FoldSummary } from "../Fold.tsx";
import { useDestination } from "../banner-target.ts";
import { OutlineList, scrollToAnchor, useActiveAnchor, useFoldedMargins, type OutlineEntry } from "../page-outline.tsx";
import { useScrollPlace } from "../scroll-place.ts";

/**
 * The room each margin needs beside the column for the outline to stand in the left one: the Sources' narrowest box, 192 px, with
 * the 48 px of space around it. Measured 2026-12-16 at the default text size: Reading Room's note box is 1194 px wide or more from
 * a 1400 px window, Glass Workbench's (inside its glass panel) from about a 1540 px window.
 */
const NOTE_MARGIN_MIN_PX = 240;

/**
 * The blocks a place in a note is told by: the title's block, each part of the column under it, and each paragraph, list, formula
 * and figure of the text. The outline folded above the text is left out, since it is there only in a narrow window.
 */
const NOTE_ANCHORS = ".reader-head, .reader-main > :not(details), .prose > *, .note-part > *, .reader-section > *";

interface Props {
  /**
   * What the page shows, for the place it is scrolled to: the note and the version of its text, so a note written again opens at its
   * title, and a note not written yet has a name of its own.
   */
  place: string;
  destination?: string;
  /** The outline's entries, in page order; none for a page with no outline. */
  outline: readonly OutlineEntry[];
  /** A class of the page's own, beside "reader". */
  className?: string;
  /** The page's contents; `fold` is the outline folded, to stand at the top of the text, or null. */
  children: (fold: ReactNode) => ReactNode;
}

export function ReaderFrame({ place, destination, outline: entries, className, children }: Props) {
  const article = useDestination<HTMLElement>(destination ?? place);
  const probe = useRef<HTMLSpanElement | null>(null);
  // The box that scrolls the note: the Library's reading body, in the main window or the note's own.
  const scroller = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    scroller.current = article.current?.closest<HTMLElement>(".library-body") ?? null;
  }, []);
  useScrollPlace(scroller, place, { anchors: NOTE_ANCHORS });
  const folded = useFoldedMargins(scroller, probe, NOTE_MARGIN_MIN_PX);
  const [active, setActive] = useActiveAnchor(scroller, entries);
  const go = (anchor: string): void => {
    setActive(anchor);
    scrollToAnchor(scroller.current, anchor);
  };
  const list = entries.length === 0 ? null : <OutlineList label="Note outline" entries={entries} active={active} onGo={go} />;

  return (
    <article className={["reader", folded ? null : "wide", className].filter((c) => c != null).join(" ")} ref={article}>
      {/* Its width is the reading measure, so the page can tell when the margins fit. */}
      <span className="reader-probe" ref={probe} aria-hidden="true" />
      {!folded && list !== null && (
        <aside className="reader-outline">
          <h2 className="label label-block">Outline</h2>
          {list}
        </aside>
      )}
      {children(
        folded && list !== null ? (
          <details className="lesson-fold-outline reader-outline-fold">
            <FoldSummary>Outline</FoldSummary>
            {list}
          </details>
        ) : null,
      )}
    </article>
  );
}

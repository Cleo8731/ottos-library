// The frame of a note's page, written or not (NoteReader, ShellReader): the reading column in the middle, and where the page is wide
// enough, the outline of the note's parts and the sections under them in the left margin and the Sources and Metadata in the right one. Where it is not, the
// outline folds above the text, as a lesson's does (page-outline.tsx), and the Sources and Metadata keep their own narrow layouts
// (library.css). A note not written yet has no outline but the same frame, so stepping through a course keeps the text in one place.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { FoldSummary } from "../Fold.tsx";
import { OutlineList, scrollToAnchor, useActiveAnchor, useFoldedMargins, type OutlineEntry } from "../page-outline.tsx";

/**
 * The room each margin needs beside the column for the outline to stand in the left one: the Sources' narrowest box, 192 px, with
 * the 48 px of space around it. Measured 2026-12-16 at the default text size: Reading Room's note box is 1194 px wide or more from
 * a 1400 px window, Glass Workbench's (inside its glass panel) from about a 1540 px window.
 */
const NOTE_MARGIN_MIN_PX = 240;

interface Props {
  /** The outline's entries, in page order; none for a page with no outline. */
  outline: readonly OutlineEntry[];
  /** A class of the page's own, beside "reader". */
  className?: string;
  /** The page's contents; `fold` is the outline folded, to stand at the top of the text, or null. */
  children: (fold: ReactNode) => ReactNode;
}

export function ReaderFrame({ outline: entries, className, children }: Props) {
  const article = useRef<HTMLElement | null>(null);
  const probe = useRef<HTMLSpanElement | null>(null);
  // The box that scrolls the note: the Library's reading body, in the main window or the note's own.
  const scroller = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    scroller.current = article.current?.closest<HTMLElement>(".library-body") ?? null;
  }, []);
  const folded = useFoldedMargins(scroller, probe, NOTE_MARGIN_MIN_PX);
  const [active, setActive] = useActiveAnchor(scroller, entries);
  const go = (anchor: string): void => {
    setActive(anchor);
    scrollToAnchor(anchor);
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

// Small parts whose words are placed against the window, not inside the page, so a box that clips or a bar that stays in view
// never cuts them off (docs/design-rules.md, section 0):
//
// - HoverNote: a name with a short description that shows beside it while the pointer rests on the name, or the keyboard is at it.
//   It is for a row of a list or a table whose one-sentence description is wanted now and then: the row stays one line, and
//   nothing is nested under it.
// - FloatTip: a "?" like HelpTip's, for the head of a table that stays in view while the page scrolls, and for the place to drop
//   files (FileDrop.tsx), which stands in the middle of a page or of a narrow pane.
// - useHoverTip: the same words for any element of a bar that stays in view, such as a note page's links to the course's previous
//   and next notes, whose tip names the note in full.
// - useIconTip: the words of an icon that stands alone, such as the state of a Practice card (practice/CardMarks.tsx).
//
// The words open under their owner, or over it when it is near the bottom of the window. Scrolling or resizing the window puts them
// away, since the owner moves and the words would not; so does Escape, wherever the keyboard is.
import { CircleQuestionMark } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** How long the pointer rests on a name before its note shows, so a pointer crossing the rows does not flash a note for each. */
const REST_MS = 250;
/** The gap between the owner and its words, in pixels. */
const GAP = 6;
/** The room the words need under their owner; with less, they open over it. */
const ROOM_BELOW = 190;
/** The widest the words are drawn (`.hover-note` in styles.css), which keeps them inside the window's right edge. */
const WIDTH = 360;

/** What shows and hides the words, for the element they belong to. */
interface Owner {
  onMouseEnter: (e: { currentTarget: HTMLElement }) => void;
  onMouseLeave: () => void;
  onFocus: (e: { currentTarget: HTMLElement }) => void;
  onBlur: () => void;
  onKeyDown: (e: { key: string }) => void;
}

/** A modal is above every layer of the page. Its tips must be inside it, clear of the body that scrolls. */
interface Place {
  dialog: HTMLDialogElement | null;
  style: CSSProperties;
}

/** Where the words are drawn, once they show, and the handlers for their owner. `rest` is how long the pointer rests before they show. */
function useFloat(rest: number): { place: Place | null; owner: Owner; hide: () => void } {
  const [place, setPlace] = useState<Place | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const hide = (): void => {
    window.clearTimeout(timer.current);
    setPlace(null);
  };
  const show = (owner: HTMLElement, wait: number): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const r = owner.getBoundingClientRect();
      const left = Math.max(GAP, Math.min(r.left, window.innerWidth - WIDTH - GAP));
      const style = window.innerHeight - r.bottom < ROOM_BELOW ? { left, bottom: window.innerHeight - r.top + GAP } : { left, top: r.bottom + GAP };
      setPlace({ dialog: owner.closest("dialog"), style });
    }, wait);
  };

  useEffect(() => {
    if (place === null) return undefined;
    const away = (): void => setPlace(null);
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      if (e.target instanceof Node && place.dialog?.contains(e.target)) e.preventDefault();
      setPlace(null);
    };
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("keydown", escape, true);
    };
  }, [place]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return {
    place,
    hide,
    owner: {
      onMouseEnter: (e) => show(e.currentTarget, rest),
      onMouseLeave: hide,
      onFocus: (e) => show(e.currentTarget, 0),
      onBlur: hide,
      onKeyDown: (e) => {
        if (e.key === "Escape") hide();
      },
    },
  };
}

/** The words themselves: always in the page, unseen, so a screen reader reads them as their owner's description; drawn against the window while they show. */
function Words({ id, place, children }: { id: string; place: Place | null; children: ReactNode }): ReactElement {
  return (
    <>
      <span id={id} hidden>
        {children}
      </span>
      <Shown place={place}>{children}</Shown>
    </>
  );
}

function Shown({ place, children }: { place: Place | null; children: ReactNode }): ReactElement | null {
  if (place === null) return null;
  return createPortal(
    <span role="tooltip" className="hover-note" style={place.style}>
      {children}
    </span>,
    place.dialog ?? document.body,
  );
}

interface NoteProps {
  /** The description: one or two short sentences. */
  note: string;
  /** The name it describes. */
  children: ReactNode;
  className?: string;
}

export function HoverNote({ note, children, className }: NoteProps): ReactElement {
  const noteId = useId();
  const { place, owner } = useFloat(REST_MS);
  return (
    <>
      <span className={`hover-note-name${className === undefined ? "" : ` ${className}`}`} tabIndex={0} aria-describedby={noteId} {...owner}>
        {children}
      </span>
      <Words id={noteId} place={place}>
        {note}
      </Words>
    </>
  );
}

/**
 * Window-placed words for any element: spread `owner` on it, give it `aria-describedby={id}`, and draw `words` beside it. `hide`
 * puts the words away, as a press that changes what the element leads to should.
 */
export function useHoverTip(tip: ReactNode): { owner: Owner; id: string; words: ReactElement; hide: () => void } {
  const id = useId();
  const { place, owner, hide } = useFloat(REST_MS);
  return { owner, id, hide, words: <Words id={id} place={place}>{tip}</Words> };
}

/**
 * The words of an icon that stands alone. The icon takes them as its name (`aria-label`), so the page holds them once more only while
 * they show. Draw `words` beside the icon and spread `owner` on it.
 */
export function useIconTip(tip: string): { owner: Owner; words: ReactElement } {
  const { place, owner } = useFloat(REST_MS);
  return { owner, words: <Shown place={place}>{tip}</Shown> };
}

interface TipProps {
  /** The tip's words: one or two short sentences, or a few short lines (each a `span.tip-line`) for the values of one column. */
  tip: ReactNode;
  /** What the tip is about, for a screen reader: "About: Depth". */
  label: string;
}

export function FloatTip({ tip, label }: TipProps): ReactElement {
  const tipId = useId();
  const { place, owner } = useFloat(0);
  return (
    <>
      <button type="button" className="help-tip-button" aria-label={label} aria-describedby={tipId} {...owner}>
        <CircleQuestionMark size={15} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <Words id={tipId} place={place}>
        {tip}
      </Words>
    </>
  );
}

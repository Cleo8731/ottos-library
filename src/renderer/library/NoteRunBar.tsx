// A note page's bar (the user, 2026-12-15 and 2026-12-16; first composed with Astra, docs/reviews/note-nav-consult/session-2): the
// search and its filters in the middle, with the previous note of the note's course to their left and the next to their right, in the
// course's teaching order. Each is said in plain words, "Previous Note:" and "Next Note:", with only the note's name a link. The
// course is named under the note's title (PlaceLine), where a note several courses hold lets the user choose it, and the course's
// "Studied before?" stands there too (StudiedBefore.tsx). The bar stays in view while the note scrolls, so the user can read a note,
// mark it and step on without leaving the page.
//
// The two places are as wide as each other at every width, so the search stays in the middle; a name longer than its place is cut,
// with its full words in the link's tip. At a course's end the place stays, empty.
import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useHoverTip } from "../HoverNote.tsx";
import { wantHeadingFocus, type NoteRunView, type RunNote } from "./note-run.ts";

interface Props {
  run: NoteRunView;
  /** Opens a note of the course in this page's place. */
  onStep: (note: RunNote) => void;
  /** The search and its filters, which stand between the two places. */
  search: ReactNode;
}

export function NoteRunBar({ run, onStep, search }: Props): ReactElement {
  const { course, place } = run;
  const stepped = useRef(false);
  // A step that reaches a course's end takes away the link the keyboard was on; the keyboard then goes to the new note's title, so
  // a second Enter cannot step back the other way.
  useEffect(() => {
    if (!stepped.current) return;
    stepped.current = false;
    if (document.activeElement === null || document.activeElement === document.body) wantHeadingFocus(place.note.id);
  }, [place.note.id]);
  const step = (note: RunNote): void => {
    stepped.current = true;
    onStep(note);
  };
  const where = `${place.note.section} · Note ${place.inSection} of ${place.ofSection}`;
  return (
    <>
      <span className="note-step-place is-previous">{place.previous !== null && <StepLink way="previous" to={place.previous} from={place.note} course={course.name} onStep={step} />}</span>
      {search}
      <span className="note-step-place is-next">{place.next !== null && <StepLink way="next" to={place.next} from={place.note} course={course.name} onStep={step} />}</span>
      {/* A step changes the page under the keyboard's focus, so the new note is said. */}
      <p className="visually-hidden" aria-live="polite">
        {place.note.title}, {where}
      </p>
    </>
  );
}

/** "Next Note:" and the next note's name, the name alone a link, with its full name, its section when it is another, and its state at the pointer. */
function StepLink({ way, to, from, course, onStep }: { way: "previous" | "next"; to: RunNote; from: RunNote; course: string; onStep: (note: RunNote) => void }): ReactElement {
  const Way = way === "previous" ? "Previous" : "Next";
  // The section is named when the link leads into another one, unless it has the note's own name, which the next line gives.
  const head = to.section === from.section ? `${Way} in ${course}` : to.section === to.title ? `${Way} section in ${course}` : `${Way} in ${course} · ${to.section}`;
  const tip = useHoverTip(
    <>
      <span className="tip-line">{head}</span>
      <span className="tip-line">
        <b className="note-step-title">{to.title}</b>
      </span>
      {!to.written && <span className="tip-line">Not written yet</span>}
    </>,
  );
  return (
    <>
      <span className="note-step-label">{Way} Note:</span>
      <a
        className="note-step"
        href={`#${to.id}`}
        rel={way === "previous" ? "prev" : "next"}
        aria-label={`${Way} note: ${to.title}`}
        aria-describedby={tip.id}
        {...tip.owner}
        onClick={(e) => {
          e.preventDefault();
          // The old name's words would hang over the new note; the next deliberate visit shows the new ones.
          tip.hide();
          onStep(to);
        }}
      >
        {!to.written && <span className="swatch shell" aria-hidden="true" />}
        <span className="note-step-name">{to.title}</span>
      </a>
      {tip.words}
    </>
  );
}

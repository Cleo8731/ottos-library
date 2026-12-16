// The words behind the "?" of "Studied before", said the same way in a course's settings and on a note's page.
import type { ReactElement } from "react";

/** What a tick does. `written` leaves out that the note is still written, on the page of a note that is written already. */
function whatItDoes(written: boolean): string {
  return `Learn skips its lesson, Review asks about it later, and Practice starts partway up.${written ? "" : " The note still gets written."}`;
}

/** What unticking takes back, and what it never takes back. `taker` says which unticking does it. */
const takesBack = (taker: string): string => `${taker} takes back that head start, unless you have answered a Review question or done a Practice problem on this concept. A finished lesson always counts.`;

/** The tip in a course's settings, where a ticked concept's note may not be written yet, and may be held by another course too. */
export function studiedTip(): ReactElement {
  return (
    <>
      <span className="tip-line">A tick counts this concept as known. {whatItDoes(false)}</span>
      <span className="tip-line">{takesBack("Unticking, when no other course still has it ticked,")}</span>
    </>
  );
}

/**
 * The tip on a note's page: beside the No and Yes under the title (`mark` "answer"), or beside the tick box at the note's end ("tick").
 * On a note several courses hold (`shared`), it first says which course's mark it is.
 */
export function noteStudiedTip(course: string, shared: boolean, written: boolean, mark: "answer" | "tick"): ReactElement {
  const word = mark === "answer";
  if (shared)
    return (
      <>
        <span className="tip-line">
          {word ? `This is your answer for ${course}. Yes in any course` : `This is your mark for ${course}. A tick in any course`} counts this note as known in
          all its courses.
        </span>
        <span className="tip-line">{whatItDoes(written)}</span>
        <span className="tip-line">{takesBack(word ? "No in every course" : "Unticking in every course")}</span>
      </>
    );
  return (
    <>
      <span className="tip-line">
        {word ? "Yes" : "A tick"} counts this concept as known. {whatItDoes(written)}
      </span>
      <span className="tip-line">{takesBack(word ? "Changing it back to No" : "Unticking")}</span>
    </>
  );
}

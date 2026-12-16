// The course's "Studied before" mark for a note's concept, in two places on the note's page (the user, 2026-12-16), so the user can
// mark it when they open the note and again when they have read it, without the mark taking room in the bar:
// - under the title, "Studied before? [No | Yes]": the two answers side by side in one box, the app's control for one of two
//   choices (the Library's Courses and Graph, Learn's views), the chosen one filled;
// - at the end of the note's text, "Mark this concept as studied?" with the app's ordinary tick box (Astra's design,
//   docs/reviews/note-nav-consult/session-5), in a blue banner, the app's colour for an ask (the user, 2026-12-16): a different
//   form, for the moment after reading, so the two do not read as one thing said twice. A note not written yet has no text to
//   finish, so it has only the first.
// Both show and save the same mark (note-tick.ts), at once; a save that could not be made is said under the place pressed.
import { useId, useRef, type ReactElement } from "react";
import { noteStudiedTip } from "../courses/studied-tip.tsx";
import { FloatTip } from "../HoverNote.tsx";
import { TickBox } from "../TickBox.tsx";
import { WorkError } from "../WorkButton.tsx";
import type { NoteRunView } from "./note-run.ts";
import { retryTick, saveTick, useTick, useTickFailure } from "./note-tick.ts";

/** "Studied before? [No | Yes]", for the course the page follows; on a note several courses hold, its spoken name says which course. */
export function StudiedLine({ run }: { run: NoteRunView }): ReactElement {
  const { course, courses, place } = run;
  const note = place.note;
  const shared = courses.length > 1;
  const studied = useTick(course.code, note.key, note.studied);
  const failure = useTickFailure(course.code, note.key, "head");
  const labelId = useId();
  return (
    <div className="reader-studied">
      <p className="reader-meta">
        <span className="studied-line">
          <span id={labelId}>Studied before?</span>
          <span
            className="lib-sides studied-choice"
            role="group"
            aria-labelledby={shared ? undefined : labelId}
            aria-label={shared ? `Studied before in ${course.name}` : undefined}
          >
            {[false, true].map((answer) => (
              <button
                key={String(answer)}
                type="button"
                aria-pressed={studied === answer}
                onClick={() => {
                  if (studied !== answer) saveTick(course.code, note.key, answer, `${note.title} in ${course.name}`);
                }}
              >
                {answer ? "Yes" : "No"}
              </button>
            ))}
          </span>
        </span>
        <FloatTip label="About: Studied before" tip={noteStudiedTip(course.name, shared, note.written, "answer")} />
      </p>
      {failure !== null && <WorkError onRetry={() => retryTick(failure.failed)}>{failure.words}</WorkError>}
    </div>
  );
}

/** "Mark this concept as studied?" after a written note's text; on a note several courses hold, it names the course it marks. */
export function StudiedEnd({ run }: { run: NoteRunView }): ReactElement {
  const { course, courses, place } = run;
  const note = place.note;
  const shared = courses.length > 1;
  const studied = useTick(course.code, note.key, note.studied);
  const failure = useTickFailure(course.code, note.key, "end");
  const choice = useRef<HTMLLabelElement>(null);
  const words = shared ? `Mark this concept as studied for ${course.name}?` : "Mark this concept as studied?";
  return (
    <div className="reader-study-end">
      <section className="goal-banner reader-study-choice" aria-label="Studied before">
        <label ref={choice}>
          <TickBox checked={studied} label={words} onChange={(checked) => saveTick(course.code, note.key, checked, `${note.title} in ${course.name}`, "end")} />
          <span>{words}</span>
        </label>
        <FloatTip label="About: Studied before" tip={noteStudiedTip(course.name, shared, true, "tick")} />
      </section>
      {failure !== null && (
        <WorkError
          onRetry={() => {
            // Try again goes away with the failure, so the keyboard goes back to the box.
            choice.current?.control?.focus({ preventScroll: true });
            retryTick(failure.failed);
          }}
        >
          {failure.words}
        </WorkError>
      )}
    </div>
  );
}

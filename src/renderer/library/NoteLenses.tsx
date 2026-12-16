// One line under a note for each course that holds it (SN-3): the course, the depth it gives the note, and why the idea
// matters in that course. The note is written in a general form, so this is where the user's own reason for it shows.
import type { NoteLensView } from "../../shared/courses.ts";

/** The id of the section, for the note's outline. */
export const NOTE_COURSES_ANCHOR = "note-section-courses";

export function NoteLenses({ lenses }: { lenses: readonly NoteLensView[] }) {
  if (lenses.length === 0) return null;
  return (
    <section id={NOTE_COURSES_ANCHOR} className="reader-section note-lenses label-block" aria-label="Where this note is used">
      <h2 className="label">In your courses</h2>
      <ul>
        {lenses.map((l) => (
          <li key={l.subject}>
            <b>{l.subjectName}</b>
            <span className="muted"> · {l.depth}</span>
            {l.whyHere !== null && <span> — {l.whyHere}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

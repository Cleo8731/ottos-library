// A finished lesson or re-teach unit, read again as it was shown (M22.10): the same page as the lesson (LessonFrame), with every
// block in view and the answers the user gave. Nothing is saved from it and no model is called. When the lesson's note has
// changed since, or a passage it cites reads differently now, a line at the top says so, with a way to the note and the
// differences behind "What changed".
import { useState, type ReactElement } from "react";
import type { KeptLessonView } from "../../shared/learn.ts";
import { lessonFigures } from "../../shared/figures.ts";
import type { Answers, SavedAnswer } from "../../shared/lesson.ts";
import { FoldSummary } from "../Fold.tsx";
import { FiguresOf } from "../figures/FiguresOf.tsx";
import { pointAt } from "../banner-target.ts";
import { showLibraryPage } from "../library/library-state.ts";
import { openView } from "../nav.ts";
import { TaskBar } from "../TaskHead.tsx";
import { LessonMarkdown } from "./LessonMarkdown.tsx";
import { LessonFrame } from "./LessonPage.tsx";

/** Opens a note in the Library. */
function openNote(id: string, claim?: string): void {
  pointAt(`note/${id}`, "note", claim);
  showLibraryPage({ kind: "note", id });
  openView("library", "target");
}

/** "Monday, December 8, 2026". */
function longDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

/** The line at the top: what reads differently now, and where. */
function ChangedLine({ view }: { view: KeptLessonView }): ReactElement | null {
  const { lesson, noteChanged, changes } = view;
  if (!noteChanged && changes.length === 0) return null;
  const count = changes.length;
  const words =
    count === 0
      ? `Your note on ${lesson.conceptTitle} has changed since this lesson.`
      : `${count === 1 ? "A passage this lesson cites reads" : `${count} passages this lesson cites read`} differently now.`;
  return (
    <div className="lesson-kept-changed" role="note">
      <p>
        {words}{" "}
        <button type="button" className="learn-link" onClick={() => {
          const first = changes[0];
          if (first) openNote(first.noteId, first.claim);
          else openNote(lesson.conceptId);
        }}>
          Open the note
        </button>
      </p>
      {count > 0 && (
        <details className="lesson-kept-changes">
          <FoldSummary>What changed</FoldSummary>
          <ul>
            {changes.map((c, i) => (
              <li key={i}>
                <p className="lesson-kept-from">
                  <button type="button" className="learn-link" onClick={() => openNote(c.noteId, c.claim)}>
                    {c.noteTitle}
                  </button>
                </p>
                <p>
                  <span className="lesson-kept-when">Then:</span> <LessonMarkdown inline text={c.then} />
                </p>
                <p>
                  <span className="lesson-kept-when">Now:</span> {c.now === null ? "No longer in the note." : <LessonMarkdown inline text={c.now} />}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function KeptLessonPage({ view, name }: { view: KeptLessonView; name: string }): ReactElement {
  // A re-teach unit may have been finished with a practice question unanswered: the page lets the user answer it to read on,
  // and keeps nothing.
  const [answers, setAnswers] = useState<Answers>(view.answers);
  const reteach = view.lessonId === null;
  const page = (
    <LessonFrame
      name={name}
      lesson={view.lesson}
      byline={view.byline}
      depth={view.depth}
      answers={answers}
      onAnswer={(questionId: string, given: SavedAnswer) => setAnswers((now) => ({ ...now, [questionId]: given }))}
      where={
        <>
          {reteach && <TaskBar mode="learn" activity="Re-teach" />}
          <ChangedLine view={view} />
        </>
      }
      endName="Finished"
      end={
        <div className="lesson-finish">
          <p>{view.finishedAt === "" ? `You finished this ${reteach ? "re-teach" : "lesson"}.` : `You finished this on ${longDate(view.finishedAt)}.`}</p>
        </div>
      }
    />
  );
  return view.lessonId === null ? page : <FiguresOf owner={lessonFigures(view.lessonId)}>{page}</FiguresOf>;
}

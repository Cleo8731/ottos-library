// Learn's Next lessons (the user, 2026-12-15): the unfinished lessons first, each a card with its course and chapter and the page's
// one main button, Resume; then a table with each course's next lesson. A course whose next lessons wait for its unfinished one
// shows only through that lesson, in the tray above. A course's name and its chapter's name open Course outline there.
// Optional lessons (a concept started already, or one its class has not reached) are not offered here: Course outline has them.
import type { ReactElement } from "react";
import type { LearnEntry, LearnList, LearnOutline } from "../../shared/learn.ts";
import { PageMessage } from "../PageMessage.tsx";
import { chapterName, placeOfLesson, type OutlineAt } from "./CourseOutline.tsx";
import { DeeperTag, EntryAction, isOptional, type LessonHandlers } from "./LessonActions.tsx";

interface Props {
  list: LearnList;
  outline: LearnOutline;
  handlers: LessonHandlers;
  onOutline: (at: OutlineAt) => void;
}

/** Each course's next lesson: its first lesson in teaching order that waits for nothing and is not optional, courses in their order. */
export function nextLessons(list: LearnList, outline: LearnOutline): LearnEntry[] {
  const firsts = new Map<string, LearnEntry>();
  for (const entry of list.entries) {
    if (firsts.has(entry.subject) || entry.status === "in_progress" || entry.waitsFor !== null || isOptional(entry)) continue;
    firsts.set(entry.subject, entry);
  }
  const order = new Map(outline.courses.map((c, i) => [c.name, i] as const));
  return [...firsts.values()].sort((a, b) => (order.get(a.subject) ?? Infinity) - (order.get(b.subject) ?? Infinity));
}

export function NextLessons({ list, outline, handlers, onOutline }: Props): ReactElement {
  const unfinished = list.entries.filter((e) => e.status === "in_progress");
  const next = nextLessons(list, outline);
  if (unfinished.length === 0 && next.length === 0) {
    return (
      <PageMessage title="No new lesson is ready yet.">
        <p>
          A note is ready to learn once the Librarian has checked its claims.
          {list.startedCount > 0 ? ` You have started ${list.startedCount} ${list.startedCount === 1 ? "concept" : "concepts"} so far.` : ""}
        </p>
      </PageMessage>
    );
  }
  // The course's name and the chapter's, each a link to Course outline; a concept no course holds has its course's name alone.
  const where = (entry: LearnEntry): { course: ReactElement; chapter: ReactElement | null } => {
    const place = placeOfLesson(outline, entry.id, entry.subject);
    if (place === null) return { course: <span>{entry.subject}</span>, chapter: null };
    const { course, chapter } = place;
    return {
      course: (
        <button type="button" className="learn-link" onClick={() => onOutline({ course: course.code, chapter: null })}>
          {course.name}
        </button>
      ),
      chapter: (
        <button type="button" className="learn-link" onClick={() => onOutline({ course: course.code, chapter: chapter.key })}>
          {chapterName(chapter)}
        </button>
      ),
    };
  };
  return (
    <>
      {unfinished.length > 0 && (
        <section className="tray-section">
          <h2 className="tray-head">Unfinished lessons</h2>
          <ul className="tray">
            {unfinished.map((entry) => {
              const { course, chapter } = where(entry);
              return (
                <li key={entry.id} className="tray-card learn-unfinished">
                  <div className="learn-unfinished-main">
                    <p className="learn-row-name">
                      <span className="learn-row-title">{entry.title}</span>
                      <DeeperTag entry={entry} />
                    </p>
                    <p className="learn-caption learn-caption-links">
                      {course}
                      {chapter !== null && (
                        <>
                          <span className="learn-slash" aria-hidden="true">
                            /
                          </span>
                          {chapter}
                        </>
                      )}
                    </p>
                  </div>
                  <EntryAction entry={entry} handlers={handlers} main />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {next.length > 0 && (
        <section className="tray-section">
          <h2 className="tray-head">Next lessons</h2>
          <div className="tray">
            <div className="tray-card learn-card">
              <table className="learn-table learn-next-table">
                <thead>
                  <tr>
                    <th scope="col">Course</th>
                    <th scope="col">Chapter</th>
                    <th scope="col">Lesson</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {next.map((entry) => {
                    const { course, chapter } = where(entry);
                    return (
                      <tr key={entry.id}>
                        <td>{course}</td>
                        <td>{chapter}</td>
                        <td className="learn-lesson-cell">
                          {entry.title}
                          <DeeperTag entry={entry} />
                        </td>
                        <td className="learn-act-col">
                          <EntryAction entry={entry} handlers={handlers} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </>
  );
}

// Learn's Next lessons (the user, 2026-12-15): the unfinished lessons first, each a card with its course and chapter and the page's
// one main button, Resume; then a table with each course's next lesson. A course whose next lessons wait for its unfinished one
// shows only through that lesson, in the tray above. A course's name and its chapter's name open Course outline there.
// Optional lessons (a concept started already, or one its class has not reached) are not offered here: Course outline has them.
import type { ReactElement } from "react";
import type { LearnEntry, LearnList, LearnOutline } from "../../shared/learn.ts";
import { PageMessage } from "../PageMessage.tsx";
import { chapterName, placeOfLesson, type OutlineAt } from "./CourseOutline.tsx";
import { nextOfEachCourse } from "../../shared/learn-next.ts";
import { DeeperTag, EntryAction, LessonTags, type LessonHandlers } from "./LessonActions.tsx";

interface Props {
  list: LearnList;
  outline: LearnOutline;
  handlers: LessonHandlers;
  onOutline: (at: OutlineAt) => void;
}

/** Each course's next lesson (`nextOfEachCourse`), courses in their order. */
export function nextLessons(list: LearnList, outline: LearnOutline): LearnEntry[] {
  const order = new Map(outline.courses.map((c, i) => [c.name, i] as const));
  return nextOfEachCourse(list.entries).sort((a, b) => (order.get(a.subject) ?? Infinity) - (order.get(b.subject) ?? Infinity));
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
  const where = (entry: LearnEntry) => lessonPlace(outline, entry, onOutline);
  return (
    <>
      {unfinished.length > 0 && (
        <section className="tray-section">
          <h2 className="tray-head">Unfinished lessons</h2>
          <ul className="tray">
            {unfinished.map((entry) => (
              <LessonCard key={entry.id} entry={entry} outline={outline} handlers={handlers} onOutline={onOutline} as="li" />
            ))}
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
                      <tr key={entry.courseCode ?? entry.subject}>
                        <td>{course}</td>
                        <td>{chapter}</td>
                        <td className="learn-lesson-cell">
                          <LessonName entry={entry} />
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

/** An outside prerequisite keeps the destination lesson and its course in view. */
function LessonName({ entry }: { entry: LearnEntry }): ReactElement {
  if (entry.neededFor === undefined) return <>{entry.title}</>;
  const reason = `Needed for ${entry.neededFor.title}`;
  return (
    <span className="learn-needed" title={`${entry.title} · ${reason}`}>
      <span>{entry.title}</span>
      <span className="learn-caption">{reason}</span>
    </span>
  );
}

/** A lesson's course and chapter, each a link to Course outline there; a concept no course holds has its course's name alone. */
function lessonPlace(outline: LearnOutline, entry: LearnEntry, onOutline: (at: OutlineAt) => void): { course: ReactElement; chapter: ReactElement | null } {
  const place = placeOfLesson(outline, entry.neededFor?.id ?? entry.id, entry.subject);
  if (entry.courseCode !== undefined && place?.course.code !== entry.courseCode) {
    const code = entry.courseCode;
    return { course: <button type="button" className="learn-link" onClick={() => onOutline({ course: code, chapter: null })}>{entry.subject}</button>, chapter: null };
  }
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
}

/**
 * One lesson as a card: its name, its course and chapter under it, and its button, the page's main one. Next lessons' unfinished
 * lessons, and the next lesson on the page after a finished one.
 */
export function LessonCard({ entry, outline, handlers, onOutline, as = "div" }: { entry: LearnEntry; outline: LearnOutline; handlers: LessonHandlers; onOutline: (at: OutlineAt) => void; as?: "li" | "div" }): ReactElement {
  const { course, chapter } = lessonPlace(outline, entry, onOutline);
  const Tag = as;
  return (
    <Tag className="tray-card learn-item">
      <div className="learn-item-main">
        <p className="learn-row-name">
          <span className="learn-row-title"><LessonName entry={entry} /></span>
          <DeeperTag entry={entry} />
          {entry.startedBy === "studied" && <LessonTags startedBy={entry.startedBy} waitsForClass={null} buildsOn={[]} />}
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
    </Tag>
  );
}

// Learn's Course outline (the user, 2026-12-15; drawn in docs/reviews/lesson-archive-consult/): the courses on the left as
// headings, with the open course's chapters set in under it; on the right a course's chapters as a table (Chapter, Progress,
// Written, Next lesson, and Write all), or a chapter's sections, one card each, with their lessons in the course's order and Write
// all in the section's band, over the lessons' own Write buttons (the user, 2026-12-28). A course with no chapters lists its
// sections in their place, and a chapter the course comes back to further on is listed again, "(continued)", as in the Library.
// Each side scrolls by itself, so the chosen chapter stays in view beside its lessons and names them; the right side has no title.
import { Clock, LoaderCircle } from "lucide-react";
import { Fragment, type ReactElement } from "react";
import type { LearnOutline, OutlineChapter, OutlineCourse, OutlineLesson } from "../../shared/learn.ts";
import { KeptScroll } from "../KeptScroll.tsx";
import { Act, DeeperTag, EntryAction, FinishedTick, LessonsPaused, LessonTags, NoWriteYet, shortDate, WriteAll, type LessonHandlers } from "./LessonActions.tsx";

/** What Course outline shows: a course (its chapters' table), or one chapter of it (by the chapter's key). */
export interface OutlineAt {
  course: string;
  chapter: string | null;
}

/** A chapter's name in the list and the table: one the course comes back to says so. */
export function chapterName(chapter: OutlineChapter): string {
  return chapter.again ? `${chapter.title} (continued)` : chapter.title;
}

/**
 * Where Course outline opens when the user has not chosen a place: the course and chapter of the first unfinished lesson, else
 * of the first course's next lesson, else that course's first chapter.
 */
export function startingPlace(outline: LearnOutline): OutlineAt | null {
  const first = outline.courses[0];
  if (first === undefined) return null;
  for (const course of outline.courses) {
    for (const chapter of course.chapters) {
      if (chapter.sections.some((s) => s.lessons.some((l) => l.entry?.status === "in_progress"))) return { course: course.code, chapter: chapter.key };
    }
  }
  const next = first.chapters.find((c) => c.next !== null) ?? first.chapters[0];
  return { course: first.code, chapter: next?.key ?? null };
}

/**
 * The course and chapter that hold a concept, by its note id. A concept several courses hold is found in the course named
 * `course` (its name) when that course holds it: a lesson that goes deeper stands in the course that asks for it.
 */
export function placeOfLesson(outline: LearnOutline, noteId: string, course?: string): { course: OutlineCourse; chapter: OutlineChapter } | null {
  const named = outline.courses.filter((c) => c.name === course);
  for (const course of [...named, ...outline.courses]) {
    for (const chapter of course.chapters) {
      if (chapter.sections.some((s) => s.lessons.some((l) => l.id === noteId))) return { course, chapter };
    }
  }
  return null;
}

interface Props {
  outline: LearnOutline;
  at: OutlineAt;
  onAt: (at: OutlineAt) => void;
  handlers: LessonHandlers;
  onRevisit: (lessonId: number, title: string) => void;
}

export function CourseOutline({ outline, at, onAt, handlers, onRevisit }: Props): ReactElement {
  const course = outline.courses.find((c) => c.code === at.course) ?? (outline.courses[0] as OutlineCourse);
  const chapter = at.chapter === null ? null : (course.chapters.find((c) => c.key === at.chapter) ?? null);
  return (
    <div className="learn-split">
      {/* Each list keeps where it was scrolled to (KeptScroll): the left one while the user chooses chapters, the right one for each course and chapter. */}
      <KeptScroll as="nav" place="learn/outline/courses" keep className="tray learn-scroll learn-left" aria-label="Courses and chapters">
        <ul className="tray-card learn-tree">
          {outline.courses.map((c) => {
            const open = c.code === course.code;
            const chosen = open && chapter === null;
            return (
              <Fragment key={c.code}>
                <li>
                  <button type="button" className={`learn-tree-course${chosen ? " chosen" : ""}`} aria-current={chosen ? "true" : undefined} onClick={() => onAt({ course: c.code, chapter: null })}>
                    <TreeLabel name={c.name} count={c.count} />
                  </button>
                </li>
                {open &&
                  c.chapters.map((ch) => {
                    const on = chapter?.key === ch.key;
                    return (
                      <li key={ch.key}>
                        <button type="button" className={`learn-tree-chapter${on ? " chosen" : ""}`} aria-current={on ? "true" : undefined} onClick={() => onAt({ course: c.code, chapter: ch.key })}>
                          <TreeLabel name={chapterName(ch)} count={ch.total} />
                        </button>
                      </li>
                    );
                  })}
                {open && c.chapters.length > 0 && <li className="learn-tree-gap" aria-hidden="true" />}
              </Fragment>
            );
          })}
        </ul>
      </KeptScroll>
      <section className="learn-right" aria-labelledby="learn-right-name">
        {/* The list on the left names what this side shows; a screen reader still needs a name for it. */}
        <h2 id="learn-right-name" className="visually-hidden">
          {chapter === null ? course.name : `${chapterName(chapter)}, ${course.name}`}
        </h2>
        {outline.paused !== null && <LessonsPaused text={outline.paused} />}
        {chapter === null ? (
          <CourseTable course={course} paused={outline.paused !== null} onChapter={(key) => onAt({ course: course.code, chapter: key })} />
        ) : (
          <KeptScroll place={`learn/outline/${course.code}/${chapter.key}`} keep className="tray learn-scroll learn-cards">
            {chapter.sections.map((section, i) => (
              <section key={`${i}-${section.title}`} className="tray-card learn-card" aria-labelledby={`learn-section-${i}`}>
                <div className="learn-band learn-band-row">
                  <h3 id={`learn-section-${i}`}>{section.title}</h3>
                  <WriteAll lessons={section.lessons} name={section.title} place={`${course.code}/${chapter.key}/${i}`} least={2} />
                </div>
                <ul className="learn-rows">
                  {section.lessons.map((lesson) => (
                    <LessonRow key={lesson.id} lesson={lesson} handlers={handlers} onRevisit={onRevisit} />
                  ))}
                </ul>
              </section>
            ))}
          </KeptScroll>
        )}
      </section>
    </div>
  );
}

/**
 * A name in the list on the left, with its count in brackets after it. A long name wraps rather than being cut (the user,
 * 2026-12-15); the space before the count does not break, so the count never stands alone on a line.
 */
function TreeLabel({ name, count }: { name: string; count: number }): ReactElement {
  return (
    <span className="learn-tree-label">
      <span className="learn-tree-name">{name}</span>
      {" "}
      <span className="count">({count})</span>
    </span>
  );
}

/**
 * A course's chapters: how far the user is in each, how many of its lessons are written, its next lesson, and the button that has the
 * rest written. A row opens its chapter.
 */
function CourseTable({ course, paused, onChapter }: { course: OutlineCourse; paused: boolean; onChapter: (key: string) => void }): ReactElement {
  return (
    <KeptScroll place={`learn/outline/${course.code}`} keep className="tray learn-scroll learn-cards">
      <div className="tray-card learn-card">
        <table className="learn-table learn-chapter-table">
          <thead>
            <tr>
              <th scope="col">{course.chapters.some((c) => c.kind === "chapter") ? "Chapter" : "Section"}</th>
              <th scope="col">Progress</th>
              <th scope="col">Written</th>
              <th scope="col">Next lesson</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {course.chapters.map((ch) => (
              <tr key={ch.key} className="learn-table-link-row" onClick={() => onChapter(ch.key)}>
                <td className="learn-name-cell">
                  <button type="button" className="learn-link" onClick={(e) => (e.stopPropagation(), onChapter(ch.key))}>
                    {chapterName(ch)}
                  </button>
                </td>
                <td className="learn-num-cell">
                  {ch.started} of {ch.total}
                </td>
                <td className="learn-num-cell">
                  <span className="learn-written">
                    {ch.written} of {ch.total}
                    <WritingMark chapter={ch} paused={paused} />
                  </span>
                </td>
                <td>{ch.next ?? "None left"}</td>
                <td className="learn-act-col">
                  <WriteAll lessons={ch.sections.flatMap((s) => s.lessons)} name={chapterName(ch)} place={`${course.code}/${ch.key}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </KeptScroll>
  );
}

/** Beside a chapter's count while its lessons are being written: the turning mark, or the still clock while they only wait. */
function WritingMark({ chapter, paused }: { chapter: OutlineChapter; paused: boolean }): ReactElement | null {
  const lessons = chapter.sections.flatMap((s) => s.lessons);
  const writing = lessons.some((l) => l.entry?.status === "writing");
  if (!writing && !lessons.some((l) => l.asked)) return null;
  const waits = paused && !writing;
  return (
    <>
      {waits ? <Clock size={14} strokeWidth={1.75} aria-hidden="true" /> : <LoaderCircle size={14} strokeWidth={1.75} className="spin" aria-hidden="true" />}
      <span className="visually-hidden">{waits ? "Lessons wait to be written" : "Lessons are being written"}</span>
    </>
  );
}

/** A long name wraps with its last word and the tick kept together, so the tick never stands alone on a line. */
function NameWithTick({ title }: { title: string }): ReactElement {
  const cut = title.lastIndexOf(" ");
  return (
    <>
      {cut > 0 ? title.slice(0, cut + 1) : ""}
      <span className="learn-keep">
        {cut > 0 ? title.slice(cut + 1) : title}
        <FinishedTick />
      </span>
    </>
  );
}

/**
 * One lesson. A finished one has its tick, its day and Revisit; one Learn lists has the button for where it stands; one whose note is
 * not ready yet has a grey name and a grey Write, which says why under the pointer (the user, 2026-12-27).
 */
function LessonRow({ lesson, handlers, onRevisit }: { lesson: OutlineLesson; handlers: LessonHandlers; onRevisit: (lessonId: number, title: string) => void }): ReactElement {
  const { entry, finished } = lesson;
  return (
    <li className={`learn-row${lesson.noteState !== null ? " unavailable" : ""}`}>
      <span className="learn-row-name">
        <span className="learn-row-title">{finished !== null ? <NameWithTick title={lesson.title} /> : lesson.title}</span>
        {finished === null && entry !== null && <DeeperTag entry={entry} />}
        {finished === null && <LessonTags startedBy={entry?.startedBy ?? (lesson.startedBy === "split" ? null : lesson.startedBy)} waitsForClass={entry?.waitsForClass ?? null} buildsOn={entry?.buildsOn ?? []} />}
      </span>
      {finished !== null && (
        <>
          <span className="learn-date">{shortDate(finished.day)}</span>
          <Act kind="revisit" onClick={() => onRevisit(finished.lessonId, lesson.title)} />
        </>
      )}
      {finished === null && entry !== null && <EntryAction entry={entry} handlers={handlers} />}
      {lesson.noteState !== null && <NoWriteYet noteState={lesson.noteState} asked={lesson.asked} />}
    </li>
  );
}

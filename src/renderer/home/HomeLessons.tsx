// Lessons on Home (RD-44): in the Lessons box, each course's next lesson in Learn's order, with Start. No lessons-a-day count
// and no pacing (C-4).
import { readForWork, WorkView } from "../lasting.ts";
import { HomeBox } from "./HomeBox.tsx";
import { WriteNote } from "../learn/LessonActions.tsx";
import { useEffect, useState, type ReactElement } from "react";
import type { HomeLesson } from "../../shared/review-session.ts";
import "./home.css";

const ACTION: Record<HomeLesson["status"], string> = { none: "Start", writing: "Start", written: "Start", in_progress: "Continue" };

type StartLesson = (noteId: string, title: string, courseCode?: string) => void;

export function HomeLessonsView({ lessons, onStart }: { lessons: readonly HomeLesson[]; onStart: StartLesson }): ReactElement {
  if (lessons.length === 0) {
    return (
      <HomeBox mode="learn">
        <p className="home-empty muted">No lesson is waiting yet.</p>
      </HomeBox>
    );
  }
  return (
    <HomeBox mode="learn">
      <ul className="lesson-rows">
        {lessons.map((l) => (
          <li key={l.courseCode ?? l.subject} className="lesson-row home-tile">
            <span className="lesson-row-text">
              <span className="lesson-row-title">{l.title}</span>
              <span className="lesson-row-subject muted">{l.subject}{l.neededFor === undefined ? "" : ` · Needed for ${l.neededFor}`}</span>
            </span>
            {l.noteToWrite !== undefined ? <WriteNote id={l.noteId} note={l.noteToWrite} plain /> : (
              <button type="button" className="quiet" onClick={() => onStart(l.noteId, l.title, l.courseCode)}>
                {ACTION[l.status]}
              </button>
            )}
          </li>
        ))}
      </ul>
    </HomeBox>
  );
}

/** Home's lessons: the next one of each course. They are read again as lessons finish. */
export function HomeLessons({ onStart }: { onStart: StartLesson }): ReactElement {
  const [lessons, setLessons] = useState<HomeLesson[] | null>(null);
  useEffect(() => {
    const load = (): void => void readForWork(window.otto.getHomeLessons()).then(setLessons);
    load();
    const stopLearn = window.otto.onLearnEvent(load);
    const stopCourses = window.otto.onCoursesChanged(load);
    return () => {
      stopLearn();
      stopCourses();
    };
  }, []);
  // Until the lessons are read the box shows only its heading.
  return lessons === null ? <HomeBox mode="learn" /> : (
    <WorkView value={lessons}>
      <HomeLessonsView lessons={lessons} onStart={onStart} />
    </WorkView>
  );
}

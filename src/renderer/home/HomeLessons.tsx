// Lessons on Home (RD-44): in the Lessons box, each course's next lesson in Learn's order, with Start. No lessons-a-day count
// and no pacing (C-4).
import { HomeBox } from "./HomeBox.tsx";
import { useEffect, useState, type ReactElement } from "react";
import type { HomeLesson } from "../../shared/review-session.ts";
import "./home.css";

const ACTION: Record<HomeLesson["status"], string> = { none: "Start", writing: "Start", written: "Start", in_progress: "Continue" };

export function HomeLessonsView({ lessons, onStart }: { lessons: readonly HomeLesson[]; onStart: (noteId: string, title: string) => void }): ReactElement {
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
          <li key={l.noteId} className="lesson-row home-tile">
            <span className="lesson-row-text">
              <span className="lesson-row-title">{l.title}</span>
              <span className="lesson-row-subject muted">{l.subject}</span>
            </span>
            <button type="button" className="quiet" onClick={() => onStart(l.noteId, l.title)}>
              {ACTION[l.status]}
            </button>
          </li>
        ))}
      </ul>
    </HomeBox>
  );
}

/** Home's lessons: the next one of each course. They are read again as lessons finish. */
export function HomeLessons({ onStart }: { onStart: (noteId: string, title: string) => void }): ReactElement {
  const [lessons, setLessons] = useState<HomeLesson[] | null>(null);
  useEffect(() => {
    const load = (): void => void window.otto.getHomeLessons().then(setLessons);
    load();
    const stopLearn = window.otto.onLearnEvent(load);
    const stopCourses = window.otto.onCoursesChanged(load);
    return () => {
      stopLearn();
      stopCourses();
    };
  }, []);
  // Until the lessons are read the box shows only its heading.
  return lessons === null ? <HomeBox mode="learn" /> : <HomeLessonsView lessons={lessons} onStart={onStart} />;
}

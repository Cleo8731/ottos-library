// The Practice settings window's body: one course's Practice settings, with a drop-down that picks the course, as the Courses tab
// of the Library settings window has. The side bar's three dots beside Practice open it. A course is listed once its plan has had
// its yes; a course whose Practice is off shows the form that sets Practice up. The course picked is kept by the app, so the
// window opens where it was left. It reads the courses and Practice itself and again whenever they change. A change waits for Apply at
// the window's foot (applying.tsx), and still waits after the drop-down picks another course.
import { useEffect, useState } from "react";
import type { CoursesView } from "../../shared/courses.ts";
import type { PracticeView } from "../../shared/practice.ts";
import { readForWork, WorkView, useLasting } from "../lasting.ts";
import { PracticeCard } from "./PracticeCard.tsx";
import { loadPractice } from "./usePractice.ts";
import "./practice.css";

interface Loaded {
  courses: CoursesView;
  practice: PracticeView | null;
}

export function PracticeSettings() {
  // The course picked; null (or a course with no Practice settings) shows the first one that has them.
  const [picked, setPicked] = useLasting<string | null>("practice/settings-course", null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let current = true;
    const load = (): void => void Promise.all([window.otto.getCourses(), readForWork(loadPractice())]).then(([courses, practice]) => current && setLoaded({ courses, practice }));
    load();
    const stops = [window.otto.onCoursesChanged(load), window.otto.onInboxChanged(load), window.otto.onPracticeChanged(load)];
    return () => {
      current = false;
      stops.forEach((stop) => stop());
    };
  }, []);

  if (loaded === null) return <p role="status">Loading Practice settings…</p>;
  // The courses in the Library's order, each with its Practice; a course from before its plan's yes has none to set.
  const withPractice = loaded.courses.subjects.flatMap((course) => {
    const practice = loaded.practice?.subjects.find((p) => p.subject === course.code);
    return practice === undefined || practice.stage === "idle" ? [] : [{ course, practice }];
  });
  const shown = withPractice.find((c) => c.course.code === picked) ?? withPractice[0];
  if (shown === undefined) return <p className="muted">Practice settings appear once you confirm a course plan.</p>;
  return (
    <div className="practice-settings">
      {withPractice.length > 1 ? (
        <label className="course-pick">
          <span>Course</span>
          <select value={shown.course.code} title={shown.course.name} onChange={(e) => {
            setPicked(e.target.value);
            e.currentTarget.closest(".settings-window-body")?.scrollTo(0, 0);
          }}>
            {withPractice.map(({ course }) => (
              <option key={course.code} value={course.code}>
                {course.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="course-pick-one">{shown.course.name}</p>
      )}
      {/* The key gives each course its own boxes, so words typed for one course never show under another. */}
      <WorkView value={loaded.practice}>
        <PracticeCard key={shown.course.code} practice={shown.practice} courseName={shown.course.name} inWindow />
      </WorkView>
    </div>
  );
}

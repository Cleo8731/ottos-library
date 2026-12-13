// The Courses tab of the Library settings window: one course's settings, with a drop-down that picks the course. A course has
// settings once its plan has had its yes: who teaches it (a course made from the user's pages), the sections studied before, the
// writing of its notes (Write more now, a note that could not be written), the user's own instructions for its figures and the
// tools that check code answers. How the course
// is practised is set in the Practice settings window (PracticeSettings.tsx). It reads the courses itself and again whenever
// they change, so a change made here shows at once.
import { useEffect, useState } from "react";
import type { CoursesView } from "../../shared/courses.ts";
import type { ToolsView } from "../../shared/finder.ts";
import { WRITING_STAGES } from "./course-needs.ts";
import { CourseKind } from "./CourseKind.tsx";
import { FigureWords } from "./FigureWords.tsx";
import { Progress } from "./Progress.tsx";
import { StudiedSections } from "./StudiedSections.tsx";
import { ToolsCard } from "./ToolsCard.tsx";
import "./courses.css";

interface Props {
  /** The course picked; null (or a course with no settings) shows the first one that has settings. */
  course: string | null;
  onPick: (code: string) => void;
}

interface Loaded {
  courses: CoursesView;
  tools: ToolsView | null;
}

export function CourseSettings({ course: picked, onPick }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let current = true;
    const load = (): void => void Promise.all([window.otto.getCourses(), window.otto.getTools()]).then(([courses, tools]) => current && setLoaded({ courses, tools }));
    load();
    const stops = [window.otto.onCoursesChanged(load), window.otto.onInboxChanged(load)];
    return () => {
      current = false;
      stops.forEach((stop) => stop());
    };
  }, []);

  const withSettings = (loaded?.courses.subjects ?? []).filter((c) => WRITING_STAGES.has(c.stage));
  const course = withSettings.find((c) => c.code === picked) ?? withSettings[0];
  if (loaded === null) return null;
  if (course === undefined) return <p className="muted">No course has settings yet. A course's settings are here once you have confirmed its plan.</p>;
  const tools = loaded.tools?.subjects.find((t) => t.subject === course.code) ?? null;
  return (
    <div className="course-settings">
      {withSettings.length > 1 && (
        <label className="course-pick">
          <span>Course</span>
          <select value={course.code} onChange={(e) => onPick(e.target.value)}>
            {withSettings.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {withSettings.length === 1 && <p className="course-pick-one">{course.name}</p>}
      <CourseKind course={course} />
      <StudiedSections course={course} />
      <section className="settings-window-section" aria-labelledby="writing-title">
        <h3 id="writing-title">Writing notes</h3>
        <Progress course={course} pause={loaded.courses.pause} atOnce={loaded.courses.atOnce} />
      </section>
      <FigureWords course={course.code} />
      {tools !== null && (
        <section className="settings-window-section" aria-label="Checking code answers">
          <ToolsCard tools={tools} docker={loaded.tools?.docker ?? null} />
        </section>
      )}
    </div>
  );
}

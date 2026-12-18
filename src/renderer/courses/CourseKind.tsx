// "Who teaches this course" in the settings of a course made from the user's pages, after its yes (M27): the app, with lessons (taught
// from the user's material), or the user's class (learned in class). The user picks it when adding the subject and can change it here. In
// class, every note is written at once and each concept goes to Review and Practice as soon as its note is written; with the app, each
// concept waits for its lesson in Learn. A change waits for Apply in the settings window (applying.tsx).
import type { SubjectCourse } from "../../shared/courses.ts";
import { useDraft } from "../applying.tsx";
import "../subjects/subjects.css";

const CHOICES = [
  {
    inClass: true,
    title: "Your class",
    text: "Your class teaches it, so there are no lessons unless you ask for one in Learn. Every note is written now, and each concept goes to Review and Practice as soon as its note is written.",
  },
  {
    inClass: false,
    title: "The app, with lessons",
    text: "The app teaches it from your pages: each concept waits for its lesson in Learn, and its reviews and practice start once the lesson is done.",
  },
] as const;

export function CourseKind({ course, reload }: { course: SubjectCourse; reload?: () => Promise<void> }) {
  const [inClass, setInClass, problem] = useDraft(`course/${course.code}/kind`, course.inClass, {
    name: `Who teaches ${course.name}`,
    save: async (on) => {
      await window.otto.setInClass(course.code, on);
      await reload?.();
    },
  });
  if (course.mode !== "course") return null;
  return (
    <section className="settings-window-section" aria-labelledby="course-kind-title">
      <h3 id="course-kind-title">Who teaches this course</h3>
      <div className="mode-choice kind-choice" role="radiogroup" aria-labelledby="course-kind-title">
        {CHOICES.map((c) => (
          <label key={c.title} className={`mode-option${inClass === c.inClass ? " chosen" : ""}`}>
            <input type="radio" name={`kind-${course.code}`} checked={inClass === c.inClass} onChange={() => setInClass(c.inClass)} />
            <span>
              <b>{c.title}</b>
              <span className="muted">{c.text}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="muted studied-help">Moving a course to the app takes back the concepts you have not answered or practised yet: they wait for their lessons again. What you have worked on stays.</p>
      {problem !== null && <p className="settings-problem">{problem}</p>}
    </section>
  );
}

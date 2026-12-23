// What the user prepares for in the courses being made, on "Create new course" and on the welcome page: an exam, interviews, or another day to
// know something by. Each is written for one course and saved with it, and becomes a practice schedule once that course's plan is confirmed.
// A page that names `keep` has all of it kept by the app until the courses are sent (lasting.ts).
import type { NewSubject } from "../../shared/first-run.ts";
import { goalFromWords, type GoalFields, type GoalKind } from "../../shared/goals.ts";
import { useLastingIfNamed } from "../lasting.ts";

/** One of them as the form holds it. `course` is the course it was written for. */
export interface FormPrepare extends GoalFields {
  kind: GoalKind;
  key: number;
  course: string;
}

export interface CoursePrepares {
  written: readonly FormPrepare[];
  /** The words in each course's box that Add schedule has not taken yet. */
  words: Readonly<Record<string, string>>;
  today: string;
  type: (course: string, words: string) => void;
  /** Add schedule: the words in the course's box become one. */
  add: (course: string) => void;
  change: (key: number, change: Partial<GoalFields>) => void;
  remove: (key: number) => void;
  /** A course left the form, or was saved: what was written for it goes with it. */
  courseGone: (course: string) => void;
}

/** What was written for a course, as the main process takes it. */
export const preparesFor = (written: readonly FormPrepare[], course: string): (GoalFields & { kind: GoalKind })[] =>
  written.filter((p) => p.course === course).map(({ name, description, dueDate, level, kind }) => ({ name, description, dueDate, level, kind }));

export function useCoursePrepares({ today, keep }: { today: string; keep?: string }): CoursePrepares {
  const [written, setWritten] = useLastingIfNamed<FormPrepare[]>(keep && `${keep}prepares`, []);
  const [words, setWords] = useLastingIfNamed<Record<string, string>>(keep && `${keep}prepare-words`, {});
  return {
    written,
    words,
    today,
    type: (course, text) => setWords((now) => ({ ...now, [course]: text })),
    add: (course) => {
      const text = (words[course] ?? "").trim();
      if (text === "") return;
      setWritten([...written, { ...goalFromWords(text, today), key: 1 + Math.max(0, ...written.map((p) => p.key)), course }]);
      setWords((now) => ({ ...now, [course]: "" }));
    },
    change: (key, change) => setWritten((now) => now.map((p) => (p.key === key ? { ...p, ...change, kind: change.kind ?? p.kind } : p))),
    remove: (key) => setWritten((now) => now.filter((p) => p.key !== key)),
    courseGone: (course) => {
      setWritten((now) => now.filter((p) => p.course !== course));
      setWords((now) => ({ ...now, [course]: "" }));
    },
  };
}

/** Why the courses cannot be sent yet, in plain words; null when they can. Words left in a box would be lost. */
export function preparesGate(courses: readonly Pick<NewSubject, "code">[], prepares: Pick<CoursePrepares, "written" | "words">): string | null {
  if (prepares.written.some((p) => p.name.trim() === "")) return "A new schedule needs a name.";
  return courses.some((c) => (prepares.words[c.code] ?? "").trim() !== "") ? "The exam or interview you typed has not been added yet." : null;
}

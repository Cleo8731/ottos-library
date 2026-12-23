// The learner, as the writers of lessons, questions and problems read them: what they wrote on Background, and what they want from the
// courses the text is for (`learnerContext` in src/core/learner.ts). What a writer is told is built here once (`learnerLines`), so every
// writer reads it in the same words.
import type { StudyDb } from "../db.ts";
import { learnerContext } from "../learner.ts";

export interface LessonLearner {
  /** What they know already and how they like things explained; empty until they write it. */
  aboutMe: string;
  /** What they want from the courses the text is for, one line for each course; empty when they wrote nothing. */
  goal: string;
  /** What they are working toward beyond any one course. It only chooses the setting of an example or a problem. */
  toward?: string | undefined;
}

/** `courses`: the codes of the courses the lesson, question or problem is for. */
export function lessonLearner(db: StudyDb, courses: readonly string[] = []): LessonLearner {
  const learner = learnerContext(db);
  if (learner === null) return { aboutMe: "", goal: "", toward: "" };
  const wants = learner.subjects.filter((s) => courses.includes(s.code) && (s.purpose ?? "").trim() !== "").map((s) => `${s.name}: ${(s.purpose ?? "").trim()}`);
  return { aboutMe: learner.aboutMe, goal: wants.join("\n"), toward: learner.toward };
}

/** What a writer is told of the learner, as prompt lines. `who` is the word the writer's instructions call them by; `noGoal` is what to do when they wrote nothing they want. */
export function learnerLines(learner: LessonLearner, who: "user" | "learner", noGoal = ""): string[] {
  const about = learner.aboutMe.trim();
  const goal = learner.goal.trim();
  const toward = (learner.toward ?? "").trim();
  return [
    about === "" ? `About me: the ${who} has not written it yet.` : `About me (the ${who}'s words): ${about}`,
    goal === "" ? `What they want from the course: the ${who} has not written it${noGoal}.` : `What they want from the course (the ${who}'s words):\n${goal}`,
    ...(toward === "" ? [] : [`What they are working toward beyond the course (the ${who}'s words). Use it only for the setting of an example or a problem, where it fits; it never changes what is taught or asked: ${toward}`]),
  ];
}

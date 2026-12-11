// About me and the goals, as the Teacher reads them (M2, M3): two texts taken from the
// learner record that the first run saves (`learnerContext` in src/core/learner.ts).
// The Teacher's prompt (prompt.ts) leaves a section out when its text is empty.
import type { StudyDb } from "../db.ts";
import { learnerContext } from "../learner.ts";
import { goalDetailParts, goalWords } from "../../shared/goals.ts";

export interface LessonLearner {
  /** What the user said about themselves and where they start; empty until they write it. */
  aboutMe: string;
  /** Why they are learning: every goal, numbered in their order, each with its date if it has one; empty before the first run. */
  goal: string;
}

export function lessonLearner(db: StudyDb): LessonLearner {
  const learner = learnerContext(db);
  if (learner === null) return { aboutMe: "", goal: "" };
  // Each goal's date, kind and (when it covers only part of a subject) what part, so every writer that reads the goals knows them (PD-40, PD-41).
  const goal = learner.goals
    .map((g) => {
      const notes = [...(g.dueDate === null ? [] : [`by ${g.dueDate}`]), ...goalDetailParts(g)];
      return notes.length === 0 ? goalWords(g) : `${goalWords(g)} (${notes.join("; ")})`;
    })
    .join("\n");
  return { aboutMe: learner.aboutMe, goal };
}

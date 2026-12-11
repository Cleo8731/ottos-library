// How much the user may type into the boxes that the main process receives. They are guards
// against a broken message from the window, set well above what a person writes (real cases when
// they were set, 2026-11-27: About you 435 characters, the longest goal 107, 2 goals, 2 subjects).
// What is above a cap is refused with a plain message (`firstRunTooLong`, `refineTooLong`) and
// never cut: the window shows the same message, so the user's words are never changed without them seeing it.
import type { FirstRunInput } from "./first-run.ts";

export const ABOUT_ME_MAX = 5000;
export const GOAL_MAX = 500;
export const GOALS_MAX = 30;
export const SUBJECTS_MAX = 30;
/** What the user may write in a plan's Refine box. No real case measured yet. */
export const REFINE_MAX = 4000;

const count = (n: number): string => n.toLocaleString("en-US");

/** Why About you is too long to take, in plain words; null when it fits. The first run and Settings > About you both show it. */
export function aboutMeTooLong(text: string): string | null {
  return text.length > ABOUT_ME_MAX ? `About you is ${count(text.length)} characters long; it can have at most ${count(ABOUT_ME_MAX)}. Please shorten it.` : null;
}

/** Why the first-run input is too big to take, in plain words; null when it fits. Never cuts anything. */
export function firstRunTooLong(input: Pick<FirstRunInput, "aboutMe" | "goals"> & { subjects: readonly unknown[] }): string | null {
  const about = aboutMeTooLong(input.aboutMe);
  if (about !== null) return about;
  if (input.goals.length > GOALS_MAX) return `There are ${input.goals.length} goals; there can be at most ${GOALS_MAX}. Please remove some.`;
  const long = input.goals.findIndex((g) => String(g?.name ?? "").length > GOAL_MAX);
  if (long !== -1) return `Goal ${long + 1} is ${count(String(input.goals[long]?.name ?? "").length)} characters long; a goal can have at most ${count(GOAL_MAX)}. Please shorten it.`;
  const wordy = input.goals.findIndex((g) => String(g?.description ?? "").length > GOAL_MAX);
  if (wordy !== -1) return `Goal ${wordy + 1}'s description is ${count(String(input.goals[wordy]?.description ?? "").length)} characters long; it can have at most ${count(GOAL_MAX)}. Please shorten it.`;
  if (input.subjects.length > SUBJECTS_MAX) return `There are ${input.subjects.length} courses; there can be at most ${SUBJECTS_MAX}. Please remove some.`;
  return null;
}

/** Why the words of a refine are too long to take, in plain words; null when they fit. */
export function refineTooLong(text: string): string | null {
  return text.length > REFINE_MAX ? `Your words are ${count(text.length)} characters long; a refine can have at most ${count(REFINE_MAX)}. Please shorten them.` : null;
}

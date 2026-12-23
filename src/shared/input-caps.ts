// How much the user may type into the boxes that the main process receives. They are guards
// against a broken message from the window, set well above what a person writes (real cases when
// they were set, 2026-11-27: About you 435 characters, the longest goal 107, 2 goals, 2 subjects; on 2026-12-22 the longest
// goal's description was 265, so its guard went from 500 to 3,000). About you is now Background's "What I already know"; its two
// other boxes have the same guard. What was a goal is now what a practice schedule is for.
// What is above a cap is refused with a plain message (`firstRunTooLong`, `refineTooLong`) and
// never cut: the window shows the same message, so the user's words are never changed without them seeing it.
import { BACKGROUND_BOXES, type Background } from "./background.ts";
import type { FirstRunInput } from "./first-run.ts";

export const BACKGROUND_MAX = 5000;
export const GOAL_MAX = 500;
export const GOAL_DESCRIPTION_MAX = 3000;
/** What the user wants from a course, in their words: as long as About you may be. */
export const PURPOSE_MAX = 5000;
export const GOALS_MAX = 30;
export const SUBJECTS_MAX = 30;
/** What the user may write in a plan's Refine box. No real case measured yet. */
export const REFINE_MAX = 4000;

const count = (n: number): string => n.toLocaleString("en-US");

/** Why a box of Background is too long to take, in plain words; null when it fits. The first run and the page Background both show it. */
export function boxTooLong(name: string, text: string): string | null {
  return text.length > BACKGROUND_MAX ? `“${name}” is ${count(text.length)} characters long; it can have at most ${count(BACKGROUND_MAX)}. Please shorten it.` : null;
}

/** The first box of Background that is too long to take. */
export function backgroundTooLong(background: Background): string | null {
  return BACKGROUND_BOXES.map((b) => boxTooLong(b.name, background[b.key])).find((p) => p !== null) ?? null;
}

/** Why the words on what the user wants from a course are too long to take, in plain words; null when they fit. */
export function purposeTooLong(course: string, text: string): string | null {
  return text.length > PURPOSE_MAX ? `What you want from ${course} is ${count(text.length)} characters long; it can have at most ${count(PURPOSE_MAX)}. Please shorten it.` : null;
}

/** Why the first-run input is too big to take, in plain words; null when it fits. Never cuts anything. */
export function firstRunTooLong(input: Pick<FirstRunInput, "background" | "goals"> & { subjects: readonly unknown[] }): string | null {
  const about = backgroundTooLong(input.background);
  if (about !== null) return about;
  if (input.goals.length > GOALS_MAX) return `There are ${input.goals.length} schedules; there can be at most ${GOALS_MAX}. Please remove some.`;
  const long = input.goals.findIndex((g) => String(g?.name ?? "").length > GOAL_MAX);
  if (long !== -1) return `Schedule ${long + 1}'s name is ${count(String(input.goals[long]?.name ?? "").length)} characters long; it can have at most ${count(GOAL_MAX)}. Please shorten it.`;
  const wordy = input.goals.findIndex((g) => String(g?.description ?? "").length > GOAL_DESCRIPTION_MAX);
  if (wordy !== -1) return `What schedule ${wordy + 1} covers is ${count(String(input.goals[wordy]?.description ?? "").length)} characters long; it can have at most ${count(GOAL_DESCRIPTION_MAX)}. Please shorten it.`;
  if (input.subjects.length > SUBJECTS_MAX) return `There are ${input.subjects.length} courses; there can be at most ${SUBJECTS_MAX}. Please remove some.`;
  return null;
}

/** Why the words of a refine are too long to take, in plain words; null when they fit. */
export function refineTooLong(text: string): string | null {
  return text.length > REFINE_MAX ? `Your words are ${count(text.length)} characters long; a refine can have at most ${count(REFINE_MAX)}. Please shorten them.` : null;
}

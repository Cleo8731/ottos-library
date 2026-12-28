// Every kind of repair the app makes to a planner's answer, and which of them the user is told about: only one that changes what is
// taught or in what order (the user, 2026-12-22). The rest put right how the planner wrote the plan down; the course is as it planned it.
// This is the one list of them. A repair names its kind when it is made (RepairLog in repair.ts), so a new repair needs a line here.
import type { PlanRepairs } from "../../shared/courses.ts";

/** For each kind of repair, whether it changes what is taught or in what order. */
export const CHANGES_TEACHING = {
  // ---- Told: the course is not the one the planner gave ----
  /** A concept no page of the user's shows leaves the course: it is offered as an addition, and is taught only when ticked. */
  concept_to_additions: true,
  /** A link to a concept that nobody has is gone: the planner wanted another idea first, and the concept no longer waits for one. */
  study_first_unknown: true,
  /** Concepts that waited for each other: one link is taken out, which decides the one that comes first. */
  study_first_loop: true,
  /** A passage the user would have had the last word on is left out without it. */
  unsure_not_a_file: true,
  unsure_not_a_concept: true,

  // ---- Not told: names and keys. The same concepts are taught in the same order ----
  /** One section written in two pieces. Its concepts keep their order. */
  section_joined: false,
  /** Two sections with one title. The second gets a title of its own, which the plan's table shows. */
  section_renamed: false,
  /** One concept written down twice, with the same title and idea. It is taught once, at the first place. */
  concept_joined: false,
  /** A key is the app's own name for a concept, and is never shown. */
  key_of_another_concept: false,
  key_of_the_course: false,
  unsure_key: false,

  // ---- Not told: where a note's words come from. The concept is taught all the same ----
  /** An addition is always written from research, so a note or a passage named for it means nothing. */
  addition_cleared: false,
  /** The Library has no such note, so the concept is written like any other. */
  note_unknown: false,
  /** The concept is still written; the older note it was to be split from stays whole. */
  split_cleared: false,
  /** What the course needs from a reused note is taken from the concept's own idea. */
  needs_filled: false,
  /** A source that cannot be read. A concept left with none of the user's pages is told as `concept_to_additions`. */
  passages_removed: false,
  /** The list of passages left out as padding: nothing on it is taught, before or after. */
  padding_removed: false,

  /** What extra reading adds to a note names a concept the course does not have, or a file that is no extra reading: that note stays as it is. */
  improvement_removed: false,
  /** One concept named twice there: its passages are put together. */
  improvement_joined: false,

  // ---- Not told: links that do not set the order ----
  /** No concept can come before itself, and one named twice comes first once. */
  study_first_itself: false,
  study_first_twice: false,
  /** The parent idea is a line in the graph and in the note. The Study first list alone sets the order. */
  parent_unknown: false,
  parent_loop: false,
  /** A forward link is a sentence in the earlier note that points to a later one. */
  forward_link_removed: false,
  forward_link_loop: false,
  /** A pattern the planner gave no key insight: the same concept, with nothing left out that was planned. */
  pattern_to_idea: false,

  // ---- Not told: nothing was changed ----
  size_kept: false,
  title_of_the_course: false,
  title_of_the_plan: false,
  put_back_ignored: false,
} as const satisfies Record<string, boolean>;

export type RepairKind = keyof typeof CHANGES_TEACHING;

/**
 * The words of the told repairs, for a plan that was saved with its lines alone, before each repair had a kind. Such a plan has them
 * until it is confirmed, refined or made again.
 */
const TOLD_WORDS: readonly RegExp[] = [
  / named no passage of your pages\. The app moved it to the recommended additions, /,
  / under Study first, but nothing in the plan or your Library has /,
  /^The Study first links formed a loop \(/,
  // The first is the wording in plans saved before 2026-12-28.
  /^The (?:"Not sure: teach these\?"|unsure) passage /,
];

/** The repairs of a waiting plan that the user is told about. `titleOf` gives the title of a concept or an addition by its key. */
export function toldRepairs(repairs: PlanRepairs | null, titleOf: (key: string) => string | undefined): { problems: string[]; fixed: string[] } {
  if (repairs === null) return { problems: [], fixed: [] };
  if (repairs.told !== undefined) return repairs.told;
  const problems = repairs.problems.filter((line) => TOLD_WORDS.some((words) => words.test(line)));
  return { problems, fixed: repairs.fixed.filter((key) => problems.some((line) => line.includes(`"${titleOf(key)}"`))) };
}

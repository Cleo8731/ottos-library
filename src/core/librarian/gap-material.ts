// The two roles of a subject's own files, as the planners and the writer are told about them.
//
// Course material: files given on the welcome page or in the Inbox. A Taught subject's planner and
// writer read them first; an imported course is made from them.
// Gap material (the user reads "Extra reading"): files dropped on a plan's "Refine the plan" area, and files the learner or a
// planner marked so (the materials table's use "gaps"). They add to the ideas the course has and never guide it: not what it contains,
// not its order, not its size. An idea that only a gap file teaches is a suggestion, a recommended addition the user ticks (the user,
// 2026-12-23), unless their own words in a refine ask for it. What it adds to an idea whose note is written already is added to that note
// (improve-note.ts). A gap file is first place only for a concept whose planned passages come from it.
import { ownPageLines, splitByRole, type OwnPage } from "../sources/own-pages.ts";
import type { PlanCheckContext } from "./plan.ts";

/** Which call a gap rule is for. */
export type GapSetting =
  /** A plan made again, or a plan for pages added later with gap files among them. */
  | "plan"
  /** A refine before a yes: the planner returns the whole plan. */
  | "refine"
  /** A refine after the yes: the planner only adds new concepts. */
  | "add";

const ENDS = "Where the learner's own words in the request ask for something else (to add what a gap file has on some topic, for example), their words win: what they ask for is a concept, not a suggestion.";

// A gap file may point at a topic without teaching it. The learner wants to hear of such a topic, not have it skipped (the user,
// 2026-11-27): a planner with web search saves pages for it; one without leaves its passages out, and its note is written from the web.
const SUGGEST =
  'An idea the course lacks and a gap file teaches is a suggestion: give it under "additions", with its passages from the gap file, the section it belongs in and one sentence on what it would add to this course. The learner sees each suggestion unticked, and it is written only if they tick it. Weigh whether this course would be better for it: it completes something the course teaches, or it serves what the learner says they want. A whole book holds many ideas this course has no use for, and those need no mention. The sheets of problems of the learner\'s own class are another matter: what their worked solutions use, the class expected of its students, so suggest every technique and idea in them that no other file teaches. A gap file may also name such an idea without teaching it well enough to write from. Suggest it all the same: if you can search the web, find and save pages for it and name passages from them; if you cannot, leave its passages out.';

/** What later extra reading does for the ideas the course has: the planner names it, and the note writer adds it to the note (improve-note.ts). */
export const IMPROVE_RULE =
  'What a gap file adds to an idea the course has. Look for the reason of a rule, a proof, an example, a case or a common mistake that the course\'s own note passes over. Open the note with read_note to see what it holds; for an idea whose note is not written yet, go by the idea as the request lists it. Give each such idea once, under "improves", with the passages that have it. The app adds it to the note by itself, in a few lines, and the note otherwise stays as it is. So name what makes the note better for this learner and for what they want from the course, and leave out a second telling of what the note says. This is for gap files alone: what new course material teaches beyond a note is a concept of its own.';

const RULES: Record<GapSetting, string> = {
  plan: `Gap material. The gap files are extra reading, not course material: they add to the ideas of the course, and they never bring an idea into it by themselves. Work in this order:
1. Plan the course from the course material alone (and, for a course that is not made from the learner's pages, from the web), as if the gap files did not exist. What the course contains, its order and its size come from that alone.
2. Then read the gap files for what they add to the ideas you planned: a clearer explanation, a proof, an example, a case the course material passes over. Give such a concept one more passage, from the gap file, after its own.
3. ${SUGGEST}
4. Never reorganise, resize or reorder the plan around a gap file, and never leave a concept out because a gap file does not have it.`,
  refine: `Gap material. The learner picked the gap files on this plan's Refine area as extra reading for it. The plan stands as it is. Read the gap files for what they add to its concepts, and give a concept one more passage from a gap file where the file explains it better or shows more of it. ${SUGGEST} Keep the suggestions the plan has. Do not reorganise, resize or reorder the plan around a gap file, and do not drop a concept because a gap file leaves it out. ${ENDS}`,
  add: `Gap material. The gap files are extra reading for this course, not course material: they add to the ideas of the course, and they never bring an idea into it by themselves. The course stands as it is. Read them for two things:
1. ${IMPROVE_RULE}
2. ${SUGGEST}
A concept you plan now from new course material may also take one more passage from a gap file, after its own. Do not plan again what the course covers, and do not shape anything around the order or the size of a gap file. ${ENDS}`,
};

/**
 * What the planner of a course's first plan is told about a file of facts about the course (a syllabus, a schedule). A plan
 * that has had its yes only grows, so the topics and their order must be in the first plan. `web`: whether the planner can
 * search the web; a planner that cannot offers a topic nobody teaches as a recommended addition.
 */
export function factsRule(web: boolean): string {
  const untaught = web
    ? "A topic it lists that the learner's other files do not teach is planned from the web, like any other."
    : 'A topic it lists that no page teaches is a major gap: give its main concepts as recommended additions, and say in each reason that the learner\'s own course lists the topic ("Your syllabus lists hypothesis tests, and none of your pages teaches them.").';
  return `Course facts. A file of facts about the course itself (a syllabus, a schedule, a list of topics) is not material to teach from: no concept comes from it, and a concept's passages never name it. It says what the learner's own course covers, and in what order. Where such a file lists the course's topics, build the plan on that list: cover every topic it lists, put the sections in its order, and name a section after its topic where the name fits the ideas. Inside a section, keep the teaching order of the ideas. ${untaught} The file's dates, marks and rules change nothing in the plan: not a depth, and not what counts as studied before.`;
}

/** The lines that list the files known to hold only facts about the course; empty when there are none. The rule for them is factsRule. */
export function factsLines(facts: readonly OwnPage[]): string[] {
  return facts.length === 0 ? [] : ["These files hold facts about the learner's course itself (read them first, for the course's topics and their order):", ...ownPageLines(facts), ""];
}

/** What code checks of the extra reading in a plan: which files are gap files, and whether the learner's own words may have asked for what one has. */
export function gapChecks(pages: readonly OwnPage[], words = ""): Pick<PlanCheckContext, "gaps" | "gapsMayAdd"> {
  return { gaps: new Set(pages.filter((p) => p.forGaps).map((p) => p.id)), gapsMayAdd: words.trim() !== "" };
}

/** The lines that list gap files and say what they are for; empty when there are none. */
export function gapLines(gap: readonly OwnPage[], setting: GapSetting, heading: string): string[] {
  return gap.length === 0 ? [] : [heading, ...ownPageLines(gap), "", RULES[setting], ""];
}

/**
 * The pages a planner reads, as prompt lines: the course material under `courseHeading`, then the
 * gap material with its rule. Course material is left out when there is none.
 */
export function roleLines(pages: readonly OwnPage[], setting: GapSetting, headings: { course: string; gap: string }): string[] {
  const { course, gap } = splitByRole(pages);
  return [...(course.length === 0 ? [] : [headings.course, ...ownPageLines(course), ""]), ...gapLines(gap, setting, headings.gap)];
}

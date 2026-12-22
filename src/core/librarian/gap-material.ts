// The two roles of a subject's own files, as the planners and the writer are told about them.
//
// Course material: files given on the welcome page or in the Inbox. A Taught subject's planner and
// writer read them first; an imported course is made from them.
// Gap material (the user reads "Extra reading"): files dropped on a plan's "Refine the plan" area, and files the learner or a
// planner marked so (the materials table's use "gaps"). They fill what the plan lacks or covers thinly and never guide it: not
// what the course contains, not its order, not its size. A gap file is first place only for a concept whose planned passages come from it.
import { ownPageLines, splitByRole, type OwnPage } from "../sources/own-pages.ts";

/** Which call a gap rule is for. */
export type GapSetting =
  /** A plan made again, or a plan for pages added later with gap files among them. */
  | "plan"
  /** A refine before a yes: the planner returns the whole plan. */
  | "refine"
  /** A refine after the yes: the planner only adds new concepts. */
  | "add";

const ENDS = "Where the learner's own words in the request ask for something else, their words win.";

// A gap file may point at a topic without teaching it. The learner wants such a topic filled from
// the web, not skipped (the user, 2026-11-27): a planner with web search saves pages for it; a course
// made from the learner's pages has no web in planning, so it becomes a recommended addition.
const NAMED_ONLY =
  "A gap file may name a topic the plan lacks without teaching it well enough to write from. Still fill that gap: if you can search the web, find and save pages for it and name passages from them (and from the gap file where it says something useful); if you cannot, offer it as a recommended addition.";

const RULES: Record<GapSetting, string> = {
  plan: `Gap material. The gap files are extra reading, not course material: the learner gave them only to fill gaps. Work in this order:
1. Plan the course from the course material alone (and, for a course that is not made from the learner's pages, from the web), as if the gap files did not exist. What the course contains, its order and its size come from that alone.
2. Then read the gap files, only to find what that plan is missing or covers thinly. Add a concept for what is missing, or give a concept the plan has one more passage from a gap file where it covers it thinly.
3. Never reorganise, resize or reorder the plan around a gap file, and never leave a concept out because a gap file does not have it.
A concept that only a gap file teaches is a concept of the course, not a recommended addition: name its passages from that gap file.
${NAMED_ONLY}`,
  refine: `Gap material. The learner dropped the gap files on this plan's Refine area to fill gaps in it. The plan stands as it is. Read the gap files only to find what the plan is missing or covers thinly. For that, add concepts, or give a concept the plan has one more passage from a gap file. Do not reorganise, resize or reorder the plan around a gap file, and do not drop a concept because a gap file leaves it out. ${NAMED_ONLY} ${ENDS}`,
  add: `Gap material. The learner dropped the gap files on this course's Refine area to fill gaps in it. The course stands as it is. Read the gap files only to find what the course is missing or covers thinly, and plan new concepts for that, with their passages from the gap files where they teach it. ${NAMED_ONLY} Do not plan again what the course covers well, and do not shape the new concepts around the order or the size of a gap file. ${ENDS}`,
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

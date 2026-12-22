// The course planner (M28): one call for each Taught subject. It plans like a textbook
// author, using tables of contents and syllabi it finds on the web, saves the trusted
// pages the notes will be written from, and returns the plan. Code checks the plan
// inside the same call (plan.ts), so a bad plan goes back to the planner once.
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { sortingLines } from "../materials/sort.ts";
import type { MaterialRole } from "../../shared/materials.ts";
import { studyDayOf } from "../study-day.ts";
import { sourceTools } from "../sources/tools.ts";
import type { PageDeps } from "../sources/page.ts";
import { folderLines, pictureLines, splitFacts, type OwnPage } from "../sources/own-pages.ts";
import type { SourceStore } from "../sources/store.ts";
import type { CoursePlan } from "../../shared/courses.ts";
import { factsLines, factsRule, roleLines } from "./gap-material.ts";
import type { AppTool } from "../calls/app-tools.ts";
import { MAX_CONCEPTS, libraryChecks, planShape, withoutLostPassages, type LibraryIndexEntry, type PlanCheckContext } from "./plan.ts";
import { CONCEPT_RULES, planCheckRule } from "./concept-rules.ts";
import { MOVES_RULES, libraryLines } from "./library-index.ts";
import { repairedPlan, settle, type PlanCallResult } from "./repair.ts";
import { SIFTING_RULES, goalLines, type PromptGoal } from "./sifting.ts";

/** The fewest and most concepts a plan may have (not counting recommended additions). */
export interface PlanSize {
  min: number;
  max: number;
}

/**
 * How many concepts a Taught course has: no range (the user, 2026-11-27). The planner plans the
 * whole course the learner asked for. What the learner says about its content (a purpose, a field,
 * a level, topics to include or leave out) shapes which ideas it holds; a goal's date and how well
 * or fast the learner wants to know the subject never take an idea out, and the planner never
 * narrows on a guess (the user, 2026-12-12). Past that, only the learner drops an idea, on the yes
 * page. Only a guard against a runaway answer stays (MAX_CONCEPTS, plan.ts). A development run's
 * small size replaces it.
 */
export function planSize(override?: PlanSize): PlanSize {
  return override ?? { min: 1, max: MAX_CONCEPTS };
}

/** A tiny size for development runs (the OTTO_DEV_PLAN_SIZE variable), for example "3" for 2 to 3 concepts. */
export function devPlanSize(value: string | undefined): PlanSize | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? { min: Math.max(1, n - 1), max: n } : undefined;
}

export type { LibraryIndexEntry };

export interface PlannerInput {
  learner: LearnerContext;
  subject: LearnerSubject;
  /** All the learner's goals, in their order, each marked when the user tied it to this subject (`goalsForCourse`). */
  goals: PromptGoal[];
  index: LibraryIndexEntry[];
  /** The courses' chapters and sections, with their notes (`libraryLayout`); empty or absent while no course has a plan. */
  layout?: string;
  size: PlanSize;
  /** The files the user gave this subject (M28.2); they are read before the web. */
  ownPages?: readonly OwnPage[];
  /** The ids of those files that nobody has sorted yet: the planner says what each is used for (materials/sort.ts). */
  sortFiles?: readonly string[];
  /** The files whose teach or gaps the learner has said (settledRoles, materials/uses.ts): the planner keeps it. */
  sortRoles?: ReadonlyMap<string, MaterialRole>;
}

export interface PlannerDeps {
  call: CallDeps;
  sources: SourceStore;
  page?: PageDeps;
  /** The read-only tool that returns a Library note in full (library-index.ts); without it the planner reads only the index. */
  readNote?: AppTool;
}

/** The rule for the planner's "Studied before" marks on sections (M27), for every planner. */
export const STUDIED_RULE = `Studied before. Mark each section the learner has already studied, judged from their own words: what they say about themselves, and their goals' names and descriptions. For example, a goal that says the final exam tests only the last part of a course means the learner studied the earlier parts for the earlier exams. A marked section gets one sentence to the learner, as "you", saying why; every other section gets null, and so does every section when nothing they said shows it. A marked section is still planned in full, at the same depths, and its notes are written: its ideas start as known instead of with a lesson, Review asks about them later, and Practice starts them partway up. The learner can change each mark. Where the material comes in parts (Part 1, Part 2, or the topics of one exam), keep each part's ideas in sections of their own, so a mark can name a part.`;

/**
 * What a section and a chapter are for, for every planner. It gives purposes only: no number, no size and no rule to follow a
 * source's own names or numbering, since a course may be drawn from several sources or from none (the user, 2026-12-12). The one
 * thing asked for the app's sake is that no two sections share a title; the plan's check holds the planner to it (plan.ts).
 */
export const SECTIONS_RULE = `Sections and chapters. A section holds closely related ideas that the learner would naturally study or revise together, under a clear name they would recognise. Where the course has larger parts that bring several sections together, you may group those sections into chapters: a chapter is a part of the course the learner might want to find their way to, revise, or prepare for as a whole. Give each of its sections the chapter's title in "chapter", in the same words every time, and list a chapter's sections one after another: a chapter is one stretch of the course. A course may have no chapters, and a section may stand outside a chapter; its "chapter" is then null. There is no right number or size for sections or for chapters: choose what fits this course and its material. Where the sources' own names and arrangement help the learner, keep them; when you draw on several sources, bring their material together into one coherent course. The sections are always in teaching order, and however you arrange the course, it holds everything it is meant to cover. Give every section a title of its own: the app tells a course's sections apart by their titles.`;

const SYSTEM = `You are the course planner of a personal study app. You plan one whole course for one learner, the way the author of a good textbook plans it: you decide which ideas the course teaches, in which order, and how deeply, and you find the trusted pages the notes will be written from.

How you work:
1. If the learner gave files of their own for this subject, they are listed in the request. Read them first, with search_sources and read_source: they are the learner's own material, so use their passages for every concept they cover, and use the web only for what they leave out. They still do not limit the course: you plan the whole course. Files the request calls gap files are the exception: the request says how to use them.
2. Use WebSearch to find tables of contents and syllabi for this subject (university course pages, well-known textbooks' contents, respected guides). Use them as references for what a course should contain and in what order.
3. Save the trusted pages the notes will be written from with save_page: official documentation, university course notes, open textbooks, well-edited reference sites. Prefer pages with plain HTML text. A page that needs JavaScript or a sign-in is refused; pick another. Save enough pages that every concept has a passage to be written from.
4. Use search_sources and read_source to find the passages each concept should be written from. Quote nothing yourself: a concept's passage is named by its saved source and its first words, copied from the saved text. The sources include the learner's own files. Compare what each source teaches with the proposed concepts and the Library before deciding what to reuse.
5. Give the finished plan by calling the output tool.

How you plan:
- Notes are small: one idea each, linked by prerequisites. A big topic is several notes, not one. A concept is something the learner can be asked a question about.
- List sections in teaching order, and concepts in teaching order inside them. Prerequisites never form a loop.
- Suggest a depth for each concept and say why, from the goals and what the learner already knows: Recognize (say what it is, tell it from look-alikes), Understand (explain how and why), Apply (use it on unseen problems). Use Apply for what the goals use directly, Understand for what supports it, and Recognize for side topics.
- The learner reads the summary and each depth reason on the page where they say yes, so write them to the learner in plain words, as "you" ("You already read French daily, so..."), not as "the learner".
- Where an earlier concept should deliberately set up a detail, example or notation that a later concept needs, list it as a forward link, in the words both notes will use.
- Plan the whole course the learner asked for, as a full course on it teaches it. There is no fixed number of concepts.
- What the course is comes from its name and from what the learner says they want it to hold, in their own words about themselves and in their goals (first the goals marked for this course when some are): its purpose, the field it leans toward, its level (high-school, first-year university, graduate), and topics they name to include or to leave out. Follow those words: they choose which ideas belong and which examples and uses are taught, and they may bring in an idea a standard course leaves out.
- Two things never take an idea out. A date: a course too long for its date is still planned whole, and the app shows the learner the pace the date asks for. How well or how fast the learner wants to know it ("mastery", "proficient", "a strong grasp", "quickly"): that sets depth, never which ideas the course holds.
- Never narrow the course on a guess. Leave an idea out only when the learner's own words about what they want to learn say so. When you cannot tell whether their words are about what to cover or about how well to know it, keep the idea: the learner drops what they do not want on the page where they say yes.
- An idea the learner already knows is still planned; the "Studied before" marks below say what they know.
- Serve the learner's goals, first the ones marked for this course when some are: they set each concept's depth and what is stressed, and where goals compete, the first goal wins.

${CONCEPT_RULES}

${SECTIONS_RULE}

${STUDIED_RULE}

${MOVES_RULES}

${planCheckRule({ files: true, web: true })}`;

/** The rule about patterns, for every subject: a subject that has them names them; one that has none gets none. */
export const PATTERN_RULE = `Patterns. Many subjects have repeatable patterns: problem-solving patterns, design patterns, proof techniques, and the like. Where this subject has them, give each pattern a concept of kind "pattern" with its key insight: the one thing the learner must notice to see that the pattern applies and why it works, in a sentence or two. Put the ideas a pattern needs before it, as concepts of kind "idea". Do not invent patterns for a subject that has none. A named practice problem or case study is not a concept: plan the ideas it uses.`;

export function plannerPrompt(input: PlannerInput): string {
  const { learner, subject, goals, index, size } = input;
  const tiny = size.max < MAX_CONCEPTS;
  const own = input.ownPages !== undefined && input.ownPages.length > 0;
  const lines: string[] = [];
  lines.push(`Plan the ${subject.name} course (subject code ${subject.code}).`);
  lines.push("");
  lines.push("The learner, in their own words (About me):");
  lines.push(learner.aboutMe.trim() === "" ? "(They wrote nothing; assume an adult who is new to this subject.)" : learner.aboutMe.trim());
  lines.push("");
  lines.push(...goalLines(goals, studyDayOf(new Date())));
  lines.push("The goals are the learner's own: plan this subject for what they want from it, not for a fixed purpose you assume.");
  lines.push("");
  if (tiny) {
    lines.push(`THIS IS A SMALL TEST RUN. Plan between ${size.min} and ${size.max} concepts only, with only the references and saved pages those need (one or two pages is enough). Keep the plan short but complete in every field.`);
  } else {
    lines.push(
      "Size: there is no fixed number of concepts. Plan every idea the course the learner described needs, whatever the goals' dates and however well or fast the learner wants to know it. Their words about what to cover (a purpose, a field, a level, topics to include or leave out) shape the course; nothing else leaves an idea out. The learner sees the whole plan on the page where they say yes and drops what they do not want. State the number in the summary.",
    );
  }
  lines.push("", PATTERN_RULE, "");
  if (own) {
    // A file known to hold only facts about the course (a syllabus) is listed apart: it sets the topics and their order, and
    // nothing is written from it. A file nobody has sorted yet may be one too, so the rule is given in both cases.
    const { facts, rest } = splitFacts(input.ownPages ?? []);
    lines.push(
      ...roleLines(rest, "plan", {
        course: "The learner gave these files of their own for this subject (their saved sources; read them before you search the web):",
        gap: "The learner gave these gap files as extra reading (their saved sources; read them after you have planned from the course material):",
      }),
      ...factsLines(facts),
    );
    lines.push(...folderLines(input.ownPages ?? []), ...pictureLines(input.ownPages ?? [], "planner"), SIFTING_RULES, "", ...sortingLines(input.sortFiles ?? [], input.sortRoles));
    if (facts.length > 0 || (input.sortFiles ?? []).length > 0) lines.push(factsRule(true), "");
  }
  lines.push(...libraryLines(index, input.layout));
  return lines.join("\n");
}

/** The subject's rules for the plan's checks. */
export function checkContext(input: Pick<PlannerInput, "subject" | "index" | "size">, sources: SourceStore): PlanCheckContext {
  return {
    subject: input.subject.code,
    ...libraryChecks(input.index, input.subject.code),
    sources,
    size: input.size,
  };
}

/**
 * Runs the planner for one subject. A plan the checks refused twice is repaired by code when it can
 * be (repair.ts), without a new call.
 */
export async function runPlanner(deps: PlannerDeps, input: PlannerInput): Promise<PlanCallResult<CoursePlan>> {
  const ctx = checkContext(input, deps.sources);
  const result = await runModelCall(deps.call, {
    job: "course_planner",
    system: SYSTEM,
    prompt: plannerPrompt(input),
    shape: planShape(ctx),
    webSearch: true,
    tools: [...sourceTools({ store: deps.sources, subject: input.subject.code, db: deps.call.db, reader: "planner", ...(deps.page === undefined ? {} : { page: deps.page }) }), ...(deps.readNote === undefined ? [] : [deps.readNote])],
  });
  const settled = settle(result as CallResult<CoursePlan>, (answer) => {
    const fixed = repairedPlan(answer, ctx);
    return fixed === null ? null : { answer: fixed.plan, repairs: fixed.repairs };
  });
  return settled.ok ? { ...settled, value: withoutLostPassages(settled.value, deps.sources) } : settled;
}

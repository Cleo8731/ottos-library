// The planners of an imported course (M27, "Change for v2"): a course made from the pages
// the user gave a subject, not from a plan the app makes up. Two calls:
//
// - `runImportedPlanner` reads only the subject's own pages and finds the concepts they
//   teach, in teaching order, each tied to the passages it comes from. A whole concept the
//   pages assume or clearly need but never teach is not planned as a concept: it is a
//   recommended addition, offered to the user and written only if they tick it. A smaller
//   gap (a term used but never explained) is left to the note's writer, who looks it up on
//   the web while the note is written.
// - `runMorePlanner` does the same for pages added later, told what the course already
//   has so nothing is planned twice.
//
// Neither call has web access; the pages are the only thing they read. Code checks each
// answer inside the call (plan.ts), so a bad plan goes back once.
import { mapAnswer, runModelCall, type CallDeps } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { sortingLines } from "../materials/sort.ts";
import type { MaterialRole } from "../../shared/materials.ts";
import { folderLines, ownPageLines, pictureLines, splitByRole, splitFacts, type OwnPage } from "../sources/own-pages.ts";
import { sourceTools } from "../sources/tools.ts";
import type { SourceStore } from "../sources/store.ts";
import { studyDayOf } from "../study-day.ts";
import type { CoursePlan } from "../../shared/courses.ts";
import { factsLines, factsRule, gapLines } from "./gap-material.ts";
import { MAX_CONCEPTS, importedPlanOf, importedPlanSchema, libraryChecks, moreConceptsSchema, planProblems, type PlanCheckContext } from "./plan.ts";
import { CONCEPT_RULES, planCheckRule } from "./concept-rules.ts";
import { PATTERN_RULE, SECTIONS_RULE, STUDIED_RULE, type LibraryIndexEntry, type PlanSize } from "./planner.ts";
import { MOVES_RULES, libraryLines } from "./library-index.ts";
import type { AppTool } from "../calls/app-tools.ts";
import { repairedPlan, settle, type PlanCallResult } from "./repair.ts";
import { SIFTING_RULES, goalLines, type PromptGoal } from "./sifting.ts";

/** The size limits for an imported course. A development run's small size only lowers the upper limit. */
export function importedSize(override?: PlanSize): { min: number; max: number } {
  return { min: 1, max: override === undefined ? MAX_CONCEPTS : override.max };
}

/** What a course already has, for comparison with later material. */
export interface CourseSoFar {
  /** The key a prerequisite names, the idea and the note to check with read_note. */
  concepts: { key: string; title: string; idea: string; noteId?: string }[];
  /**
   * The course's sections in teaching order, each with its chapter (null when it stands outside one) and the keys of its concepts:
   * the arrangement the learner said yes to, so a plan for later concepts can put each new one where it belongs. A concept no
   * section holds is listed after them.
   */
  sections?: { title: string; chapter: string | null; keys: string[] }[];
  /** The titles the user left out earlier (dropped at a yes, or an addition they did not tick): not offered again. */
  leftOut: string[];
}

export interface ImportedInput {
  learner: LearnerContext;
  subject: LearnerSubject;
  /** All the learner's goals, in their order, each marked when the user tied it to this subject (`goalsForCourse`). */
  goals: PromptGoal[];
  index: LibraryIndexEntry[];
  /** The courses' chapters and sections, with their notes (`libraryLayout`); empty or absent while no course has a plan. */
  layout?: string;
  /** The pages this plan reads. */
  pages: readonly OwnPage[];
  /** The upper limit on concepts; the usual one unless a development run lowers it. */
  size: { min: number; max: number };
  /** Set for pages added later; absent for the course's own first plan. */
  soFar?: CourseSoFar;
  /** What the learner wrote in a refine after the yes (pages added later only); absent or empty when they wrote nothing. */
  text?: string;
  /** The learner's other pages, which the course was planned from; a plan for later concepts may find what the request asks for in them. */
  otherPages?: readonly OwnPage[];
  /** For the course's first plan: the ids of the pages nobody has sorted yet. The planner says what each is used for (materials/sort.ts). */
  sortFiles?: readonly string[];
  /** The pages whose teach or gaps the learner has said (settledRoles, materials/uses.ts): the planner keeps it. */
  sortRoles?: ReadonlyMap<string, MaterialRole>;
}

export interface ImportedDeps {
  call: CallDeps;
  sources: SourceStore;
  /** The read-only tool that returns a Library note in full (library-index.ts). */
  readNote?: AppTool;
}

/**
 * Where a plan for later concepts puts them, for both planners of one: in the course's own sections and chapters. The learner has
 * said yes to those, so a later plan adds to them and never regroups them (`tidySections` in plan.ts holds it to that).
 */
export const PLACING_RULE = `Where the new concepts go. The request lists the course's sections, each with its chapter when it has one. Put each new concept where it belongs: in a section the course has (give that section's title exactly as listed), or in a new section. A new section may join a chapter the course has (give the chapter's title exactly as listed), start a new chapter, or stand outside a chapter. Never rename or regroup what the course has: the learner has said yes to it.`;

/** Later material adds to an approved course without duplicating or rewriting the concepts already in it. */
export const LATER_MATERIAL_RULE = `Compare the new material with what each existing concept's note actually holds, using read_note. A second telling of the same facts adds nothing. When the new pages teach something the note lacks, add a concept for that new material with its own passages and the existing concept's key under prerequisites. This is Move B with the base already in the course. Do not plan that base again or change the approved notes.`;

/** The course's concepts as a plan for later concepts is told them: under their sections, each section with its chapter. */
export function soFarConceptLines(soFar: CourseSoFar): string[] {
  if (soFar.concepts.length === 0) return ["(none)"];
  const line = (c: CourseSoFar["concepts"][number]): string => `- ${c.key}: ${c.title}. ${c.idea}${c.noteId === undefined ? "" : ` (note ${c.noteId})`}`;
  const byKey = new Map(soFar.concepts.map((c) => [c.key, c]));
  const listed = new Set<string>();
  const lines: string[] = [];
  for (const s of soFar.sections ?? []) {
    const held = s.keys.flatMap((k) => byKey.get(k) ?? []);
    if (held.length === 0) continue;
    lines.push(`Section "${s.title}"${s.chapter === null ? "" : `, in the chapter "${s.chapter}"`}:`, ...held.map(line));
    for (const c of held) listed.add(c.key);
  }
  const rest = soFar.concepts.filter((c) => !listed.has(c.key));
  if (rest.length > 0) lines.push(...(lines.length === 0 ? [] : ["In no section:"]), ...rest.map(line));
  return lines;
}

export const SHARED_RULES = `How you plan:
- Notes are small: one idea each, linked by prerequisites. A big topic is several notes, not one. A concept is something the learner can be asked a question about. Give each idea the pages teach its own note, however many that makes: do not pad the course and do not cut it.
- Put the concepts in teaching order: what builds on what comes first, and where the pages' own order already does that, follow it. Prerequisites never form a loop. A prerequisite is a concept's key, or the id of a Library note.
- Every concept names where the pages teach it: one to a few passages from each source that teaches it, each with the page's source id (yours-01 and so on) and the passage's first words, copied from the page's text. Name only the pages you were given.
- The course covers all of the pages' material, whatever the goals are. A goal that names only part of it (one part of a course, the topics of one exam) does not make the rest padding and does not shrink the course: plan every idea the pages teach. The app uses the goals to choose what Review and Practice put first, and how they pace it before a date.
- Suggest a depth for each concept and say why, from what the pages ask of the learner and what the learner already knows: Recognize (say what it is, tell it from look-alikes), Understand (explain how and why), Apply (use it on unseen problems). An idea the pages set problems or exercises on is Apply. Give an idea the same depth whether or not a goal covers it. Write each reason to the learner in plain words, as "you", never as "the learner".
- ${PATTERN_RULE}

${CONCEPT_RULES}

${SECTIONS_RULE}

${STUDIED_RULE}

${MOVES_RULES}

${SIFTING_RULES}

Gaps in the pages. Pages are rarely complete, and you sort what they leave out into two kinds:
- A minor gap: a term or a detail that a page uses but never explains. Do nothing about it: whoever writes that concept's note will look it up on the web and cite the web page. Never turn a term into a concept of its own.
- A major gap: a whole concept that the pages assume or clearly need, but never teach (a prerequisite their explanations rest on, for example). Do not put it among the concepts. Give it as a recommended addition, with a one-sentence reason to the learner, in plain words, as "you" ("Your pages use the quadratic formula in every example but never explain it."). Additions are offered to the learner, unticked, and written only if they tick them. Offer an addition only for a real, major gap; most courses need none or a few. A concept the pages do teach, even briefly, is a concept of the course, not an addition.`;

const SYSTEM = `You are the course planner of a personal study app. The learner has given the app their own pages for one subject (lecture notes, a textbook, course pages), and wants a course made from those pages. You do not design a course from what you know or from the web: you read the pages and find the concepts they teach. You have no web access; the pages are all you read.

How you work:
1. Read every page in full: search_sources finds passages in the pages, and read_source reads a page from a place on, a few thousand characters at a time (it tells you where to continue). Read each page to its end before you plan, so no concept is missed.
2. List the concepts the pages teach, and plan them. Gap files, if the request lists any, are not pages the course is made from: the request says how to use them.
3. Give the finished plan by calling the output tool.

${SHARED_RULES}

${planCheckRule({ files: true, web: false })}`;

const MORE_SYSTEM = `You are the course planner of a personal study app. The learner already has a course made from their own pages for one subject, and has now added more: new pages, or a written request, or both. You find what those bring that the course does not have yet. You have no web access; the pages are all you read. Files the request calls gap files only fill gaps in the course: the request says how.

How you work:
1. Read the new pages in full (they are listed in the request): search_sources finds passages and read_source reads a page from a place on, a few thousand characters at a time. If the learner wrote a request, read it with care: it says what they want added or covered more deeply. When it has no new pages, look for what it asks in the learner's other pages (also listed in the request).
2. Plan only the concepts the new pages teach, or the request asks for, that the course does not already have. The request lists the concepts the course has. ${LATER_MATERIAL_RULE} Do not offer a concept the learner left out earlier unless their request asks for it.
3. If the new pages and the request bring nothing the course lacks, say so in the summary and leave the sections and additions empty. That is a good answer, not a failure.
4. Give the result by calling the output tool.

${PLACING_RULE}

${SHARED_RULES}

${planCheckRule({ files: true, web: false })}`;

export function importedPrompt(input: ImportedInput): string {
  const { learner, subject, goals, index, pages, size, soFar } = input;
  const lines: string[] = [];
  const refine = (input.text ?? "").trim() !== "";
  lines.push(
    soFar === undefined
      ? `Plan the ${subject.name} course (subject code ${subject.code}) from the learner's own pages.`
      : refine
        ? `The learner added to their ${subject.name} course (subject code ${subject.code}) with a request, and perhaps new pages. Find what they bring.`
        : `The learner added pages to their ${subject.name} course (subject code ${subject.code}). Find what the new pages bring.`,
  );
  lines.push("", "The learner, in their own words (About me):");
  lines.push(learner.aboutMe.trim() === "" ? "(They wrote nothing; assume an adult who is new to this subject.)" : learner.aboutMe.trim());
  lines.push("", ...goalLines(goals, studyDayOf(new Date())));
  lines.push("The goals do not limit this course: plan the whole of what the pages teach, as the rules say.");
  if (soFar !== undefined && refine) lines.push("", "What the learner asked for, in their own words:", (input.text ?? "").trim());
  // Course material and gap material are told apart: gap files fill gaps and never guide the plan (gap-material.ts). In the
  // course's first plan a file known to hold only facts about the course (a syllabus) is listed apart too: it sets the topics and
  // their order, and nothing is written from it.
  const first = soFar === undefined;
  const { facts, rest } = first ? splitFacts(pages) : { facts: [], rest: pages };
  const { course, gap } = splitByRole(rest);
  if (course.length > 0 || gap.length === 0) {
    lines.push("", soFar === undefined ? "Their pages (the only sources you read):" : "The new pages (read these):");
    lines.push(...(course.length === 0 ? ["(none: the learner gave no new pages)"] : ownPageLines(course)), "");
  }
  lines.push(...gapLines(gap, soFar === undefined ? "plan" : "add", soFar === undefined ? "Their gap files (extra reading; read them after the pages above):" : "The new gap files (read these after any new pages):"));
  // Only a refine's request may need the other pages; pages added later are read on their own.
  if (soFar !== undefined && refine && (input.otherPages ?? []).length > 0) {
    lines.push("The learner's other pages (the course was planned from these; name them only for a concept the request asks for that they teach and the course does not have):");
    lines.push(...ownPageLines(input.otherPages ?? []), "");
  }
  lines.push(...factsLines(facts));
  lines.push(...folderLines([...pages, ...(input.otherPages ?? [])]), ...pictureLines([...pages, ...(input.otherPages ?? [])], "planner"));
  if (first) lines.push(...sortingLines(input.sortFiles ?? [], input.sortRoles));
  if (first && (facts.length > 0 || (input.sortFiles ?? []).length > 0)) lines.push(factsRule(false), "");
  if (size.max < MAX_CONCEPTS) {
    lines.push(`THIS IS A SMALL TEST RUN. The pages are short: plan at most ${size.max} concepts (join closely related ideas), and offer at most two recommended additions. Keep the plan short but complete in every field.`, "");
  }
  if (soFar !== undefined) {
    lines.push("The concepts the course already has, under its sections (do not plan these again; the key is what a prerequisite names):");
    lines.push(...soFarConceptLines(soFar));
    if (soFar.leftOut.length > 0) lines.push("", "The learner left these out earlier (do not offer them again):", ...soFar.leftOut.map((t) => `- ${t}`));
    lines.push("");
  }
  lines.push(...libraryLines(index, input.layout));
  return lines.join("\n");
}

/** What code checks in the plan of an imported course. */
export function importedCheckContext(input: Pick<ImportedInput, "subject" | "index" | "size" | "pages" | "soFar" | "otherPages">, sources: SourceStore): PlanCheckContext {
  return {
    subject: input.subject.code,
    ...libraryChecks(input.index, input.subject.code),
    sources,
    // A plan for pages added later may bring no concept at all.
    size: { min: input.soFar === undefined ? input.size.min : 0, max: input.size.max },
    pages: new Set([...input.pages, ...(input.otherPages ?? [])].map((p) => p.id)),
    ...(input.soFar === undefined ? {} : { taken: new Map(input.soFar.concepts.map((c) => [c.key, c.title])) }),
  };
}

function toolsFor(deps: ImportedDeps, subject: string) {
  // Only the learner's own pages: no web search, and no way to save a page from the web. The Library's notes can be read.
  return [...sourceTools({ store: deps.sources, subject, db: deps.call.db, reader: "planner", pagesOnly: true }), ...(deps.readNote === undefined ? [] : [deps.readNote])];
}

/** Repairs a plan of an imported course that the checks refused twice; null when code cannot make it pass. */
const repairWith = (ctx: PlanCheckContext) => (answer: CoursePlan) => {
  const fixed = repairedPlan(answer, ctx);
  return fixed === null ? null : { answer: fixed.plan, repairs: fixed.repairs };
};

/** Runs the planner for an imported course's own first plan. A plan the checks refused twice is repaired by code when it can be, without a new call. */
export async function runImportedPlanner(deps: ImportedDeps, input: ImportedInput): Promise<PlanCallResult<CoursePlan>> {
  const ctx = importedCheckContext(input, deps.sources);
  const result = await runModelCall(deps.call, {
    job: "course_planner",
    system: SYSTEM,
    prompt: importedPrompt(input),
    shape: defineShape({
      name: "give_course_plan",
      description: "Give the finished plan: the concepts the user's pages teach in sections in teaching order, and any recommended additions.",
      schema: importedPlanSchema,
      extraChecks: (out) => planProblems(importedPlanOf(out), ctx),
    }),
    tools: toolsFor(deps, input.subject.code),
  });
  return settle(mapAnswer(result, importedPlanOf), repairWith(ctx));
}

/** Runs the planner for the pages added to an imported course later (`input.soFar` must be set). */
export async function runMorePlanner(deps: ImportedDeps, input: ImportedInput): Promise<PlanCallResult<CoursePlan>> {
  const ctx = importedCheckContext(input, deps.sources);
  const result = await runModelCall(deps.call, {
    job: "course_planner",
    system: MORE_SYSTEM,
    prompt: importedPrompt(input),
    shape: defineShape({
      name: "give_new_concepts",
      description: "Give what the new pages bring: the new concepts in sections in teaching order, and any recommended additions. Empty if they bring nothing new.",
      schema: moreConceptsSchema,
      extraChecks: (out) => planProblems(importedPlanOf({ ...out, forwardLinks: [] }), ctx),
    }),
    tools: toolsFor(deps, input.subject.code),
  });
  return settle(mapAnswer(result, (out) => importedPlanOf({ ...out, forwardLinks: [] })), repairWith(ctx));
}

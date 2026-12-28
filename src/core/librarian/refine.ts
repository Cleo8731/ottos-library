// Refining a plan (M28.1, M27): the user gives more input after the plan is made, in their
// words, in new files, or both, and the planner works it into the plan. It is a mode of the
// planners (planner.ts for a Taught course, imported.ts for one made from the user's pages),
// with the same rules, tools and checks, and it runs in one of two ways:
//
// - "change", before the course's yes (or before the yes of a plan for later concepts): the
//   planner gets the current plan with the user's edits and returns the whole refined plan. It
//   may add, merge, reorder, change a depth or drop a concept, when the input calls for it.
// - "add", after the course's yes: notes are written or being written, so the planner may only
//   plan new concepts, which come back as a plan for later concepts and wait for a yes of their
//   own (the flow of "pages added later", runMorePlanner in imported.ts, and `runTaughtMore` here).
//
// Code does what it can do reliably: it carries the user's earlier edits to the concepts that
// remain, finds what the refine added, changed and dropped by comparing concept keys, and keeps
// the sifting of the earlier files (the planner sifts only the new files).
import { mapAnswer, runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { copyKey } from "../../shared/locate-quote.ts";
import * as z from "zod/v4";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { folderLines, ownPageLines, pictureLines, splitByRole, type OwnPage } from "../sources/own-pages.ts";
import type { PageDeps } from "../sources/page.ts";
import type { SourceStore } from "../sources/store.ts";
import { sourceTools } from "../sources/tools.ts";
import { studyDayOf } from "../study-day.ts";
import type { CoursePlan, PlanAddition, PlanConcept, PlanEdits, PlanImprovement, PlanRepairs, RefineMarks } from "../../shared/courses.ts";
import { gapChecks, gapLines, IMPROVE_RULE, type GapSetting } from "./gap-material.ts";
import { LATER_MATERIAL_RULE, PLACING_RULE, SHARED_RULES, soFarConceptLines, type CourseSoFar } from "./imported.ts";
import { additionsOf, improvesField, importedPlanOf, importedPlanSchema, libraryChecks, planProblems, planRunawayProblems, planSchema, taughtMoreSchema, conceptsOf, withDepthChoice, type PlanCheckContext } from "./plan.ts";
import type { AppTool } from "../calls/app-tools.ts";
import { CONCEPT_RULES, GOALS_RULE } from "./concept-rules.ts";
import { MOVES_RULES, libraryLines } from "./library-index.ts";
import { PATTERN_RULE, SECTIONS_RULE, type LibraryIndexEntry } from "./planner.ts";
import { RepairLog, repairPlan, repairedPlan, settle, type PlanCallResult } from "./repair.ts";
import { SIFTING_RULES, wantsLines } from "./sifting.ts";

/** The note reader a refine's planner is given, when there is one. */
const readNoteTools = (deps: { readNote?: AppTool }): AppTool[] => (deps.readNote === undefined ? [] : [deps.readNote]);

export interface RefineDeps {
  call: CallDeps;
  sources: SourceStore;
  /** The web, for a Taught course's planner; a course made from the user's pages never reaches it. */
  page?: PageDeps;
  /** The read-only tool that returns a Library note in full (library-index.ts). */
  readNote?: AppTool;
}

/** The plan a refine starts from: the plan as the planner made it, and the user's edits to it so far. */
export interface CurrentPlan {
  plan: CoursePlan;
  edits: PlanEdits;
}

export interface RefineInput {
  learner: LearnerContext;
  subject: LearnerSubject;
  index: LibraryIndexEntry[];
  /** The courses' chapters and sections, with their notes (`libraryLayout`); empty or absent while no course has a plan. */
  layout?: string;
  /** The user's words; empty when they only gave files. */
  text: string;
  /** The files given with this refine: read first, and sifted. */
  newPages: readonly OwnPage[];
  /** The subject's earlier files, which the plan was already made from. */
  otherPages: readonly OwnPage[];
  current: CurrentPlan;
  /** Set when the plan being refined is itself a plan for later concepts: what the course already has. */
  soFar?: CourseSoFar;
  /** The most concepts the refined plan may have: only a guard against a runaway answer (MAX_CONCEPTS), or a development run's small size. */
  maxConcepts: number;
  /** A development run's small size: the planner is told to add only a few concepts. */
  tiny?: boolean;
}

/** What a "change" refine gives back. `plan` has only what is new in `references`, `padding` and `unsure`; the earlier ones are kept by code. */
export interface RefineAnswer {
  plan: CoursePlan;
  /** One line to the user on what the planner did with their input. */
  whatChanged: string;
  /** The keys of concepts the user had dropped that their words ask for back. */
  putBack: string[];
  /** A plan for later concepts: what the new extra reading adds to the notes the course has. */
  improves?: PlanImprovement[];
}

// ---- What the planner is told ---------------------------------------------------------------

const CHANGE_RULES = `How you refine:
- Start from the current plan and keep it as it is, except where the learner's input calls for a change. Fill gaps in it from the new files; add the concepts the input calls for; merge concepts the input says overlap; reorder or remove a concept only when the learner's words ask for it, or new course files (never gap files) clearly make it right. Change a depth when the learner's words ask for it; an exercise in a new file is not a reason by itself.
- A concept the plan already has is never planned twice. When a new file also teaches a concept the plan has, give the concept the new passage as well (add it to its passages) and keep the concept. Never add a second concept for the same idea, even under another name.
- Copy every concept you do not change exactly as it is in the current plan: the same key, title, idea, terms, kind, key insight, depth, depth reason, prerequisites, parent idea, existing note, needs, whyHere, splitFrom and passages. For a reuse missing needs, supply it after checking the note. The app marks each concept you change, so rewording one for no reason marks it falsely.
- A concept you change keeps its key. When you merge two, keep one of their keys. A new concept gets a new key, never the key of a concept you removed. Everything that names a removed concept (a prerequisite, a parent idea, a forward link) must be fixed.
- A concept with "droppedByLearner": true was dropped by the learner. Keep it in the plan, exactly as it is. Only if the learner's words clearly ask for it back, put its key in putBack.
- A depth the learner chose is already in the plan: do not argue with it.
- Keep the sections in teaching order, and put each new concept where it belongs in the order, not at the end by default.
- Keep the plan's sections and chapters as they are, each section with the same title and the same "chapter", unless the learner's input asks for another arrangement or what you add needs one.
- "summary" describes the plan as it now stands. "whatChanged" is one or two plain sentences to the learner, as "you": what you did with their input (what you added or filled in from their files, what you merged, changed or removed, and what you left alone because the plan already had it).`;

const ADD_RULES = `How you add:
- The notes of the course are written or being written, so you never change or remove a concept. You only add new ones, which join after the course's concepts, and name what gap files add to the notes there are ("improves"), when the request lists gap files.
- Plan a concept only when the learner's request or the new files call for it and the course does not have it yet. The request lists what the course has. ${LATER_MATERIAL_RULE}
- Give a new concept a key the course does not use.
- If the input brings nothing the course lacks, say so in the summary and leave the sections empty. That is a good answer, not a failure.`;

/** The concept as the planner reads it in the current plan: the plan's fields, with the learner's depth choice applied. */
function conceptJson(planned: PlanConcept, edits: PlanEdits, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const c = withDepthChoice(planned, edits);
  return {
    key: c.key,
    title: c.title,
    idea: c.idea,
    terms: c.terms,
    kind: c.kind,
    ...(c.keyInsight === undefined ? {} : { keyInsight: c.keyInsight }),
    depth: c.depth,
    depthReason: c.depthReason,
    prerequisites: c.prerequisites,
    kindOf: c.kindOf,
    existingNote: c.existingNote,
    needs: c.needs ?? null,
    passages: c.passages,
    whyHere: c.whyHere ?? null,
    splitFrom: c.splitFrom ?? null,
    ...extra,
  };
}

/** The current plan as the planner reads it (JSON): the sections, the recommended additions, and the forward links. */
export function currentPlanJson({ plan, edits }: CurrentPlan): string {
  const dropped = new Set(edits.dropped);
  return JSON.stringify(
    {
      summary: plan.summary,
      sections: plan.sections.map((s) => ({ title: s.title, chapter: s.chapter ?? null, concepts: s.concepts.map((c) => conceptJson(c, edits, dropped.has(c.key) ? { droppedByLearner: true } : {})) })),
      ...(plan.additions === undefined || plan.additions.length === 0
        ? {}
        : { additions: plan.additions.map((a) => conceptJson(a, edits, { reason: a.reason, section: a.section ?? null, learnerTicked: edits.added.includes(a.key) })) }),
      forwardLinks: plan.forwardLinks,
    },
    null,
    1,
  );
}

/** What the learner gave a refine, as prompt lines: their words, the new files by role (gap files come with their rule), and the earlier files. */
function requestLines(input: Pick<RefineInput, "learner" | "subject" | "text" | "newPages" | "otherPages" | "index">, otherNote: string, setting: Exclude<GapSetting, "plan">): string[] {
  const asked = input.text.trim();
  const lines: string[] = [];
  lines.push("The learner, in their own words (About me):");
  lines.push(input.learner.aboutMe.trim() === "" ? "(They wrote nothing; assume an adult who is new to this subject.)" : input.learner.aboutMe.trim());
  lines.push("", ...wantsLines(input.subject));
  lines.push("", "What the learner asked for, in their own words:", asked === "" ? "(They wrote nothing: they only gave new files.)" : asked);
  lines.push("");
  const fresh = splitByRole(input.newPages);
  if (fresh.course.length > 0 || fresh.gap.length === 0) {
    lines.push("The new files (read these in full, first):", ...(fresh.course.length === 0 ? ["(none: the learner gave no new files)"] : ownPageLines(fresh.course)), "");
  }
  lines.push(...gapLines(fresh.gap, setting, "The new gap files (read these in full, first):"));
  const earlier = splitByRole(input.otherPages);
  if (earlier.course.length > 0) lines.push(otherNote, ...ownPageLines(earlier.course), "");
  if (earlier.gap.length > 0) lines.push("The learner's earlier gap files (they only fill gaps; the plan is not made around them):", ...ownPageLines(earlier.gap), "");
  lines.push(...folderLines([...fresh.course, ...earlier.course]), ...pictureLines([...input.newPages, ...input.otherPages], "planner"));
  return lines;
}

const soFarLines = (soFar: CourseSoFar): string[] => [
  "The concepts the course already has, under its sections (written or waiting to be written; the key is what a prerequisite names):",
  ...soFarConceptLines(soFar),
  ...(soFar.leftOut.length === 0 ? [] : ["", "The learner left these out earlier (do not offer them again unless their request asks for them):", ...soFar.leftOut.map((t) => `- ${t}`)]),
  "",
];

/** The request for a "change" refine. */
export function refinePrompt(input: RefineInput): string {
  const { subject } = input;
  const imported = subject.mode === "course";
  const lines: string[] = [];
  lines.push(`Refine the ${subject.name} course plan (subject code ${subject.code}). The learner has not said yes to it yet.`, "");
  lines.push(
    ...requestLines(
      input,
      imported
        ? "The learner's earlier pages (the plan was made from these; name a passage of one only for a concept the request asks for or one of them teaches):"
        : "The learner's earlier files (the plan was made from these, and from the web):",
      "refine",
    ),
  );
  if (input.tiny === true) {
    lines.push(`THIS IS A SMALL TEST RUN. The plan may have up to ${input.maxConcepts} concepts after your refine (it has ${conceptsOf(input.current.plan).length} now): add only the few concepts the input needs. Keep the plan short but complete in every field.`, "");
  }
  if (input.soFar !== undefined) {
    lines.push("This plan is for later concepts, which join a course that is already approved.", LATER_MATERIAL_RULE, PLACING_RULE);
    if (input.newPages.some((p) => p.forGaps)) lines.push(IMPROVE_RULE);
    lines.push("", ...soFarLines(input.soFar));
  }
  lines.push(...libraryLines(input.index, input.layout), "");
  lines.push("The current plan, with the learner's own changes to it applied (JSON):", currentPlanJson(input.current));
  return lines.join("\n");
}

function systemChange(imported: boolean, newFiles: boolean): string {
  const intro = imported
    ? "You are the course planner of a personal study app. The learner's course is made from their own pages, not from a plan you make up, and its plan has not been approved yet. They have given more input to refine it: a written request, new pages, or both. You return the whole refined plan. You have no web access; the pages are all you read."
    : "You are the course planner of a personal study app. A learner has a plan for one course, and has not approved it yet. They have given more input to refine it: a written request, new files, or both. You return the whole refined plan.";
  const how = imported
    ? `How you work:
1. Read the learner's request with care. Then read every new page in full: search_sources finds passages, and read_source reads a page from a place on, a few thousand characters at a time (it tells you where to continue). Their earlier pages are listed too: look in them only where the request or the comparison needs it.
2. Compare what the pages and the request teach with the current plan, and refine it.
3. Give the refined plan by calling the output tool.`
    : `How you work:
1. Read the learner's request with care. If they gave new files, read each in full with search_sources and read_source: they are the learner's own material, so use their passages for every concept they cover, and use the web only for what they leave out. Files the request calls gap files are the exception: the request says how to use them.
2. Compare what the files and the request teach with the current plan, and refine it. You may use WebSearch and save_page, as the first planner did, for what you add; save only pages you need.
3. Give the refined plan by calling the output tool.`;
  const rest = imported ? `${SHARED_RULES.replace(/^How you plan:/, "How you plan the concepts and the gaps:")}` : `${GOALS_RULE}\n\n${CONCEPT_RULES}\n\n${SECTIONS_RULE}\n\n${PATTERN_RULE}\n\n${MOVES_RULES}`;
  const sifting = newFiles ? `\n\n${SIFTING_RULES}\n- In a refine, "padding" and "unsure" are only for the new files. Do not list passages of the earlier files; the app keeps what was found in them. An unsure passage names a concept of your refined plan.` : "";
  return `${intro}\n\n${how}\n\n${CHANGE_RULES}\n\n${rest}${sifting}`;
}

// ---- The answer's shape ---------------------------------------------------------------------

const whatChanged = prose.min(10).describe('One or two plain sentences to the learner, as "you": what you did with their input (added, filled in, merged, changed, removed, or left alone because the plan already had it).');
const putBack = z.array(z.string()).describe("The keys of concepts the learner dropped that their words clearly ask for back. Usually empty.");

export const refinedTaughtSchema = z.object({
  summary: planSchema.shape.summary,
  whatChanged,
  sections: planSchema.shape.sections,
  forwardLinks: planSchema.shape.forwardLinks,
  additions: planSchema.shape.additions,
  putBack,
  newReferences: z.array(z.object({ title: prose.min(2), url: z.string().min(8) })).describe("Syllabi or contents pages you used for this refine that the plan did not list before. Usually empty."),
  padding: planSchema.shape.padding,
  unsure: planSchema.shape.unsure,
});

export const refinedImportedSchema = z.object({
  summary: importedPlanSchema.shape.summary,
  whatChanged,
  sections: importedPlanSchema.shape.sections,
  forwardLinks: importedPlanSchema.shape.forwardLinks,
  additions: importedPlanSchema.shape.additions,
  putBack,
  padding: importedPlanSchema.shape.padding,
  unsure: importedPlanSchema.shape.unsure,
});

/** The same answers for a refine of a plan for later concepts: the course has notes that new extra reading may add to. */
const laterTaughtSchema = refinedTaughtSchema.extend({ improves: improvesField });
const laterImportedSchema = refinedImportedSchema.extend({ improves: improvesField });

type RefinedTaught = z.infer<typeof laterTaughtSchema>;
type RefinedImported = z.infer<typeof laterImportedSchema>;

/** What code checks in a refined plan: the planners' own checks, and that a "new" concept is not an old one under another key. */
function checkContext(input: RefineInput, sources: SourceStore): PlanCheckContext {
  const imported = input.subject.mode === "course";
  return {
    subject: input.subject.code,
    ...libraryChecks(input.index, input.subject.code),
    sources,
    size: { min: 1, max: input.maxConcepts },
    // A plan made before extra reading only suggested may hold concepts that only it teaches: they stay.
    ...gapChecks([...input.newPages, ...input.otherPages]),
    gapsMayAdd: true,
    ...(imported ? { pages: new Set([...input.newPages, ...input.otherPages].map((p) => p.id)) } : {}),
    ...(input.soFar === undefined ? {} : { taken: new Map(input.soFar.concepts.map((c) => [c.key, c.title])) }),
  };
}

const norm = (s: string): string => copyKey(s).toLowerCase();

/** What is wrong with a refined plan beyond the planner's own checks, one plain sentence each. */
function refineProblems(answer: RefineAnswer, input: RefineInput, log?: RepairLog): string[] {
  const problems: string[] = [];
  const old = [...conceptsOf(input.current.plan), ...(input.current.plan.additions ?? [])];
  const oldKeys = new Set(old.map((c) => c.key));
  const oldTitles = new Map(old.map((c) => [norm(c.title), c.key]));
  for (const c of [...conceptsOf(answer.plan), ...(answer.plan.additions ?? [])]) {
    const same = oldTitles.get(norm(c.title));
    if (oldKeys.has(c.key) || same === undefined) continue;
    if (log) log.say("title_of_the_plan", `"${c.title}" has the title of an earlier concept in this plan. It remains a separate concept.`, c.key);
    else problems.push(`The new concept "${c.key}" has the title of the plan's concept "${same}". Keep the key "${same}" for the same idea. Give different ideas distinct titles and main terms.`);
  }
  const droppedKeys = new Set(input.current.edits.dropped);
  for (const k of answer.putBack) if (!droppedKeys.has(k)) problems.push(`putBack names "${k}", which the learner did not drop.`);
  return problems;
}

/** The answer's plan, and the pieces the planner does not repeat. */
function answerOf(out: RefinedTaught | RefinedImported): RefineAnswer {
  const plan: CoursePlan =
    "newReferences" in out
      ? {
          summary: out.summary,
          references: out.newReferences,
          sections: out.sections,
          forwardLinks: out.forwardLinks,
          ...(out.additions === undefined ? {} : { additions: additionsOf(out.additions) }),
          padding: out.padding ?? [],
          unsure: out.unsure ?? [],
          ...(out.improves === undefined ? {} : { improves: out.improves }),
        }
      : importedPlanOf(out);
  return { plan, whatChanged: out.whatChanged, putBack: out.putBack, ...(plan.improves === undefined ? {} : { improves: plan.improves }) };
}

/** Keep new keys distinct after a refused rewrite. A matching title alone cannot tell us which edits belong to a concept. */
function repairedRefine(answer: RefineAnswer, input: RefineInput, ctx: PlanCheckContext): { answer: RefineAnswer; repairs: PlanRepairs } | null {
  const log = new RepairLog();
  const repaired = repairPlan(answer.plan, ctx, log);
  if (repaired === null) return null;
  const dropped = new Set(input.current.edits.dropped);
  const putBack = answer.putBack.filter((k) => dropped.has(k));
  if (putBack.length < answer.putBack.length) log.say("put_back_ignored", "The refine asked to put back a concept you had not dropped. The app ignored that.");
  const fixed: RefineAnswer = { ...answer, plan: repaired, putBack, ...(repaired.improves === undefined ? {} : { improves: repaired.improves }) };
  return refineProblems(fixed, input, log).length === 0 ? { answer: fixed, repairs: log.repairs(repaired) } : null;
}

/** Runs the planner for a "change" refine: before the yes of the course's plan or of a plan for later concepts. A refined plan the checks refused twice is repaired by code when it can be, without a new call. */
export async function runRefine(deps: RefineDeps, input: RefineInput): Promise<PlanCallResult<RefineAnswer>> {
  const imported = input.subject.mode === "course";
  const ctx = checkContext(input, deps.sources);
  let tries = 0;
  const check = (out: RefinedTaught | RefinedImported): string[] => {
    const answer = answerOf(out);
    // The plan's own parts get their runaway guards inside planProblems; the refine's own fields get theirs here.
    const own = { whatChanged: out.whatChanged, putBack: out.putBack, ...("newReferences" in out ? { newReferences: out.newReferences } : {}) };
    // A Taught plan's rewrite after a refusal is lenient about a passage whose page was never saved (as the first plan's is).
    return [...planProblems(answer.plan, ctx, !imported && ++tries > 1), ...refineProblems(answer, input), ...planRunawayProblems(own)];
  };
  const common = { job: "course_planner" as const, system: systemChange(imported, input.newPages.length > 0), prompt: refinePrompt(input) };
  const description = "Give the refined plan: all its sections in teaching order, the forward links, what you did, and the keys of any dropped concept the learner asks back.";
  const result = imported
    ? await runModelCall(deps.call, { ...common, shape: defineShape({ name: "give_refined_plan", description, schema: input.soFar === undefined ? refinedImportedSchema : laterImportedSchema, extraChecks: check }), tools: [...sourceTools({ store: deps.sources, subject: input.subject.code, db: deps.call.db, reader: "planner", pagesOnly: true }), ...readNoteTools(deps)] })
    : await runModelCall(deps.call, {
        ...common,
        shape: defineShape({ name: "give_refined_plan", description, schema: input.soFar === undefined ? refinedTaughtSchema : laterTaughtSchema, extraChecks: check }),
        webSearch: true,
        tools: [...sourceTools({ store: deps.sources, subject: input.subject.code, db: deps.call.db, reader: "planner", ...(deps.page === undefined ? {} : { page: deps.page }) }), ...readNoteTools(deps)],
      });
  return settle(mapAnswer(result as CallResult<RefinedTaught | RefinedImported>, answerOf), (answer) => repairedRefine(answer, input, ctx));
}

// ---- A refine after the yes: new concepts for a Taught course ------------------------------

export interface TaughtMoreInput {
  learner: LearnerContext;
  subject: LearnerSubject;
  index: LibraryIndexEntry[];
  /** The courses' chapters and sections, with their notes (`libraryLayout`); empty or absent while no course has a plan. */
  layout?: string;
  text: string;
  newPages: readonly OwnPage[];
  otherPages: readonly OwnPage[];
  soFar: CourseSoFar;
  /** The most new concepts: only a guard against a runaway answer (MAX_CONCEPTS), or a development run's small size. */
  maxConcepts: number;
  tiny?: boolean;
}

function systemAdd(newFiles: boolean): string {
  return `You are the course planner of a personal study app. A learner's course has been approved, and its notes are written or being written. They have given more input to extend it: a written request, new files, or both. You plan only the new concepts that join the course after the ones it has.

How you work:
1. Read the learner's request with care. If they gave new files, read each in full with search_sources and read_source: they are the learner's own material, so use their passages for every concept they cover, and use the web only for what they leave out. Files the request calls gap files are the exception: the request says how to use them.
2. Plan only the new concepts the request or the files call for. You may use WebSearch and save_page, as the first planner did, to find and save the pages a new concept's note is written from. Every new concept names saved passages, a suggestion from a gap file too.
3. Give the result by calling the output tool.

${ADD_RULES}

${PLACING_RULE}

${GOALS_RULE}

${CONCEPT_RULES}

${SECTIONS_RULE}

${PATTERN_RULE}

${MOVES_RULES}${newFiles ? `\n\n${SIFTING_RULES}\n- Here "padding" and "unsure" are only for the new files, and an unsure passage names one of the new concepts.` : ""}`;
}

/** The request for a Taught course's refine after the yes. */
export function taughtMorePrompt(input: TaughtMoreInput): string {
  const lines: string[] = [];
  lines.push(`Extend the ${input.subject.name} course (subject code ${input.subject.code}) with new concepts.`, "");
  lines.push(...requestLines(input, "The learner's earlier files (the course was planned from these, and from the web):", "add"));
  if (input.tiny === true) lines.push(`THIS IS A SMALL TEST RUN. Plan at most ${input.maxConcepts} new concepts, only the few the input needs. Keep the plan short but complete in every field.`, "");
  lines.push(...soFarLines(input.soFar), ...libraryLines(input.index, input.layout));
  return lines.join("\n");
}

/** Runs the planner for the new concepts a Taught course gets from a refine after its yes. */
export async function runTaughtMore(deps: RefineDeps, input: TaughtMoreInput): Promise<PlanCallResult<CoursePlan>> {
  const ctx: PlanCheckContext = {
    subject: input.subject.code,
    ...libraryChecks(input.index, input.subject.code),
    sources: deps.sources,
    size: { min: 0, max: input.maxConcepts },
    ...gapChecks([...input.newPages, ...input.otherPages], input.text),
    taken: new Map(input.soFar.concepts.map((c) => [c.key, c.title])),
  };
  let tries = 0;
  const planOf = (out: z.infer<typeof taughtMoreSchema>): CoursePlan => importedPlanOf({ ...out, forwardLinks: [], additions: out.additions ?? [] });
  const result = await runModelCall(deps.call, {
    job: "course_planner",
    system: systemAdd(input.newPages.length > 0),
    prompt: taughtMorePrompt(input),
    shape: defineShape({
      name: "give_new_concepts",
      description: "Give the new concepts the learner's input calls for, in sections in teaching order. Empty if it brings nothing the course lacks.",
      schema: taughtMoreSchema,
      extraChecks: (out) => planProblems(planOf(out), ctx, ++tries > 1),
    }),
    webSearch: true,
    tools: [...sourceTools({ store: deps.sources, subject: input.subject.code, db: deps.call.db, reader: "planner", ...(deps.page === undefined ? {} : { page: deps.page }) }), ...readNoteTools(deps)],
  });
  return settle(mapAnswer(result, planOf), (answer) => {
    const fixed = repairedPlan(answer, ctx);
    return fixed === null ? null : { answer: fixed.plan, repairs: fixed.repairs };
  });
}

// ---- Putting a refined plan in place: the edits that stay, and the marks ---------------------

const entries = (plan: CoursePlan): PlanConcept[] => [...conceptsOf(plan), ...(plan.additions ?? [])];

/** The plan after a refine: the planner's concepts, with the earlier references, padding and unsure passages kept (an unsure passage whose concept is gone is not asked about). */
export function mergedPlan(old: CoursePlan, answer: CoursePlan): CoursePlan {
  const keys = new Set(entries(answer).map((c) => c.key));
  const keptUnsure = (old.unsure ?? []).filter((u) => keys.has(u.concept));
  const used = new Set(keptUnsure.map((u) => u.key));
  const newUnsure = (answer.unsure ?? []).map((u) => {
    let key = u.key;
    for (let n = 2; used.has(key); n++) key = `${u.key}-${n}`;
    used.add(key);
    return key === u.key ? u : { ...u, key };
  });
  const urls = new Set(old.references.map((r) => r.url));
  const passageId = (p: { source: string; startsWith: string }): string => `${p.source}|${copyKey(p.startsWith)}`;
  const seen = new Set((old.padding ?? []).map(passageId));
  return {
    summary: answer.summary,
    references: [...old.references, ...answer.references.filter((r) => !urls.has(r.url))],
    sections: answer.sections,
    forwardLinks: answer.forwardLinks,
    ...(old.additions === undefined && answer.additions === undefined ? {} : { additions: answer.additions ?? [] }),
    padding: [...(old.padding ?? []), ...(answer.padding ?? []).filter((p) => !seen.has(passageId(p)))],
    unsure: [...keptUnsure, ...newUnsure],
  };
}

/**
 * The user's edits after a refine: kept for every concept that remains. A concept the user
 * dropped stays dropped unless the planner was told by their words to put it back; a ticked
 * recommended addition stays ticked, and an unsure passage stays as the user set it, while they are in the plan.
 */
export function carriedEdits(edits: PlanEdits, plan: CoursePlan, putBack: readonly string[], previous?: CoursePlan): PlanEdits {
  const concepts = new Set(conceptsOf(plan).map((c) => c.key));
  const all = new Set(entries(plan).map((c) => c.key));
  const additions = new Set((plan.additions ?? []).map((a) => a.key));
  const unsure = new Set((plan.unsure ?? []).map((u) => u.key));
  // A "Studied before" tick the user set stays while the refined plan still has a section of that title.
  const titles = new Map(plan.sections.map((s) => [copyKey(s.title), s.title]));
  const studied: Record<string, boolean> = {};
  for (const [title, choice] of Object.entries(edits.studied ?? {})) {
    const kept = titles.get(copyKey(title));
    if (kept !== undefined) studied[kept] = choice;
  }
  // So does a tick on one concept, while the refined plan still has that concept.
  const studiedConcepts = Object.fromEntries(Object.entries(edits.studiedConcepts ?? {}).filter(([key]) => concepts.has(key)));
  // A section may have been renamed or reorganised. Carry its user's choice to the concepts that moved.
  const sectionOf = new Map(plan.sections.flatMap((s) => s.concepts.map((c) => [c.key, s.title] as const)));
  for (const section of previous?.sections ?? []) {
    const choice = edits.studied?.[section.title];
    if (choice === undefined) continue;
    for (const c of section.concepts) {
      if (concepts.has(c.key) && sectionOf.get(c.key) !== titles.get(copyKey(section.title))) studiedConcepts[c.key] ??= choice;
    }
  }
  return {
    depth: Object.fromEntries(Object.entries(edits.depth).filter(([key]) => all.has(key))),
    dropped: edits.dropped.filter((k) => concepts.has(k) && !putBack.includes(k)),
    added: edits.added.filter((k) => additions.has(k)),
    taught: edits.taught.filter((k) => unsure.has(k)),
    ...(edits.leftOut === undefined ? {} : { leftOut: edits.leftOut.filter((k) => unsure.has(k)) }),
    ...(Object.keys(studied).length === 0 ? {} : { studied }),
    ...(Object.keys(studiedConcepts).length === 0 ? {} : { studiedConcepts }),
  };
}

/** The parts of a concept a refine can change, as one string: depth is the one the user sees (their own choice wins). */
function fingerprint(c: PlanConcept, edits: PlanEdits): string {
  return JSON.stringify([
    norm(c.title),
    norm(c.idea),
    c.kind,
    c.keyInsight === undefined ? "" : norm(c.keyInsight),
    edits.depth[c.key] ?? c.depth,
    [...c.prerequisites].sort(),
    c.kindOf,
    c.existingNote,
    norm(c.needs ?? ""),
    c.terms.map(norm),
    c.passages.map((p) => `${p.source}|${norm(p.startsWith)}`).sort(),
    "reason" in c ? norm((c as PlanAddition).reason) : "",
  ]);
}

/**
 * What a refine did, found by comparing the plan before it (with the user's edits) and after:
 * a concept whose key is new was added; one whose key stays but whose parts differ was changed;
 * one that is gone was dropped, and is named by its title (a concept the user had dropped
 * already, and a recommended addition they had not ticked, are not mentioned).
 */
export function refineMarks(before: CurrentPlan, after: CoursePlan, summary: string): RefineMarks {
  const old = new Map(entries(before.plan).map((c) => [c.key, c]));
  const added: string[] = [];
  const changed: string[] = [];
  for (const c of entries(after)) {
    const was = old.get(c.key);
    if (was === undefined) added.push(c.key);
    else if (fingerprint(was, before.edits) !== fingerprint(c, before.edits)) changed.push(c.key);
  }
  const kept = new Set(entries(after).map((c) => c.key));
  const additions = new Set((before.plan.additions ?? []).map((a) => a.key));
  const dropped = [...old.values()]
    .filter((c) => !kept.has(c.key) && !before.edits.dropped.includes(c.key) && (!additions.has(c.key) || before.edits.added.includes(c.key)))
    .map((c) => c.title);
  return { added, changed, dropped, summary };
}

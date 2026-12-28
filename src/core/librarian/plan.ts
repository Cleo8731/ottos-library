// The course plan's output shape (M28) and the checks code runs on it. The checks sit in
// the shape's extra check, so a plan that fails goes back to the planner inside the same
// call, once (R23), before anything reads it.
import * as z from "zod/v4";
import { defineShape, prose } from "../calls/output-shape.ts";
import { plannedFilesField } from "../materials/sort.ts";
import type { SourceStore } from "../sources/store.ts";
import { DEPTHS, type CoursePlan, type PlanAddition, type PlanConcept, type PlanEdits } from "../../shared/courses.ts";
import { copyKey } from "../../shared/locate-quote.ts";
import { NOTE_ID_PATTERN } from "../../shared/notes.ts";
import { dependenciesOf } from "./ahead.ts";

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The most concepts a plan may have, for a Taught course, an imported one and a refine alike: only a
 * guard against a runaway answer, never a target. The size of a course is the whole course the learner
 * asked for (a Taught course), or whatever their pages hold (an imported one); no date and no wish to
 * know it well makes it smaller, and the learner drops what they do not want on the yes page. The largest real case measured: 202
 * concepts from 42 pages (2026-11-26). A plan over the guard is not thrown away: it is kept whole and shown, with a line
 * saying so (repair.ts).
 */
export const MAX_CONCEPTS = 1000;

/**
 * Guards against a runaway answer, never sizes for a plan (the user, 2026-11-30: the same
 * treatment as lessons, so none can read as a target). These shapes carry no maximum length or
 * count, so the planner is told no size; `planRunawayProblems` alone checks these, and the planner
 * meets one only when its answer is already broken. Each sits far above the largest real case in
 * the two plans of a real study record measured on 2026-11-30 (the larger had 202 concepts from 42
 * pages):
 * - Any one piece of text: 6,000 characters (the longest, a summary, was 1,251).
 * - Key terms of one concept: 20 (the most was 6; a written note's, 7).
 * - References: 50 (the most was 6), for a plan and a refine's new ones alike.
 * - Padding passages: 200 (the most was 14).
 * - Recommended additions: 100 (the most was 4).
 * The unsure passages and a concept's passages have no guard (the user, 2026-11-27).
 */
export const PLAN_TEXT_GUARD = 6000;
export const TERMS_GUARD = 20;
export const REFERENCES_GUARD = 50;
export const PADDING_GUARD = 200;
export const ADDITIONS_GUARD = 100;

/** The list fields with a runaway guard on their count, by field name. */
const COUNT_GUARDS: Readonly<Record<string, number>> = {
  terms: TERMS_GUARD,
  references: REFERENCES_GUARD,
  newReferences: REFERENCES_GUARD,
  padding: PADDING_GUARD,
  additions: ADDITIONS_GUARD,
};

/** The runaway guards above, anywhere in a planner's answer (a plan, or a refine's own fields): one plain sentence each. */
export function planRunawayProblems(value: unknown, path = ""): string[] {
  const problems: string[] = [];
  const walk = (v: unknown, at: string, field: string): void => {
    if (typeof v === "string") {
      if (v.length > PLAN_TEXT_GUARD) problems.push(`${at}: ${v.length} characters is far longer than any one piece of a plan needs (more than ${PLAN_TEXT_GUARD}); the answer looks broken.`);
    } else if (Array.isArray(v)) {
      const guard = COUNT_GUARDS[field];
      if (guard !== undefined && v.length > guard) problems.push(`${at}: ${v.length} entries is far more than any plan needs (more than ${guard}); the answer looks broken.`);
      v.forEach((x, i) => walk(x, `${at}.${i}`, field));
    } else if (v !== null && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) walk(x, at === "" ? k : `${at}.${k}`, k);
    }
  };
  walk(value, path, "");
  return problems;
}

const passageSchema = (sourceHint: string) =>
  z.object({
    source: z.string().describe(sourceHint),
    startsWith: prose.min(8).describe("The passage's first 6 to 12 words, copied from the saved text (search_sources and read_source show it), so the writer can find the passage."),
    about: prose.min(3).describe("What this passage gives the note, in a few words."),
  });

/**
 * What a concept's whyHere line is, as the planners are asked for it. The backfill of older plans (backfill-why-here.ts)
 * asks for it in the same words, so a backfilled line matches what a planner writes today.
 */
export const WHY_HERE_DESCRIPTION = `One sentence, to the learner, on why this idea matters in this course, as "you" ("You need it to read effect sizes in the papers this course uses."). Write it for every concept, including one that reuses a note: the note itself is general, and this line is where the course's own reason lives.`;
export const whyHereSchema = prose.min(8).describe(WHY_HERE_DESCRIPTION);

/** A concept of a plan. `sourceHint` says which saved sources a passage may name. */
const conceptSchemaFor = (sourceHint: string, passagesRule: string) =>
  z.object({
    key: z.string().regex(KEY, "a key is lowercase words joined by dashes, such as past-tense, cell-division or two-pointers").describe("The plan's own short name for the concept, such as past-tense, cell-division or two-pointers."),
    title: prose.min(2).describe("The note's title, as a learner would search for it."),
    idea: prose.min(10).describe("The single idea the note holds, true as written: one sentence, or two when its conditions need them. Notes are small, one idea each."),
    terms: z.array(prose.min(1)).min(1).describe("Key terms; the first is the main one, used everywhere."),
    kind: z.enum(["idea", "pattern"]).describe('"pattern" for a repeatable problem-solving or design pattern that has a key insight; "idea" for everything else.'),
    keyInsight: prose.optional().describe("For a pattern: the key insight, the one thing that makes the pattern work, in two sentences at most."),
    depth: z.enum(DEPTHS).describe("The suggested depth: Recognize (say what it is and tell it from look-alikes), Understand (explain how and why), Apply (use it on unseen problems). Reference only for what is only looked up."),
    depthReason: prose.min(8).describe("Why this depth, in one sentence: what the learner wants to do with the idea, from their goals and what they already know."),
    prerequisites: z.array(z.string()).describe("Concepts to study before this one: plan keys, or ids of notes the Library already has. Only what the learner could not learn this one without."),
    kindOf: z.string().nullable().describe("The parent idea this is a kind of (a plan key or an existing note id), or null."),
    existingNote: z.string().nullable().describe("The id of a note the Library already has for this same concept (nothing will be written), or null. Name it for a reused note too: the note is then part of this course, with its own depth and reason."),
    needs: prose.nullable().default(null).describe("When existingNote is set, give one or two sentences on what this course needs the learner to know or do from that note. The note must cover all of it. Null otherwise."),
    // No cap on a concept's passages (the user, 2026-11-27; the most in a real plan was 6).
    passages: z.array(passageSchema(sourceHint)).describe(passagesRule),
    whyHere: whyHereSchema,
    splitFrom: z
      .string()
      .nullable()
      .optional()
      .describe(
        "Only for a general concept that the Library already holds mixed into an older note, which is written for another course's specifics: the id of that older note. The app then writes this concept as a new general note and trims the older note to what the general note leaves out. Null or left out otherwise.",
      ),
  });

export const conceptSchema = conceptSchemaFor("The id of a source you saved with save_page, for example web-03.", "The saved passages the note should be written from. Required unless existingNote or splitFrom is set (a split concept is written from the older note and its sources).");

/**
 * The learner's own files, sifted (sifting.ts): what the planner judged padding, and what it was unsure about, each with what it recommends.
 * The padding has a runaway guard (`PADDING_GUARD`); the unsure passages have no limit (the user, 2026-11-27).
 */
const siftingSchemas = (pageHint: string) => ({
  padding: z
    .array(
      z.object({
        source: z.string().describe(pageHint),
        startsWith: prose.min(8).describe("The passage's first 6 to 12 words, copied from the file's text, so the writer can find it."),
        about: prose.min(3).describe("What kind of padding it is, in a few words (for example: course promotion, author bio, anecdote)."),
      }),
    )
    .optional()
    .describe("Passages of the learner's files that are clearly padding for this learner: promotion, credentials and bios, anecdotes, examples only there for the writing. The learner is not asked about these. Empty if none."),
  unsure: z
    .array(
      z.object({
        key: z.string().regex(KEY, "a key is lowercase words joined by dashes").describe("A short name for the passage, such as intro-story."),
        source: z.string().describe(pageHint),
        startsWith: prose.min(8).describe("The passage's first 6 to 12 words, copied from the file's text."),
        summary: prose.min(10).describe("A short quote or a summary of the passage, so the learner can see what it is."),
        teach: z.boolean().describe("Your recommendation: true to teach the passage, false to leave it out. The app ticks it that way, and the learner may change it."),
        reason: prose.min(10).describe('One sentence to the learner, in plain words, saying what you recommend and why ("Leave it out: the story is entertaining, but it does not show how the idea works.").'),
        concept: z.string().describe("The key of the concept in your plan whose note this passage would go into if the learner says yes. A passage that fits no concept of the plan is not worth asking about: leave it out."),
      }),
    )
    .optional()
    .describe("Passages you cannot tell are material or padding for this learner, each with what you recommend. Only passages you are really unsure about. The learner has the last word on each. Empty if none."),
});

const ownFileSifting = siftingSchemas("The id of one of the learner's own files, for example yours-02.");

/**
 * The planner's "Studied before" mark on a section (M27): its reason to the user, or null. The yes page shows it as a tick the user can
 * change; a ticked section's concepts start as known when their notes are written (studied.ts).
 */
export const studiedBeforeField = prose
  .min(10)
  .nullable()
  .optional()
  .describe(
    'Give this for every section. Whether the learner has studied this section before, judged from their own words (what they want from this course, and what they say about themselves): one sentence to them, as "you", saying why you think so ("You say you use this at work every week."), or null when nothing they said shows it.',
  );

/**
 * A section's chapter, in every planner's answer: only a name on the section (the plan is not nested), so a course may have no
 * chapters and a section may stand outside one. No number or size is asked of the planner (the user, 2026-12-12). An empty answer
 * counts as none (`tidySections`).
 */
export const chapterField = prose
  .nullable()
  .optional()
  .describe(
    "The chapter this section belongs to: the title of a larger part of the course that brings several sections together, in the same words for every section of that chapter. Null when the section stands outside a chapter, and for every section of a course that has no chapters.",
  );

/** One section of a planner's answer; `concept` is the kind of concept it holds. */
const sectionSchema = <C extends z.ZodType>(concept: C) => z.object({ title: prose.min(2), chapter: chapterField, concepts: z.array(concept).min(1), studiedBefore: studiedBeforeField });

/**
 * A concept the user ticks if they want it (a recommended addition): one the pages need but never teach, written from the web, or one
 * that only their extra reading teaches, written from there.
 */
const additionSchema = conceptSchema.omit({ existingNote: true, needs: true, splitFrom: true }).extend({
  passages: conceptSchema.shape.passages.optional().describe("Only for an idea that a gap file teaches: where it does. Left out for an idea that none of the learner's files teach."),
  reason: prose
    .min(10)
    .describe('One sentence to the user, in plain words, saying why their course needs it ("Your pages use the quadratic formula in every example but never explain it.") or what it would add ("Your textbook explains why this happens, which your lectures leave out."). Address them as "you"; never write "the learner".'),
  section: z.string().nullable().optional().describe("The section it joins if they take it: the title of one of this plan's sections, or of a section the course has, in the same words. Null when it fits none."),
});

/** The same list for a course planned from the web: such a planner fills every gap itself, so only extra reading brings suggestions. */
const suggestionsField = z
  .array(additionSchema)
  .optional()
  .describe("Only when the request lists gap files: the ideas that only they teach, as suggestions the learner may tick. When you refine a plan that has suggestions, give the ones that still stand too.");

/** What new extra reading adds to the notes the course has. Only a plan for later material has it: a first plan gives the passages to its concepts. */
export const improvesField = z
  .array(
    z.object({
      concept: z.string().describe("The key of a concept the course has, exactly as the request lists it."),
      passages: z.array(passageSchema("The id of a gap file, for example yours-02.")).min(1).describe("Where the gap file has it."),
      adds: prose
        .min(10)
        .describe('One sentence to the learner, in plain words: what the passage has that the note does not ("It explains why the rule has this exception, which your note only states."). Address them as "you"; never write "the learner" or "the user".'),
    }),
  )
  .optional()
  .describe("Only when the request lists gap files: the ideas the course has whose notes a gap file makes better, each once. Empty when there are none.");

export const planSchema = z.object({
  summary: prose.min(20).describe("What the course covers, how many concepts it has, and how you read the learner's goals, in plain words to the learner."),
  references: z.array(z.object({ title: prose.min(2), url: z.string().min(8) })).min(1).describe("The tables of contents and syllabi you used as references."),
  sections: z
    .array(sectionSchema(conceptSchema))
    .min(1)
    .describe("The sections in teaching order, each with its concepts in teaching order."),
  forwardLinks: z
    .array(z.object({ earlier: z.string(), later: z.string(), detail: prose.min(8) }))
    .describe('Each place where an earlier concept should deliberately set up a detail a later one needs: the earlier concept\'s key, the later concept\'s key, and the exact detail, example or notation. Empty if none.'),
  // Only when the learner gave this subject files of their own.
  additions: suggestionsField,
  padding: ownFileSifting.padding,
  unsure: ownFileSifting.unsure,
  files: plannedFilesField,
});

// ---- The plan of an imported course (M27) --------------------------------------------------

/** A concept the user's pages teach: it names the pages it comes from. */
const pageConceptSchema = conceptSchemaFor(
  "The id of one of the user's pages that the planner was given, for example yours-02. Name only those.",
  "Where in the user's pages this concept is taught: at least one passage, so the writer can write it from the pages first. For a reused note, where the pages teach the idea, when they do. Required unless existingNote or splitFrom is set.",
);

const pageSections = (min: number) =>
  z
    .array(sectionSchema(pageConceptSchema))
    .min(min)
    .describe("The concepts the user's pages teach, in sections, in teaching order: what builds on what, following the pages' own order where that works.");

const pageSifting = siftingSchemas("The id of one of the user's pages that the planner was given, for example yours-02. Name only those.");

const additionsField = z
  .array(additionSchema)
  .describe(
    "Recommended additions: whole concepts the pages assume or clearly need but never teach (a missing prerequisite, for example), and suggestions from gap files, when the request lists any. Of what the pages need: only major gaps; a term or a detail that the pages use without explaining is not an addition. Empty if none.",
  );

/** The plan of an imported course: the concepts the pages teach, the recommended additions, and any forward links. */
export const importedPlanSchema = z.object({
  summary: prose.min(20).describe("What the user's pages teach, how many concepts that makes, and how you read the user's goals, in plain words to the user."),
  sections: pageSections(1),
  forwardLinks: planSchema.shape.forwardLinks,
  additions: additionsField,
  ...pageSifting,
  files: plannedFilesField,
});

/** The plan for the concepts that pages added later bring. It may be empty: the pages may bring nothing new. */
export const moreConceptsSchema = z.object({
  summary: prose.min(10).describe("What the new pages bring that the course does not have yet, in plain words to the user; or that they bring nothing new."),
  sections: pageSections(0),
  additions: additionsField,
  improves: improvesField,
  ...pageSifting,
});

/** The plan for the concepts a refine adds to a planned (Taught) course: written from saved pages, so a concept names saved sources. It may be empty. */
export const taughtMoreSchema = z.object({
  summary: prose.min(10).describe("What the new concepts are and why the learner's input called for them, in plain words to the learner; or that the input brings nothing the course lacks."),
  sections: z
    .array(sectionSchema(conceptSchema))
    .describe("The new concepts, in sections in teaching order. Empty when the input brings nothing new."),
  additions: suggestionsField,
  improves: improvesField,
  padding: ownFileSifting.padding,
  unsure: ownFileSifting.unsure,
});

/** A recommended addition as a planner gives it. */
type SuggestedConcept = Omit<PlanAddition, "passages" | "existingNote" | "needs" | "splitFrom"> & { passages?: PlanAddition["passages"] | undefined };

/** The additions of a planner's answer as the plan keeps them: such a concept is always a new note. */
export const additionsOf = (additions: readonly SuggestedConcept[]): PlanAddition[] =>
  additions.map((a) => ({ ...a, passages: a.passages ?? [], existingNote: null, needs: null, splitFrom: null }));

interface ImportedOutput {
  summary: string;
  sections: CoursePlan["sections"];
  forwardLinks?: CoursePlan["forwardLinks"];
  additions: SuggestedConcept[];
  padding?: CoursePlan["padding"];
  unsure?: CoursePlan["unsure"];
  files?: CoursePlan["files"];
  improves?: CoursePlan["improves"];
}

/** The stored plan from an imported planner's answer: no web references. */
export function importedPlanOf(out: ImportedOutput): CoursePlan {
  return {
    summary: out.summary,
    references: [],
    sections: out.sections,
    forwardLinks: out.forwardLinks ?? [],
    additions: additionsOf(out.additions),
    padding: out.padding ?? [],
    unsure: out.unsure ?? [],
    ...(out.files === undefined ? {} : { files: out.files }),
    ...(out.improves === undefined ? {} : { improves: out.improves }),
  };
}

/** One note of the Library as a planner is told about it: enough to tell it from a look-alike, and to read it in full with `read_note`. */
export interface LibraryIndexEntry {
  id: string;
  title: string;
  terms: string[];
  /** The note's main statement (its first paragraph); for a note not written yet, the plan's one-sentence idea. Empty when not known. */
  statement?: string;
  /** False for a concept of an approved plan whose note is not written yet. A note is written unless this says otherwise. */
  written?: boolean;
  /** The codes of the courses that have a row for the note, of any status (a course has one row for a note), so a course is not given a note it already has. */
  courses?: string[];
}

/** The parts of a plan's check context that come from the Library's index: the same for every planner. */
export function libraryChecks(index: readonly LibraryIndexEntry[], subject: string): Pick<PlanCheckContext, "existing" | "existingTerms" | "unwritten" | "ownNotes"> {
  return {
    existing: new Map(index.map((n) => [n.id, n.title])),
    existingTerms: new Map(index.map((n) => [n.id, n.terms[0] ?? ""])),
    unwritten: new Set(index.filter((n) => n.written === false).map((n) => n.id)),
    ownNotes: new Set(index.filter((n) => n.courses?.includes(subject) === true).map((n) => n.id)),
  };
}

export interface PlanCheckContext {
  subject: string;
  /** The notes the Library already has: id to title. */
  existing: ReadonlyMap<string, string>;
  /** The main term of each of those notes, by id; without it only titles are compared. */
  existingTerms?: ReadonlyMap<string, string>;
  /** The ids of the notes that are concepts of an approved plan, not written yet: they may be reused, never split. */
  unwritten?: ReadonlySet<string>;
  /** The ids of the notes this subject already holds in its own plans: it never reuses one again. */
  ownNotes?: ReadonlySet<string>;
  sources: SourceStore;
  /** The fewest and most concepts the plan may have (not counting recommended additions). */
  size: { min: number; max: number };
  /** An imported course: the ids of the user's pages; every concept's passages must name these and no other source. Absent for a planned course. */
  pages?: ReadonlySet<string>;
  /** The ids of the user's files that are extra reading (gap-material.ts): only these may be a recommended addition's passages. */
  gaps?: ReadonlySet<string>;
  /** The user's own words asked for something, which may be what a gap file has: then an idea that only gap files teach may be a concept of the plan. */
  gapsMayAdd?: boolean;
  /** Concepts the subject already has, plan key to title: not planned again, but a prerequisite may name them. */
  taken?: ReadonlyMap<string, string>;
}

/** Whether only extra reading teaches a new concept, so it is a suggestion for the user and not a concept of the plan. */
export const onlyFromGaps = (c: PlanConcept, ctx: Pick<PlanCheckContext, "gaps" | "gapsMayAdd">): boolean =>
  ctx.gapsMayAdd !== true && c.existingNote === null && (c.splitFrom ?? null) === null && c.passages.length > 0 && c.passages.every((p) => ctx.gaps?.has(p.source) === true);

/** Every concept of a plan in teaching order. */
export function conceptsOf(plan: Pick<CoursePlan, "sections">): PlanConcept[] {
  return plan.sections.flatMap((s) => s.concepts);
}

/** The first cycle among the prerequisites of plan concepts, as keys in order, or null. */
export function prerequisiteLoop(concepts: readonly Pick<PlanConcept, "key" | "prerequisites">[]): string[] | null {
  const byKey = new Map(concepts.map((c) => [c.key, c]));
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const visit = (key: string): string[] | null => {
    if (state.get(key) === "done") return null;
    if (state.get(key) === "visiting") return [...path.slice(path.indexOf(key)), key];
    state.set(key, "visiting");
    path.push(key);
    for (const next of byKey.get(key)?.prerequisites ?? []) {
      if (!byKey.has(next)) continue;
      const loop = visit(next);
      if (loop !== null) return loop;
    }
    path.pop();
    state.set(key, "done");
    return null;
  };
  for (const c of concepts) {
    const loop = visit(c.key);
    if (loop !== null) return loop;
  }
  return null;
}

const normName = (s: string): string => copyKey(s).toLowerCase();

/** Spelling variants suggest a comparison. They never establish that two concepts mean the same thing. */
export function comparisonNames(c: Pick<PlanConcept, "title" | "terms">): Set<string> {
  const names = [c.title, ...c.terms.slice(0, 1)];
  return new Set(names.map((s) => normName(s).replace(/[\p{P}\s]/gu, "").replace(/s$/, "")).filter(Boolean));
}

/** A note can be named by its id or by the key that reuses it. The writer waits on all three kinds of link. */
export function dependencyLoop(concepts: readonly PlanConcept[], forward: CoursePlan["forwardLinks"]): string[] | null {
  const aliases = new Map(concepts.flatMap((c) => c.existingNote === null ? [] : [[c.existingNote, c.key] as const]));
  const keys = new Set(concepts.map((c) => c.key));
  return prerequisiteLoop(concepts.map((entry) => ({
    key: entry.key,
    prerequisites: dependenciesOf({ key: entry.key, entry }, forward).map((ref) => keys.has(ref) ? ref : aliases.get(ref) ?? ref),
  })));
}

/** Reports a title shared with an earlier part of this course. */
type ReportMatch = (message: string, ...keys: string[]) => void;

/** Checks shared by the planner (including its proposed additions) and confirmation (only what the course will hold). */
export function proposalProblems(concepts: readonly PlanConcept[], forward: CoursePlan["forwardLinks"], checkNames = true): string[] {
  const problems: string[] = [];
  const reused = new Map<string, PlanConcept>();
  const byName = new Map<string, PlanConcept[]>();
  const names = (c: PlanConcept): string => `"${c.title}" (${c.key})`;
  const namesOther = (a: PlanConcept, b: PlanConcept): boolean => a.prerequisites.includes(b.key) || a.kindOf === b.key;
  for (const c of concepts) {
    if (c.existingNote !== null) {
      const other = reused.get(c.existingNote);
      if (other !== undefined) problems.push(`${names(other)} and ${names(c)} both reuse the same note (${c.existingNote}).`);
      reused.set(c.existingNote, c);
      continue;
    }
    if (!checkNames) continue;
    const matches = new Set<PlanConcept>();
    for (const name of comparisonNames(c)) {
      const others = byName.get(name) ?? [];
      for (const other of others) matches.add(other);
      others.push(c);
      byName.set(name, others);
    }
    for (const other of matches) {
      if (namesOther(c, other) || namesOther(other, c)) continue;
      problems.push(`${names(other)} and ${names(c)} have a matching title or main term. If they are different ideas, give each a distinct title and main term.`);
    }
  }
  const splits = new Map<string, PlanConcept>();
  for (const c of concepts) {
    if (!c.splitFrom) continue;
    const reuse = reused.get(c.splitFrom);
    if (reuse !== undefined) problems.push(`${names(reuse)} reuses the note that ${names(c)} splits (${c.splitFrom}).`);
    const other = splits.get(c.splitFrom);
    if (other !== undefined) problems.push(`Two concepts are split from the note "${c.splitFrom}" (${names(other)} and ${names(c)}). Split a note into one general concept only.`);
    splits.set(c.splitFrom, c);
  }
  const loop = dependencyLoop(concepts, forward);
  if (loop !== null) {
    const titles = new Map(concepts.map((c) => [c.key, c.title]));
    problems.push(`The concepts depend on each other in a loop: ${loop.join(" -> ")} (${loop.map((k) => titles.get(k)).join(" → ")}).`);
  }
  return problems;
}

/**
 * The titles that two or more sections of a plan share, each once, as the first of them wrote it. The app tells a course's sections
 * apart by their titles (the "Studied before" ticks, a goal's scope, Practice's sections), so two sections with one title would be
 * taken for one.
 */
export function sharedSectionTitles(plan: Pick<CoursePlan, "sections">): string[] {
  const first = new Map<string, string>();
  const shared = new Set<string>();
  for (const s of plan.sections) {
    const name = normName(s.title);
    if (first.has(name)) shared.add(first.get(name) as string);
    else first.set(name, s.title);
  }
  return [...shared];
}

/** A course's sections as a later plan must meet them: each section's title and chapter, by the title in lower case. */
export type KnownSections = ReadonlyMap<string, { title: string; chapter: string | null }>;

/** The sections a course has, for `tidySections`: the first to name a title wins. */
export function knownSections(sections: readonly { title: string; chapter?: string | null | undefined }[]): KnownSections {
  const known = new Map<string, { title: string; chapter: string | null }>();
  for (const s of sections) if (!known.has(normName(s.title))) known.set(normName(s.title), { title: s.title, chapter: s.chapter ?? null });
  return known;
}

/**
 * A plan with its chapters' names made tidy, before it is kept: a chapter's name has no space around it, an empty one is none, and
 * one chapter is spelled one way (as it was first written, in the course or in this plan). A section the course already has
 * (`course`: a plan for concepts added later joins such a section by giving its title) keeps the course's title and chapter, so what
 * the learner said yes to is not regrouped. An addition's section gets the title of the section it means, in this plan or in the
 * course; when there is no such section it is the one of the first concept that needs the addition, and else none. Nothing else is
 * changed, and no section is moved.
 */
export function tidySections(plan: CoursePlan, course: KnownSections = new Map()): CoursePlan {
  const spelling = new Map<string, string>();
  for (const s of course.values()) if (s.chapter !== null && !spelling.has(normName(s.chapter))) spelling.set(normName(s.chapter), s.chapter);
  const sections = plan.sections.map((s) => {
    const had = course.get(normName(s.title));
    if (had !== undefined) return { ...s, title: had.title, chapter: had.chapter };
    const chapter = (s.chapter ?? "").trim();
    if (chapter === "") return { ...s, chapter: null };
    if (!spelling.has(normName(chapter))) spelling.set(normName(chapter), chapter);
    return { ...s, chapter: spelling.get(normName(chapter)) as string };
  });
  const neededIn = (key: string): string | null => sections.find((s) => s.concepts.some((c) => c.prerequisites.includes(key)))?.title ?? null;
  const titles = new Map([...[...course.values()].map((s) => s.title), ...sections.map((s) => s.title)].map((t) => [normName(t), t]));
  return { ...plan, sections, ...(plan.additions === undefined ? {} : { additions: plan.additions.map((a) => ({ ...a, section: titles.get(normName(a.section ?? "")) ?? neededIn(a.key) })) }) };
}

/** The Library's notes by title and main term. */
export function libraryNames(ctx: PlanCheckContext): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  const add = (name: string, id: string): void => {
    if (name === "") return;
    const ids = byName.get(name) ?? [];
    if (!ids.includes(id)) byName.set(name, [...ids, id]);
  };
  for (const [id, title] of ctx.existing) {
    for (const name of comparisonNames({ title, terms: [ctx.existingTerms?.get(id) ?? ""] })) add(name, id);
  }
  return byName;
}

/**
 * The Library notes whose title or main term is the concept's title or main term, ignoring case, and that the
 * concept does not name (as a prerequisite, as the idea it is a kind of, or in `splitFrom`): the notes it may be
 * a copy of (SN-7). Empty when the concept names every such note.
 */
export function unnamedLookAlikes(c: PlanConcept, library: ReadonlyMap<string, string[]>): string[] {
  const named = new Set<string>([...c.prerequisites, ...(c.kindOf === null ? [] : [c.kindOf]), ...((c.splitFrom ?? null) === null ? [] : [c.splitFrom as string])]);
  const matches = new Set<string>();
  for (const name of comparisonNames(c)) for (const id of library.get(name) ?? []) matches.add(id);
  return [...matches].filter((id) => !named.has(id));
}

/** The planner-facing message of the code check on the three moves (SN-7), in plain words. */
function movesProblems(c: PlanConcept, here: string, library: ReadonlyMap<string, string[]>, ctx: PlanCheckContext): string[] {
  return unnamedLookAlikes(c, library).map(
    (id) =>
      `${here} looks like the Library's note ${id} ("${ctx.existing.get(id) ?? id}"). Compare the ideas. If they only share a name, keep them separate and give the new one a distinct title and main term. Otherwise pick one of three moves. Reuse it: set existingNote to "${id}" if that note already holds what this course needs. Specialize it: keep this concept only for the facts that are new in this course, give it its own title and main term, and name "${id}" under prerequisites. Split it: set splitFrom to "${id}" if that note mixes the general idea with the specifics of the course it was written for, and this concept is the general idea.`,
  );
}

/**
 * Everything wrong with a plan, one plain sentence each; empty when the plan passes.
 * A passage is only a pointer for the writer, who can search the saved sources itself, and
 * its first words are not checked against the saved text (M33). With `lenient` (the
 * planner's rewrite) a passage whose source was never saved is not a problem either: code
 * drops it afterwards (`withoutLostPassages`) instead of failing the whole plan.
 */
export function planProblems(plan: CoursePlan, ctx: PlanCheckContext, lenient = false, report?: ReportMatch): string[] {
  const problems: string[] = [];
  const concepts = conceptsOf(plan);
  const additions = plan.additions ?? [];
  const everything: PlanConcept[] = [...concepts, ...additions];
  const keys = new Set<string>();
  for (const c of everything) {
    if (keys.has(c.key)) problems.push(`The key "${c.key}" is used for two concepts; each concept needs its own key.`);
    if (ctx.taken?.has(c.key) === true) problems.push(`The key "${c.key}" is already used by a concept the course has ("${ctx.taken.get(c.key)}"); give a new concept its own key.`);
    keys.add(c.key);
  }
  if (concepts.length < ctx.size.min || concepts.length > ctx.size.max) {
    problems.push(`The plan has ${concepts.length} concepts; it must have between ${ctx.size.min} and ${ctx.size.max}.`);
  }
  problems.push(...planRunawayProblems(plan));
  for (const title of sharedSectionTitles(plan)) {
    problems.push(`Two sections are titled "${title}". The app tells a course's sections apart by their titles: give each section its own title, or put their concepts in one section.`);
  }

  const library = libraryNames(ctx);
  const reused = new Map(concepts.map((c) => [c.key, c.existingNote]));
  const noteOf = (ref: string): string => reused.get(ref) ?? ref;
  const takenTitles = new Map([...(ctx.taken ?? [])].map(([key, title]) => [normName(title), title]));
  const known = (ref: string): boolean => keys.has(ref) || ctx.existing.has(ref) || ctx.taken?.has(ref) === true;
  everything.forEach((c) => {
    const here = `Concept "${c.key}"`;
    const planned = takenTitles.get(normName(c.title));
    if (planned !== undefined) {
      if (report) report(`"${c.title}" shares a title with a concept already in this course. Both are kept.`, c.key);
      else problems.push(`${here} has the title of "${planned}", which the course already has; plan only what is new.`);
    }
    for (const p of c.prerequisites) {
      if (p === c.key) problems.push(`${here} lists itself as a prerequisite.`);
      else if (!known(p)) problems.push(`${here} has the prerequisite "${p}", which is neither a concept in the plan nor a note in the Library.`);
    }
    if (new Set(c.prerequisites).size !== c.prerequisites.length) problems.push(`${here} lists a prerequisite twice.`);
    if (c.kindOf !== null && (c.kindOf === c.key || !known(c.kindOf))) problems.push(`${here} is a kind of "${c.kindOf}", which is not another concept in the plan or a note in the Library.`);
    if (c.existingNote !== null && !ctx.existing.has(c.existingNote)) problems.push(`${here} names the existing note "${c.existingNote}", which the Library does not have.`);
    if (c.existingNote !== null && ctx.ownNotes?.has(c.existingNote) === true) problems.push(`${here} names the existing note "${c.existingNote}", which this course already holds; name that note under prerequisites instead.`);
    if (c.existingNote === null) {
      // Name matches go to the planner during its rewrite. They are not repairs.
      if (!report) {
        // A link to the local placement of a reused note names that note as surely as its id does.
        const linked = { ...c, prerequisites: c.prerequisites.map(noteOf), kindOf: c.kindOf === null ? null : noteOf(c.kindOf) };
        problems.push(...movesProblems(linked, here, library, ctx));
      }
      const split = (c.splitFrom ?? null) !== null;
      if (split && !ctx.existing.has(c.splitFrom as string)) problems.push(`${here} is split from the note "${c.splitFrom}", which the Library does not have.`);
      else if (split && ctx.unwritten?.has(c.splitFrom as string) === true) problems.push(`${here} is split from the note "${c.splitFrom}", which is not written yet; only a written note can be split. Reuse it or specialize it instead.`);
      if (c.passages.length === 0 && !split && !lenient && ctx.pages === undefined) problems.push(`${here} names no saved passage to write from; save a page and name a passage, or set existingNote.`);
      if (ctx.pages !== undefined && !split && concepts.includes(c) && c.passages.length === 0) problems.push(`${here} names no passage of your pages; a concept in this course comes from the pages, so name where they teach it.`);
    } else if ((c.splitFrom ?? null) !== null) {
      problems.push(`${here} names an existing note and is also split from a note; a concept does one or the other.`);
    }
    if (c.kind === "pattern" && (c.keyInsight ?? "").trim().length < 20) problems.push(`${here} is a pattern, so it needs a key insight of a sentence or two.`);
    for (const p of lenient && ctx.pages === undefined ? [] : c.passages) {
      if (ctx.pages !== undefined) {
        if (!ctx.pages.has(p.source)) problems.push(`${here} names the source "${p.source}", which is not one of your pages; name only these: ${[...ctx.pages].join(", ")}.`);
        continue;
      }
      const record = ctx.sources.record(p.source);
      const text = record === null ? null : ctx.sources.text(p.source);
      if (record === null || text === null) {
        problems.push(`${here} names the source "${p.source}", which has not been saved; use only ids that save_page gave you.`);
      }
    }
  });
  for (const a of additions) {
    if (a.existingNote !== null) problems.push(`The recommended addition "${a.key}" must have no existing note.`);
    const taught = a.passages.find((p) => ctx.pages?.has(p.source) !== false && p.source.startsWith("yours-") && ctx.gaps?.has(p.source) !== true);
    if (taught !== undefined) problems.push(`The recommended addition "${a.key}" names a passage of "${taught.source}", which is not a gap file: what the learner's other files teach is a concept of the course. Put it among the concepts, or leave that passage out.`);
  }
  for (const c of concepts) {
    if (onlyFromGaps(c, ctx)) problems.push(`Concept "${c.key}" names passages of gap files only. An idea that only extra reading teaches is a suggestion: give it under "additions", with those passages and a reason, or name where the course material teaches it.`);
  }

  for (const c of everything) {
    if (c.existingNote !== null && !c.needs?.trim()) {
      problems.push(`Concept "${c.key}" reuses "${c.existingNote}". In needs, say in one or two sentences what this course needs the learner to know or do from that note. Give anything it lacks a concept of its own.`);
    } else if (c.existingNote === null && c.needs != null) {
      problems.push(`Concept "${c.key}" has no existingNote. Set needs to null.`);
    }
  }

  for (const c of additions) if (c.splitFrom) problems.push(`The recommended addition "${c.key}" cannot be split from a note.`);
  problems.push(...proposalProblems(everything, plan.forwardLinks, !report));

  const position = new Map(concepts.map((c, i) => [c.key, i]));
  const seenLinks = new Set<string>();
  for (const f of plan.forwardLinks) {
    const a = position.get(f.earlier);
    const b = position.get(f.later);
    if (a === undefined || b === undefined) problems.push(`The forward link from "${f.earlier}" to "${f.later}" names a concept that is not in the plan.`);
    else if (a >= b) problems.push(`The forward link from "${f.earlier}" to "${f.later}" must go from an earlier concept to a later one.`);
    const id = `${f.earlier}>${f.later}`;
    if (seenLinks.has(id)) problems.push(`The forward link from "${f.earlier}" to "${f.later}" is listed twice.`);
    seenLinks.add(id);
  }

  problems.push(...siftingProblems(plan, ctx, new Set(concepts.map((c) => c.key))));
  problems.push(...improvesProblems(plan, ctx));

  for (const id of ctx.existing.keys()) if (!NOTE_ID_PATTERN.test(id)) problems.push(`The Library note id "${id}" is malformed.`);
  return problems;
}

/** What is wrong with the plan's padding and unsure passages: each must name one of the user's own files, and an unsure one a concept of this plan. */
function siftingProblems(plan: CoursePlan, ctx: PlanCheckContext, conceptKeys: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const isOwnFile = (id: string): boolean => (ctx.pages !== undefined ? ctx.pages.has(id) : ctx.sources.record(id)?.kind === "yours");
  const hint = ctx.pages !== undefined ? `name only these: ${[...ctx.pages].join(", ")}` : "name only files the learner gave";
  for (const p of plan.padding ?? []) {
    if (!isOwnFile(p.source)) problems.push(`The padding passage "${p.startsWith}" names the source "${p.source}", which is not one of the learner's files; ${hint}.`);
  }
  const seen = new Set<string>();
  for (const u of plan.unsure ?? []) {
    if (seen.has(u.key)) problems.push(`The key "${u.key}" is used for two unsure passages; give each its own key.`);
    seen.add(u.key);
    if (!isOwnFile(u.source)) problems.push(`The unsure passage "${u.key}" names the source "${u.source}", which is not one of the learner's files; ${hint}.`);
    if (!conceptKeys.has(u.concept)) problems.push(`The unsure passage "${u.key}" names the concept "${u.concept}", which is not a concept of this plan. Name a concept of the plan, or leave the passage out.`);
  }
  return problems;
}

/** What is wrong with what the plan adds to the course's own notes: each names a concept the course has, once, and passages of extra reading. */
function improvesProblems(plan: CoursePlan, ctx: PlanCheckContext): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const i of plan.improves ?? []) {
    if (ctx.taken?.has(i.concept) !== true) problems.push(`"improves" names "${i.concept}", which is not a concept the course has. Name one by its key from the request's list; a concept you plan now takes the passage among its own.`);
    if (seen.has(i.concept)) problems.push(`"improves" names "${i.concept}" twice. Name each concept once, with all its passages.`);
    seen.add(i.concept);
    for (const p of i.passages) {
      if (ctx.gaps?.has(p.source) !== true) problems.push(`"improves" gives "${i.concept}" a passage of "${p.source}", which is not a gap file. Only extra reading adds to a note the course has; what other material teaches beyond a note is a concept of its own.`);
    }
  }
  return problems;
}

/** The plan without the passages whose source was never saved. */
export function withoutLostPassages(plan: CoursePlan, sources: SourceStore): CoursePlan {
  const saved = (p: { source: string }): boolean => sources.text(p.source) !== null;
  const kept = <C extends PlanConcept>(c: C): C => ({ ...c, passages: c.passages.filter(saved) });
  return { ...plan, sections: plan.sections.map((s) => ({ ...s, concepts: s.concepts.map(kept) })), ...(plan.additions === undefined ? {} : { additions: plan.additions.map(kept) }) };
}

/** The stored plan from the answer of a planner that plans a course from the web. */
export function taughtPlanOf(out: z.infer<typeof planSchema>): CoursePlan {
  const { additions, ...plan } = out;
  return { ...plan, ...(additions === undefined ? {} : { additions: additionsOf(additions) }) } as CoursePlan;
}

/** The planner's output shape, with the checks for one subject's call (made new for each call). */
export function planShape(ctx: PlanCheckContext) {
  let tries = 0;
  return defineShape({
    name: "give_course_plan",
    description: "Give the finished course plan: its sections in teaching order, each concept with its depth, prerequisites and passages, and the forward links.",
    schema: planSchema,
    // The first try is held to every rule; the rewrite after it is lenient about passages.
    extraChecks: (plan) => planProblems(taughtPlanOf(plan), ctx, ++tries > 1),
  });
}

/** The reason a depth the user chose carries, in place of the planner's. */
export const CHOSEN_DEPTH_REASON = "The learner chose this depth.";

/**
 * A concept of a plan with the user's depth choice on the yes page applied. The planner's reason was for its own depth, so a depth the
 * user chose carries a reason that says so: the writers are told to use a depth's reason, and the planner's reason for Recognize would
 * contradict an Apply the user chose (the user, 2026-12-17). Choosing the planner's depth again brings its reason back.
 */
export function withDepthChoice<C extends Pick<PlanConcept, "key" | "depth" | "depthReason">>(c: C, edits: Partial<Pick<PlanEdits, "depth">>): C {
  const chosen = edits.depth?.[c.key];
  return chosen === undefined || chosen === c.depth ? c : { ...c, depth: chosen, depthReason: CHOSEN_DEPTH_REASON };
}

/**
 * The concepts to write for a plan once the user has said yes, in teaching order, each with the depth the user chose (`withDepthChoice`):
 * the plan's own concepts that were not dropped, and the recommended additions the user ticked. A ticked
 * addition is placed just before the first concept that needs it (after any ticked addition it
 * needs itself); one that nothing needs comes at the end of its section, or last when it has none. An addition left unticked is not written,
 * and the concepts that listed it as a prerequisite go on without it.
 *
 * If the learner drops a general concept, the older note stands in for it in other concepts' links.
 */
export function conceptsToWrite(plan: CoursePlan, edits: Pick<PlanEdits, "dropped" | "added"> & Partial<Pick<PlanEdits, "depth">>): PlanConcept[] {
  return keptInOrder(plan, edits).map((c) => withDepthChoice(c, edits));
}

function keptInOrder(plan: CoursePlan, edits: Pick<PlanEdits, "dropped" | "added">): PlanConcept[] {
  const dropped = new Set(edits.dropped);
  const ticked = new Map((plan.additions ?? []).filter((a) => edits.added.includes(a.key)).map((a): [string, PlanConcept] => [a.key, a]));
  const order: PlanConcept[] = [];
  const placed = new Set<string>();
  const place = (c: PlanConcept): void => {
    if (placed.has(c.key)) return;
    placed.add(c.key);
    for (const ref of c.kindOf === null ? c.prerequisites : [...c.prerequisites, c.kindOf]) {
      const addition = ticked.get(ref);
      if (addition !== undefined) place(addition);
    }
    order.push(c);
  };
  const olderNote = new Map<string, string>();
  const ends = new Set<string>();
  const ahead = new Set(conceptsOf(plan).filter((c) => !dropped.has(c.key)).map((c) => c.key));
  for (const s of plan.sections) {
    for (const c of s.concepts) {
      ahead.delete(c.key);
      if (!dropped.has(c.key)) place(c);
      else if (c.splitFrom) olderNote.set(c.key, c.splitFrom);
    }
    ends.add(s.title);
    // An addition that needs a concept of a later section waits for the end of that one.
    for (const a of plan.additions ?? []) if (ticked.has(a.key) && ends.has(a.section ?? "") && !a.prerequisites.some((p) => ahead.has(p))) place(a);
  }
  for (const a of ticked.values()) place(a);

  if (olderNote.size === 0) return order;
  const repoint = (refs: readonly string[]): string[] => [...new Set(refs.map((r) => olderNote.get(r) ?? r))];
  return order.map((c) => ({
    ...c,
    prerequisites: repoint(c.prerequisites),
    kindOf: c.kindOf === null ? null : (olderNote.get(c.kindOf) ?? c.kindOf),
  }));
}

// The shape of the Teacher's lesson (R23), the checks that run before the user sees it, and
// the step that turns the Teacher's output into the lesson as shown.
//
// What the Teacher writes (`lessonSchema`) is checked twice: the schema says the fields,
// and `checkLesson` says what a schema can't: each cited claim exists in the cited note
// and is usable (M33.2), an excerpt quotes a claim that has a quote, each question has one
// well-formed answer key, and no two options look the same. A failure goes back to the
// Teacher once (the call layer's rewrite). `buildLesson` then gives each question an id,
// shuffles the options (the Teacher's habit is to put the key first), and looks up each
// cited claim's passage in the saved source, so the lesson is saved exactly as shown.
import * as z from "zod/v4";
import { claimSpans, usableClaimIds, type Claim, type ClaimsFile } from "../../shared/claims.ts";
import {
  PASSAGE_CONTEXT,
  citationKey,
  exampleLines,
  type Citation,
  type ClaimRef,
  type ExampleBlock,
  TEXT_ROLES,
  type Lesson,
  type LessonBlock,
  type LessonSource,
  type Line,
  type Question,
  type QuestionBody,
} from "../../shared/lesson.ts";
import type { NoteSource } from "../../shared/notes.ts";
import type { Depth } from "../../shared/courses.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { NO_FIGURES, askProblems, figureAsksSchema, type FigureChoices } from "../figures/asks.ts";
import type { KnownIdeas } from "../../shared/review.ts";
import { alsoUsesField, alsoUsesProblems } from "./course-ideas.ts";
import { lessonFigurePlaces } from "./lesson-figures.ts";
import { cleanText, copyKey, locateQuote } from "../../shared/locate-quote.ts";
import { quotePassage } from "../sources/quote.ts";
import { CHECKED_FIELD_HELP, checkedClaimProblem, type CodeRuns } from "../containers/code-tool.ts";
import { claimMarks, type SourceName } from "../../shared/claim-marks.ts";

// ---- What the Teacher writes -------------------------------------------------------

/**
 * A guard against a runaway answer, not a size for lessons: the Teacher decides how long a lesson
 * is (the user, 2026-11-27). Set well above the largest real lesson, 14 blocks (2026-11-27, before
 * headings and roles), and counts every block, headings included. A lesson past it is refused like
 * any other broken lesson; the Teacher's answer stays in the call log.
 */
export const LESSON_BLOCKS_GUARD = 60;

/**
 * Guards against a runaway answer inside a block, not sizes for lessons or re-teaches (the user,
 * 2026-11-30: a guard must not read as a target). So they are kept out of the shape
 * the Teacher is given (no maxLength or maxItems there) and checked by `checkLesson` alone: the
 * Teacher meets one only when its answer is already broken. Each sits far above the largest real
 * case, from the six lessons in the study record on 2026-11-30.
 * - Any one piece of text: 6,000 characters (the longest, a text block, was 734).
 * - Steps in a worked example or lines in one case: 16 (largest procedure, 6 steps, the user, 2026-11-30).
 * - Pieces in an order question: 12 (the most was 6, at the old cap of 6; the user, 2026-11-30).
 * - Claims one line cites: 20 (the most was 4, at the old cap of 4).
 * A choice question (pick, select all) has no cap on its options at all (the user, 2026-11-30).
 */
export const TEXT_GUARD = 6000;
export const EXAMPLE_STEPS_GUARD = 16;
export const ORDER_PIECES_GUARD = 12;
export const CITED_CLAIMS_GUARD = 20;

const text = prose.trim().min(1);

const claimRef = z.object({
  note: z.string().describe("The note's id, such as ab-05."),
  claim: z.string().describe("The claim's id from the note's anchor, such as c3."),
});

const pickAnswer = z.object({
  format: z.literal("pick"),
  options: z
    .array(
      z.object({
        text: text,
        right: z.boolean().describe("True for the one key, false for each wrong option."),
        feedback: text.describe("For the key: shown under the app's own \"Right.\" when the learner gets it right, so it starts with the fact or step that decides it, never with a verdict such as Right or Correct. For a wrong option: shown beside it once the question is done, if the learner chose it; the wrong idea refuted and the right one named."),
        hint: text
          .optional()
          .describe(
            "For each wrong option (leave it out for the key): why this option is wrong, in a sentence or two, without naming or pointing to the right option. The learner gets three tries; after a wrong try this is shown under the option while they try again.",
          ),
      }),
    )
    .min(2),
});

const selectAllAnswer = z.object({
  format: z.literal("select_all"),
  items: z
    .array(
      z.object({
        text: text,
        in: z.boolean().describe("True when the item belongs in the right answer."),
        why: text.describe("Why the item is in or out, about this item alone: never name or point to another item. After a wrong try the learner sees it under each item they ticked that is out, while they try again; once the question is done it is shown beside its item, whatever the answer."),
      }),
    )
    .min(3),
});

const orderAnswer = z.object({
  format: z.literal("order"),
  steps: z.array(text).min(3).describe("The pieces in the RIGHT order. The app shuffles them for the user."),
  feedback: z.object({
    right: text.describe("Shown under the app's own \"Right.\" when the order is right, so it starts with what decides the order, never with a verdict."),
    wrong: text.describe("Shown when the question is done and the order is still wrong: what the right order is and why."),
  }),
});

/** The "computed" source; in a call that has the code tool it may also say its working was checked by running code. */
function computedSource(withChecked: boolean) {
  const plain = z.object({ type: z.literal("computed"), how: text.describe("How the result was worked out, so it can be checked.") });
  // Without the tool the field is left out of what the model sees. The type still has it, optional, and a parse without it never gives it.
  const checked = plain.extend({ checked: z.boolean().optional().describe(CHECKED_FIELD_HELP) });
  return (withChecked ? checked : plain) as typeof checked;
}

/**
 * The pieces of the lesson's format that hold a source: the blocks and the lesson. Built twice: once as the Teacher is
 * given it without the code tool (nothing new in it), and once for a call that has the tool, where a worked-out source
 * may carry "checked".
 */
function buildSchemas(withChecked: boolean) {
  const computed = computedSource(withChecked);
  const source = z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("note"), refs: z.array(claimRef).min(1).describe("The claims of the notes this line states.") }),
      z.object({
        type: z.literal("note-text"),
        note: z.string().describe("The id of the note whose own unmarked sentences (no anchor) this line rests on."),
        words: prose
          .optional()
          .describe("The note's own sentence, or the few sentences, this line rests on, copied exactly from the note without the anchors. The user sees them beside the line."),
      }),
      computed,
      z.object({ type: z.literal("beyond") }),
    ])
    .describe('Where the line comes from: claims of the notes (type "note"), the own unmarked sentences of a note ("note-text"), a computation ("computed"), or your own knowledge ("beyond"), which is marked as such for the user.');

  const line = z.object({ text: text.describe("Markdown, with maths between dollar signs."), source });

  /** A step of a worked example: a line, with an optional short title the window shows as "Step 2: <title>". */
  const exampleStep = line.extend({
    title: text
      .optional()
      .describe('A few words of plain text, no Markdown, that name what this step does, such as "Solve it by hand". The window shows it as "Step 2: Solve it by hand". Use it instead of a bold lead-in.'),
  });

  const exampleCase = z.object({
    name: text.describe("A few words of plain text, no Markdown, naming this case."),
    lines: z.array(exampleStep).min(1),
  });
  const exampleBlock = z
    .object({
      kind: z.literal("example"),
      title: text,
      steps: z.array(exampleStep).min(2).optional().describe("One piece of work done in order, each step with its own source. Give steps, cases or text, never two of them."),
      cases: z.array(exampleCase).min(2).optional().describe("The same idea on separate inputs, side by side. Give steps, cases or text, never two of them."),
      text: text.optional().describe("The whole example as Markdown with maths, in whatever form suits it: sentences, a list, a table, a formula, code. Give steps, cases or text, never two of them."),
      source: source.optional().describe("With text only: the source of the whole example, as a text block has."),
    })
    .refine(
      (b): b is ExampleBlock<z.infer<typeof exampleStep>, z.infer<typeof source>> =>
        [b.steps, b.cases, b.text].filter((part) => part !== undefined).length === 1 && (b.text === undefined) === (b.source === undefined),
      "Give exactly one of steps, cases or text, and a source with text only.",
    );

  const questionBlock = z.object({
    kind: z.literal("question"),
    stem: text.describe("The question, one reading, Markdown with maths."),
    source: source.describe("Where the answer key comes from: claims of the notes, the notes' own unmarked sentences, or a computation, never beyond."),
    explanation: text.describe('The answer and the short way to reach it from the givens, readable without the options. The app shows it after "I don\'t know", and after a last wrong pick. For a select_all, each item\'s why is already shown beside it, so give only what the items share.'),
    answer: z.discriminatedUnion("format", [pickAnswer, selectAllAnswer, orderAnswer]),
  });

  const lessonBlockSchema = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("heading"),
      text: text.describe("A short heading in plain text, no Markdown, that says what the part under it is about. It has no source."),
      level: z
        .number()
        .int()
        .min(1)
        .max(2)
        .optional()
        .describe("1 (the default) opens a part of the lesson. 2 is a sub-heading inside a part, for a case or a stage that needs a title of its own."),
    }),
    z.object({
      kind: z.literal("text"),
      text: text.describe("A short passage of teaching, Markdown with maths."),
      role: z
        .enum(TEXT_ROLES)
        .optional()
        .describe(
          'What this block is, when it is more than plain explanation: "key" (the one idea of a part the learner must keep, in a sentence or two), "definition" (a term and what it means), "tip" (a practical piece of advice for using the idea, such as a check to run on your own answer or a habit that avoids a common slip), "mistake" (a common mistake, why it is wrong, and the right version), "recap" (the lesson\'s closing summary, usually a short list). Leave it out for plain explanation. One role per block.',
        ),
      title: text
        .optional()
        .describe('A few words of plain text, no Markdown, shown after the role\'s label, such as "Sorting after searching" or "Confusing mass with weight" on a mistake. Only for a block with a role, and only when it tells the reader more than the label does.'),
      source,
    }),
    exampleBlock,
    z.object({
      kind: z.literal("reveal"),
      prompt: text.describe("Asks the user to predict, compare or write something before they see the answer."),
      answer: line.describe("The answer shown when the user presses reveal."),
    }),
    questionBlock,
    z.object({
      kind: z.literal("excerpt"),
      note: z.string().describe("The note's id."),
      claim: z.string().describe("A claim whose basis is a quote; its saved passage is shown."),
    }),
  ]);

  const lessonSchema = z.object({
    win: text.describe('The one clear win, one sentence: "You will be able to ...".'),
    goalLine: z.string().describe("One line tying this concept to what the user wants from the course when the tie is real, otherwise an empty string."),
    taught: text.describe("A short record of what the lesson explained and showed how to do (what was given, what was found from it), and the example it used."),
    blocks: z
      .array(lessonBlockSchema)
      .min(3)
      .describe(`The lesson, in order. Headings open its parts; the first block that is not a heading is text.`),
    figures: figureAsksSchema,
    alsoUses: alsoUsesField("the lesson"),
  });

  return { source, exampleStep, lessonBlockSchema, lessonSchema };
}

/** The lesson's format without the code tool, and with it. */
const withoutCode = buildSchemas(false);
const withCode = buildSchemas(true);
/** One block of a lesson, as the Teacher writes it; a re-teach's units are made of the same blocks (src/core/review/reteach.ts). */
export const lessonBlockSchema = withoutCode.lessonBlockSchema;
export const lessonSchema = withoutCode.lessonSchema;
/** The same format for a call that has the code tool: a worked-out source may say "checked". */
export const lessonBlockSchemaWithCode = withCode.lessonBlockSchema;
export const lessonSchemaWithCode = withCode.lessonSchema;

export type TeacherLesson = z.infer<typeof lessonSchemaWithCode>;
type TeacherBlock = TeacherLesson["blocks"][number];
type TeacherLine = z.infer<typeof withCode.exampleStep>;
type TeacherSource = TeacherBlock extends infer B ? (B extends { source: infer S } ? S : never) : never;
type TeacherQuestion = Extract<TeacherBlock, { kind: "question" }>;

/**
 * How many questions a lesson asks: 2 to 7 (the user, 2026-11-27).
 */
export const MIN_QUESTIONS = 2;
export const MAX_QUESTIONS = 7;

/**
 * Why a heading, title or case name (`what` names which) is not plain text, or
 * null when it is. It is a few words, so any mark that Markdown would turn into emphasis,
 * code, maths, a link or a list or quote is refused, and so is the new-term mark "==", which
 * belongs inside a sentence.
 */
export function headingMarkdownProblem(heading: string, what = "heading"): string | null {
  const t = heading.trim();
  if (/[*`$\[\]\\~<>|]/.test(t) || /(^|\s)_[^_]+_(\s|$)|__/.test(t) || /^(#{1,6}\s|[-+]\s|\d+[.)]\s)/.test(t) || t.includes("==")) {
    return `a ${what} is plain text with no Markdown (no asterisks, underscores, backticks, dollar signs, brackets, double equals signs, # or list marks)`;
  }
  return null;
}

// ---- What the checks need to know --------------------------------------------------

/** One note the Teacher was given, with its claims. */
export interface NoteContext {
  id: string;
  title: string;
  subject: string;
  /** Key terms; the first is the canonical one. */
  terms: readonly string[];
  /** The ids of the notes to study before this one. */
  prerequisites: readonly string[];
  body: string;
  sources: readonly NoteSource[];
  claims: ClaimsFile;
}

/**
 * The course a lesson is written for, and where that course places the note (SN-3): the course's lens on the note. A note
 * several courses hold is taught once, from the lens of the course that asks the most of it (`deepestLens`); the other courses
 * are named.
 */
export interface LessonLens {
  course: string;
  /** The course's code. */
  subject: string;
  depth: Depth;
  depthReason: string;
  /** Why the idea matters in this course; null for a course planned before this line existed (the lesson then works from what the user wants from the course). */
  whyHere: string | null;
  /** The names of the other courses that hold the note. */
  otherCourses: string[];
}

export interface LessonContext {
  /** The note the lesson teaches. */
  concept: NoteContext;
  /** The course the lesson is for; absent for a note no plan holds. */
  lens?: LessonLens;
  /** The notes a line may cite: the concept's own and its prerequisites'. */
  notes: ReadonlyMap<string, NoteContext>;
  /** The saved text of a source, or null when it is not saved. */
  readSource: (sourceId: string) => string | null;
  /** The saved sources' short names, so a lesson's marks read as the Library's do; a source missing here is named by its id. */
  sourceNames?: Readonly<Record<string, SourceName>>;
  /** The saved sources' titles, for the lesson's Sources list; a source missing here is listed by its short name. */
  sourceTitles?: Readonly<Record<string, string>>;
  /** The web addresses of the saved sources that are web pages, so a citation can open its page. */
  sourceUrls?: Readonly<Record<string, string>>;
  /** Which figures the lesson may use: whether a new one can be drawn, and the notes' drawn ones. Without it, none. */
  figures?: FigureChoices;
  /** What the learner already knows when a lesson goes deeper. */
  earlier?: EarlierLesson;
  /** The other ideas of the courses that hold the note, learned and not learned yet; absent when none holds it. */
  ideas?: KnownIdeas;
}

/** A finished lesson supplies its text. Knowledge gained elsewhere supplies its source instead. */
export type EarlierLesson = {
  depth: Depth;
  course: string | null;
} & ({ how: "lesson"; text: string } | { how: "studied" | "class" | "split" | "work" });

// ---- The checks ---------------------------------------------------------------------

/**
 * Compare the visible options, ignoring typography, case, spaces, code and maths delimiters,
 * bold and final sentence punctuation. Keep brackets, colons and quotes, since in code they change the
 * meaning: `grid` and `grid[:]`, or `b` and `'b'`, are different options.
 */
export function looksLike(s: string): string {
  return copyKey(s).toLowerCase().replace(/\*\*|[\s`$]/g, "").replace(/[.;!?]+$/, "");
}

/**
 * The checks on where a written line says it comes from, for the notes in `ctx.notes`: a cited claim must
 * exist and be usable (M33.2), and a "note-text" source must name a note the writer was given. Lessons and
 * Review questions share them, so each cites the same way.
 */
export function sourceChecker(ctx: Pick<LessonContext, "notes">, codeRuns?: CodeRuns) {
  const usable = new Map([...ctx.notes].map(([id, n]) => [id, usableClaimIds(n.claims.claims)] as const));
  const claimOf = (ref: ClaimRef): Claim | undefined => ctx.notes.get(ref.note)?.claims.claims.find((c) => c.id === ref.claim);

  /** Why a cited claim may not be used, or null when it may. */
  const refProblem = (ref: ClaimRef): string | null => {
    if (!ctx.notes.has(ref.note)) return `note ${ref.note} is not one of the notes you were given`;
    if (claimOf(ref) === undefined) return `claim ${ref.claim} does not exist in note ${ref.note}`;
    if (usable.get(ref.note)?.has(ref.claim) !== true) return `claim ${ref.claim} of note ${ref.note} is not usable (it is disputed, or rests on a disputed claim), so it must not be taught or cited`;
    return null;
  };
  /** The problems with one source, each starting with where it is (`path`); "beyond" is allowed only where `mayBeBeyond`. */
  const checkSource = (s: TeacherSource, path: string, mayBeBeyond: boolean): string[] => {
    const problems: string[] = [];
    if (s.type === "note") {
      for (const ref of s.refs) {
        const why = refProblem(ref);
        if (why !== null) problems.push(`${path}: ${why}`);
      }
    } else if (s.type === "note-text") {
      if (!ctx.notes.has(s.note)) problems.push(`${path}: note ${s.note} is not one of the notes you were given`);
    } else if (s.type === "computed") {
      // A "checked" claim stands only when a run of this call finished cleanly.
      if (s.checked === true) {
        const why = checkedClaimProblem(codeRuns, path);
        if (why !== null) problems.push(why);
      }
    } else if (s.type === "beyond" && !mayBeBeyond) {
      problems.push(`${path}: an answer key comes from the notes (their claims or their own words) or from a computation, never from "beyond the notes"`);
    }
    return problems;
  };
  return { claimOf, refProblem, checkSource };
}

/**
 * The problems code finds in what the Teacher wrote, one plain sentence each; none when
 * the lesson may be shown. Every problem is listed so one rewrite can fix them all.
 */
export function checkLesson(out: Pick<TeacherLesson, "blocks">, ctx: Pick<LessonContext, "notes">, options: { countQuestions?: boolean; codeRuns?: CodeRuns } = {}): string[] {
  const problems: string[] = [];
  const { claimOf, refProblem, checkSource: sourceProblems } = sourceChecker(ctx, options.codeRuns);
  const checkSource = (s: TeacherSource, path: string, mayBeBeyond: boolean): void => {
    problems.push(...sourceProblems(s, path, mayBeBeyond));
  };
  const checkSteps = (steps: TeacherLine[], path: string): void => {
    if (steps.length > EXAMPLE_STEPS_GUARD) problems.push(`${path}: ${steps.length} steps is far more than any worked example needs (more than ${EXAMPLE_STEPS_GUARD}); the answer looks broken`);
    steps.forEach((s, j) => {
      checkSource(s.source, `${path}.${j}.source`, true);
      const why = s.title === undefined ? null : headingMarkdownProblem(s.title, "title");
      if (why !== null) problems.push(`${path}.${j}.title: ${why}`);
    });
  };

  // Headings may open the lesson; the first block after them must be text.
  const firstIndex = out.blocks.findIndex((b) => b.kind !== "heading");
  const first = out.blocks[firstIndex];
  if (first !== undefined && first.kind !== "text") problems.push(`blocks.${firstIndex}: the first block that is not a heading must be text: nothing is asked before the user has read something`);
  if (out.blocks.length > LESSON_BLOCKS_GUARD) problems.push(`blocks: ${out.blocks.length} blocks is far more than any lesson needs (more than ${LESSON_BLOCKS_GUARD}); the answer looks broken`);
  runawayProblems(out, "", problems);

  let questions = 0;
  out.blocks.forEach((b, i) => {
    const path = `blocks.${i}`;
    switch (b.kind) {
      case "heading": {
        const why = headingMarkdownProblem(b.text);
        if (why !== null) problems.push(`${path}: ${why}`);
        break;
      }
      case "text":
        checkSource(b.source, `${path}.source`, true);
        if (b.title !== undefined) {
          const why = headingMarkdownProblem(b.title, "title");
          if (why !== null) problems.push(`${path}.title: ${why}`);
          if (b.role === undefined) problems.push(`${path}.title: only a block with a role has a title; give the block a role or leave the title out`);
        }
        break;
      case "example":
        if (b.text !== undefined) checkSource(b.source, `${path}.source`, true);
        else if (b.steps !== undefined) checkSteps(b.steps, `${path}.steps`);
        else b.cases.forEach((c, j) => {
          const at = `${path}.cases.${j}`;
          const why = headingMarkdownProblem(c.name, "case name");
          if (why !== null) problems.push(`${at}.name: ${why}`);
          checkSteps(c.lines, `${at}.lines`);
        });
        break;
      case "reveal":
        checkSource(b.answer.source, `${path}.answer.source`, true);
        break;
      case "excerpt": {
        const ref = { note: b.note, claim: b.claim };
        const why = refProblem(ref);
        if (why !== null) problems.push(`${path}: ${why}`);
        else if (claimOf(ref)?.basis.kind !== "quote") problems.push(`${path}: claim ${b.claim} of note ${b.note} has no quoted passage to show; use a claim whose basis is a quote`);
        break;
      }
      case "question":
        questions += 1;
        checkSource(b.source, `${path}.source`, false);
        problems.push(...checkQuestion(b, path));
        break;
    }
  });
  // A re-teach's practice questions are the Teacher's to judge, so it has no count to meet.
  if (options.countQuestions === false) return problems;
  if (questions < MIN_QUESTIONS) problems.push(`blocks: the lesson has ${questions === 0 ? "no question" : "one question"}; it needs ${MIN_QUESTIONS} to ${MAX_QUESTIONS} questions for the user to answer`);
  if (questions > MAX_QUESTIONS) problems.push(`blocks: ${questions} questions is too many; a lesson asks ${MIN_QUESTIONS} to ${MAX_QUESTIONS}`);
  return problems;
}

/** The problems with one question's answer key. */
function checkQuestion(q: TeacherQuestion, path: string): string[] {
  const problems: string[] = [];
  const a = q.answer;
  const duplicates = (texts: readonly string[], what: string): void => {
    const seen = new Set<string>();
    for (const t of texts) {
      const key = looksLike(t);
      if (seen.has(key)) problems.push(`${path}.answer: two ${what} look the same ("${t}")`);
      seen.add(key);
    }
  };
  if (a.format === "pick") {
    const right = a.options.filter((o) => o.right).length;
    if (right !== 1) problems.push(`${path}.answer: a pick needs exactly one right option, found ${right}`);
    duplicates(a.options.map((o) => o.text), "options");
  } else if (a.format === "select_all") {
    if (!a.items.some((i) => i.in)) problems.push(`${path}.answer: a select_all needs at least one item that is in`);
    duplicates(a.items.map((i) => i.text), "items");
  } else {
    if (a.steps.length > ORDER_PIECES_GUARD) problems.push(`${path}.answer.steps: ${a.steps.length} pieces is far more than any order question needs (more than ${ORDER_PIECES_GUARD}); the answer looks broken`);
    duplicates(a.steps, "steps");
  }
  return problems;
}

/**
 * The runaway guards that apply anywhere in the answer: a piece of text past `TEXT_GUARD`, and a line citing more
 * than `CITED_CLAIMS_GUARD` claims. They are checked here, not in the schema, so the Teacher never sees them as sizes.
 */
function runawayProblems(value: unknown, path: string, problems: string[]): void {
  if (typeof value === "string") {
    if (value.length > TEXT_GUARD) problems.push(`${path}: ${value.length} characters is far longer than any one piece of a lesson needs (more than ${TEXT_GUARD}); the answer looks broken`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => runawayProblems(v, path === "" ? String(i) : `${path}.${i}`, problems));
  } else if (value !== null && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      const at = path === "" ? key : `${path}.${key}`;
      if (key === "refs" && Array.isArray(v) && v.length > CITED_CLAIMS_GUARD) problems.push(`${at}: ${v.length} cited claims is far more than one line needs (more than ${CITED_CLAIMS_GUARD}); the answer looks broken`);
      runawayProblems(v, at, problems);
    }
  }
}

/**
 * The shape the call layer hands the Teacher: the schema, and the checks above for this lesson's notes. With `codeRuns`
 * (a call that has the code tool) a worked-out source may say "checked", and the checks hold it against those runs.
 */
export function lessonShape(ctx: LessonContext, onProblems?: (problems: string[]) => void, codeRuns?: CodeRuns) {
  return defineShape({
    name: "write_lesson",
    description: "Give the finished lesson on this concept, as blocks. Call it once, when the lesson is complete.",
    schema: codeRuns === undefined ? (lessonSchema as typeof lessonSchemaWithCode) : lessonSchemaWithCode,
    extraChecks: (value) => {
      // The whole answer goes in, so the runaway guards cover the win, the goal line and "taught" as well as the blocks.
      const problems = checkLesson(value, ctx, codeRuns === undefined ? {} : { codeRuns });
      const places = lessonFigurePlaces(value.blocks);
      // The lines under the lesson's title and the record of what it taught are plain words, where no figure can be drawn.
      const top = [{ where: "the win line", text: value.win }, { where: "the goal line", text: value.goalLine }, { where: "taught", text: value.taught }];
      problems.push(...askProblems(value.figures, places.parts, [...top, ...places.elsewhere], ctx.figures ?? NO_FIGURES));
      problems.push(...alsoUsesProblems(value.alsoUses, ctx.ideas, "the lesson"));
      if (problems.length > 0) onProblems?.(problems);
      return problems;
    },
  });
}

// ---- From what the Teacher wrote to the lesson as shown -------------------------------

/** A small seeded random generator, so the same lesson always shuffles the same way. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

export const SAME_ORDER = (a: readonly string[], b: readonly string[]): boolean => a.every((x, i) => x === b[i]);

/**
 * The value each choice stands for when every choice is a plain number ("0", "1,000", "$-2$", "1.5") or a step ("Step 3"), else
 * null. Such choices are shown from the smallest up instead of shuffled, as test writers order numbers (M24.3): Review's questions always
 * were, and lessons' too from 2026-12-21 (the user), after a shuffled choice "Step 3" stood second and took the answer key 2.
 */
export function naturalOrder(texts: readonly string[]): number[] | null {
  const values = texts.map((t) => /^\s*(?:step\s+)?\$?\s*([-+]?\d[\d,]*(?:\.\d+)?)\s*\$?\s*$/i.exec(t)?.[1]?.replace(/,/g, ""));
  return texts.length > 0 && values.every((v) => v !== undefined && Number.isFinite(Number(v))) ? values.map(Number) : null;
}

/** The choices from the smallest value up when they are all numbers or steps (naturalOrder), otherwise shuffled. */
export function arranged<T extends { text: string }>(choices: readonly T[], random: () => number): T[] {
  const values = naturalOrder(choices.map((c) => c.text));
  if (values === null) return shuffled(choices, random);
  return choices.map((c, i) => ({ c, v: values[i] as number })).sort((a, b) => a.v - b.v).map(({ c }) => c);
}

function buildQuestion(q: TeacherQuestion, id: string, seed: string): Question {
  const random = seededRandom(`${seed}:${id}`);
  const a = q.answer;
  let body: QuestionBody;
  if (a.format === "pick") {
    // A hint is kept only on a wrong option: on the key it would be shown nowhere.
    const options = a.options.map((o, i) => ({ id: `o${i + 1}`, text: o.text, right: o.right, feedback: o.feedback, ...(o.right || o.hint === undefined ? {} : { hint: o.hint }) }));
    body = { format: "pick", options: arranged(options, random) };
  } else if (a.format === "select_all") {
    const items = a.items.map((it, i) => ({ id: `i${i + 1}`, text: it.text, in: it.in, why: it.why }));
    body = { format: "select_all", items: arranged(items, random) };
  } else {
    const key = a.steps.map((_, i) => `p${i + 1}`);
    const pieces = a.steps.map((t, i) => ({ id: key[i] as string, text: t }));
    let shown = shuffled(pieces, random);
    // The shuffle must not hand the user the answer.
    for (let tries = 0; tries < 10 && SAME_ORDER(shown.map((p) => p.id), key); tries++) shown = shuffled(pieces, random);
    if (SAME_ORDER(shown.map((p) => p.id), key)) shown = [...pieces.slice(1), pieces[0] as (typeof pieces)[number]];
    body = { format: "order", pieces: shown, key, feedback: a.feedback };
  }
  return { id, stem: q.stem, source: toSource(q.source), explanation: q.explanation, body };
}

export function toSource(s: TeacherSource): LessonSource {
  switch (s.type) {
    case "note":
      return { type: "note", refs: s.refs.map((r) => ({ note: r.note, claim: r.claim })) };
    case "note-text":
      return { type: "note-text", note: s.note, ...(s.words === undefined || s.words.trim() === "" ? {} : { words: s.words.trim() }) };
    case "computed":
      return { type: "computed", how: s.how, ...(s.checked === true ? { checked: true as const } : {}) };
    case "beyond":
      return { type: "beyond" };
  }
}

/**
 * The note's words may omit Markdown emphasis, formula delimiters and anchors. Preserve word
 * boundaries so that a different phrase cannot be attributed to the note.
 */
export function keepNoteWords(s: LessonSource, notes: ReadonlyMap<string, NoteContext>): LessonSource {
  if (s.type !== "note-text" || s.words === undefined) return s;
  const body = notes.get(s.note)?.body;
  const plain = (text: string): string => text.replace(/⟦c\d+⟧|\*\*|[`$]/g, "");
  const holds = body !== undefined && locateQuote(plain(body), plain(s.words), "words") !== null;
  return holds ? s : { type: "note-text", note: s.note };
}

export function refsOf(s: LessonSource): ClaimRef[] {
  return s.type === "note" ? s.refs : [];
}


export function citationFor(ref: ClaimRef, ctx: LessonContext): Citation {
  const note = ctx.notes.get(ref.note) as NoteContext;
  const claim = note.claims.claims.find((c) => c.id === ref.claim) as Claim;
  const span = claimSpans(note.body).find((s) => s.id === claim.id);
  const base = {
    ref: { note: ref.note, claim: ref.claim },
    noteTitle: note.title,
    claimText: span === undefined ? "" : note.body.slice(span.start, span.anchorStart).trim(),
  };
  // The same mark the Library shows for this claim (src/shared/claim-marks.ts).
  const names: Record<string, SourceName> = Object.fromEntries(note.sources.map((s) => [s.id, { short: s.id, kind: s.kind }]));
  const mark = claimMarks(note.claims, { ...names, ...ctx.sourceNames }).find((m) => m.id === claim.id)?.text ?? "";
  const basis = claim.basis;
  if (basis.kind === "computed") return { ...base, mark, basis: "computed", detail: basis.detail };
  if (basis.kind === "reasoned") {
    // The premises as the note states them now, so the lesson keeps what its reasoning rested on even after the note changes.
    const spans = claimSpans(note.body);
    const premises = basis.from.flatMap((id) => {
      const s = spans.find((x) => x.id === id);
      return s === undefined ? [] : [{ claim: id, sentence: note.body.slice(s.start, s.anchorStart).trim() }];
    });
    return { ...base, mark, basis: "reasoned", from: basis.from, premises };
  }
  const saved = ctx.readSource(basis.source);
  // The text around the quote, found by its words (on the claim's page of a PDF); when the saved text does not hold the quote, only
  // the quote as given is shown.
  const passage = saved === null ? null : quotePassage(saved, basis.quote, PASSAGE_CONTEXT, basis.page);
  const title = ctx.sourceTitles?.[basis.source]?.trim() ?? "";
  const url = ctx.sourceUrls?.[basis.source]?.trim() ?? "";
  const kind = ctx.sourceNames?.[basis.source]?.kind;
  const quote = {
    sourceId: basis.source,
    ...(title === "" ? {} : { sourceTitle: title }),
    ...(passage ?? { text: cleanText(basis.quote), before: "", after: "" }),
    ...(basis.page === undefined ? {} : { page: basis.page }),
    ...(url === "" ? {} : { url }),
    ...(kind === undefined ? {} : { kind }),
    found: passage !== null,
  };
  return { ...base, mark, basis: "quote", quote };
}

/** The lesson as it will be shown and saved. The Teacher's output must have passed `checkLesson`. */
export function buildLesson(out: TeacherLesson, ctx: LessonContext): Lesson {
  let questionNumber = 0;
  const sourceOf = (s: TeacherSource): LessonSource => keepNoteWords(toSource(s), ctx.notes);
  const lineOf = (s: TeacherLine): Line => ({ text: s.text, source: sourceOf(s.source), ...(s.title === undefined ? {} : { title: s.title.trim() }) });
  const blocks: LessonBlock[] = out.blocks.map((b: TeacherBlock): LessonBlock => {
    switch (b.kind) {
      case "text":
        return { kind: "text", text: b.text, source: sourceOf(b.source), ...(b.role === undefined ? {} : { role: b.role }), ...(b.title === undefined ? {} : { title: b.title.trim() }) };
      case "heading":
        return { kind: "heading", text: b.text.trim(), ...(b.level === 2 ? { level: 2 as const } : {}) };
      case "example":
        if (b.text !== undefined) return { kind: "example", title: b.title, text: b.text, source: sourceOf(b.source) };
        return b.steps !== undefined
          ? { kind: "example", title: b.title, steps: b.steps.map(lineOf) }
          : { kind: "example", title: b.title, cases: b.cases.map((c) => ({ name: c.name.trim(), lines: c.lines.map(lineOf) })) };
      case "reveal":
        return { kind: "reveal", prompt: b.prompt, answer: { text: b.answer.text, source: sourceOf(b.answer.source) } };
      case "excerpt":
        return { kind: "excerpt", ref: { note: b.note, claim: b.claim } };
      case "question":
        questionNumber += 1;
        const question = buildQuestion(b, `q${questionNumber}`, ctx.concept.id);
        return { kind: "question", question: { ...question, source: keepNoteWords(question.source, ctx.notes) } };
    }
  });

  const citations: Record<string, Citation> = {};
  const cite = (ref: ClaimRef): void => {
    const key = citationKey(ref);
    if (citations[key] === undefined) citations[key] = citationFor(ref, ctx);
  };
  for (const b of blocks) {
    if (b.kind === "heading") continue;
    if (b.kind === "text") refsOf(b.source).forEach(cite);
    else if (b.kind === "example") exampleLines(b).forEach((s) => refsOf(s.source).forEach(cite));
    else if (b.kind === "reveal") refsOf(b.answer.source).forEach(cite);
    else if (b.kind === "question") refsOf(b.question.source).forEach(cite);
    else cite(b.ref);
  }

  // A note cited by its own words is a numbered source in the window, named by its title.
  const noteTitles: Record<string, string> = {};
  const noteTextOf = (s: LessonSource): void => {
    if (s.type === "note-text") noteTitles[s.note] = ctx.notes.get(s.note)?.title ?? s.note;
  };
  for (const b of blocks) {
    if (b.kind === "text") noteTextOf(b.source);
    else if (b.kind === "example") exampleLines(b).forEach((s) => noteTextOf(s.source));
    else if (b.kind === "reveal") noteTextOf(b.answer.source);
    else if (b.kind === "question") noteTextOf(b.question.source);
  }

  return {
    conceptId: ctx.concept.id,
    conceptTitle: ctx.concept.title,
    subject: ctx.concept.subject,
    win: out.win,
    goalLine: out.goalLine.trim() === "" ? null : out.goalLine.trim(),
    taught: out.taught,
    blocks,
    citations,
    ...(Object.keys(noteTitles).length === 0 ? {} : { noteTitles }),
  };
}

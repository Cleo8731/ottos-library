// The Practice item writer (PD-17, PD-18, PD-19): the job "Practice item writing" turns an entry's next place on its ladder into an item the
// user can do: the statement, the minutes, a first nudge, the reference solution with its key points, the answer key where there is
// one, and for the code box the parts the tests need. Code checks the answer inside the same call, so a bad answer goes back to the
// writer once (a second refusal fails the call). The item keeps its basis (what its key rests on, PD-18), its writer (R14), what the
// writer was given, and the spec the rung gave.
//
// An outside problem the app cannot read needs no call: its item is the problem's name and link, and the user pastes the statement
// (step 1c). A bank problem with no solution gets a reference the writer writes, marked as the app's own (P-9).
import * as z from "zod/v4";
import { runModelCall, type CallDeps, type CallOutcome } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import type { Outage } from "../calls/outage.ts";
import { systemClock, type Clock } from "../clock.ts";
import { declaredTests } from "../containers/code-tests.ts";
import { checkedClaimProblem, openCodeTool, referenceRunProblems, withCodeRules, type CodeRuns, type TestRuns } from "../containers/code-tool.ts";
import { languageById } from "../containers/languages.ts";
import type { StudyDb } from "../db.ts";
import { learnerLines, lessonLearner } from "../teach/learner-context.ts";
import { conceptRow } from "../librarian/state.ts";
import { preparingWith } from "./goal-scope.ts";
import { noteSection } from "../teach/prompt.ts";
import type { NoteContext } from "../teach/lesson-shape.ts";
import type { NoteStore } from "../notes/store.ts";
import { codeBoxStatus, codePartsProblems } from "./code-item.ts";
import { latestEntryAssessment } from "./conversation.ts";
import { gatherWriterInput, writerNote } from "../review/writer-input.ts";
import type { CallAttachment } from "../calls/call-types.ts";
import type { PageDeps } from "../sources/page.ts";
import type { PastAssessment, WriterNote } from "../../shared/review.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import { groundedEditor, keyAnswer, onlyFormula, splitQuantity, type StructuredEditor } from "../../shared/answer-record.ts";
import { copyKey, locateQuote } from "../../shared/locate-quote.ts";
import { onlyMatrixCells } from "../../shared/final-answer.ts";
import { SYMBOL_GROUP_NAMES } from "../../shared/symbols.ts";
import { partSetList } from "../parts/store.ts";
import { NOTATION_NAMES } from "../../shared/notations.ts";
import type { PartSet } from "../../shared/part-sets.ts";
import { ANSWER_KINDS, type AnswerKindName, type Basis, type CodeParts, type ItemContent, type ItemSource } from "../../shared/practice-lists.ts";
import { compareFinal, isNumericKey, sameLatex } from "./answer-key.ts";
import { problemFile, fromText, whereInFile } from "./files-store.ts";
import { imageForModel, readImage } from "./images.ts";
import { attemptsOf, insertItem, waitingItem, type AttemptRow, type ItemRow } from "./items.ts";
import { releaseProblem, reserveProblem, type Reservation } from "./exposure.ts";
import type { ItemPlan } from "./ladder.ts";
import { readPageTool } from "./page-tool.ts";
import { PageReads } from "./shapes.ts";
import { bankOf, checkingHolders, brokenOf, courseConcepts, entryById, entryByKey, hostOf, rungsOf, sourcesOf, type BankRow, type EntryRow } from "./store.ts";
import { nextPlanOf, partnerChecks, partnerSkills, recordedNeeds } from "./partners.ts";
import { markWeakAnswered, weakForWriter, type WeakForWriter } from "./weak.ts";
import { WORKSPACE_LABEL } from "../../shared/practice.ts";
import { itemFigures } from "../../shared/figures.ts";
import { FIGURE_HOW, NO_FIGURES, askProblems, figureAsksSchema, figuresSection, marksIn, textsIn, type FigureChoices } from "../figures/asks.ts";
import type { TextFigures } from "../figures/figures.ts";
import type { KeptText } from "../figures/kept.ts";
import { FIGURE_NAME, figureMarks } from "../../shared/figures.ts";

// ---- What the writer hands back ---------------------------------------------------------------------

// No field has a longest length and no list a largest size: how long an item is and how many key points it has are the writer's to
// decide (the user, 2026-11-27: no limit on what the user gets).
const text = prose.trim().min(1);
/** A file's text, kept exactly as given (a test program or a solution is run as written, so its spaces are not trimmed). */
const fileText = z.string().refine((s) => s.trim() !== "", "must not be empty");

/**
 * The box the learner gives a final answer in (stage C of "Answers that fit the problem", docs/later.md; the user, 2026-12-18): the plain
 * box, or one of the app's own, given only what the problem gives (shared/answer-record.ts, `AnswerEditor`).
 */
const answerEditorSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("text") }).describe("The plain box of several lines, with symbols, formulas and tables: for a word, a name, words, an answer of formulas and words together, or any answer the other boxes do not fit."),
    z.object({ kind: z.literal("formula") }).describe("The formula box, where one formula is built as it is drawn: for an answer that is one expression or one equation."),
    z
      .object({
        kind: z.literal("drawing"),
        on: z
          .string()
          .regex(FIGURE_NAME)
          .nullable()
          .describe("When the answer is drawn over one of the problem's figures (marked up, completed, labelled): that figure's id, as its mark in the statement writes it, such as f1. Otherwise null: a blank page."),
        notation: z
          .enum(NOTATION_NAMES)
          .nullable()
          .default(null)
          .describe("A standard text notation the field writes such a drawing in, which the learner may type the drawing in instead of drawing it: fen (a chess position), smiles (a molecule), abc (a tune in staff notation), dot (a graph of nodes and edges), netlist (a circuit). Null when there is none."),
      })
      .describe("A drawing, on a page of the app's pad or as a photo of paper: for an answer that is a sketch, a graph, a diagram, or one of the problem's figures marked up."),
    z
      .object({
        kind: z.literal("number"),
        unit: z.enum(["none", "learner", "given"]).describe("none: a number with no unit. learner: the learner gives the unit, in a box of its own after the number (finding or choosing the unit is part of the work). given: the statement states the unit the answer is in, and it stands after the box."),
        givenUnit: text.nullable().describe("For unit given: the unit, written exactly as the statement writes it. Otherwise null."),
      })
      .describe("One number, and its unit apart from it."),
    z
      .object({
        kind: z.literal("values"),
        order: z.enum(["in_order", "any_order"]).describe("in_order when each value has its place (a point's coordinates, the unknowns in an order the statement sets); any_order when the order does not matter (the solutions of an equation)."),
        count: z.number().int().min(1).nullable().describe("How many values, only when the statement says how many. Otherwise null: the learner adds as many as they find."),
        labels: z.array(text).min(1).nullable().describe("The name of each place, only when the statement names them (x, y, z), as it names them; the order is then in_order. Otherwise null."),
      })
      .describe("Several values, one box each."),
    z
      .object({
        kind: z.literal("grid"),
        look: z.enum(["matrix", "table"]).describe("matrix: entries in brackets; table: cells under optional headings."),
        rows: z.number().int().min(1).nullable().describe("The rows (not counting a table's headings), only when the statement states the size. Otherwise null: the learner sets them."),
        columns: z.number().int().min(1).nullable().describe("The columns, only when the statement states the size. Otherwise null: the learner sets them."),
        divider: z.number().int().min(1).nullable().describe("For a matrix the statement gives with a dividing line: the column the line stands after. Otherwise null: the learner may draw one."),
        headings: z.array(text).min(1).nullable().describe("For a table: its column headings, only when the statement gives them, as it writes them. Otherwise null."),
        given: z.array(z.array(prose)).min(1).nullable().describe("The cells of a matrix or table the statement gives to complete, row by row (a table's headings not included), with \"\" for each cell the learner fills. Otherwise null."),
      })
      .describe("A matrix or a table of cells."),
  ])
  .nullable()
  .default(null);

/** The bases a writer may name for an item it writes (PD-18). "none" is the item of an outside problem the app cannot read, which no call makes. */
const WRITER_BASES = ["source_solution", "code_run", "tests_passed", "outside_site", "writer_answer", "key_points"] as const;

export const itemOutputSchema = z.object({
  statement: text.describe("The problem as the user reads it, in Markdown with maths between dollar signs and code in fenced blocks. It is complete: it states every condition the key depends on. For a problem on an outside site, the statement as the page gives it."),
  minutes: z.number().int().min(1).describe("About how many minutes this takes the user, as a whole number."),
  nudge: text.describe("A first nudge for a user with no idea where to start: what to notice, never the method and never the answer."),
  reference: text.describe("The reference solution, worked step by step, so a judge can read the user's work beside it and the user can read it after."),
  keyPoints: z.array(text).min(1).describe("The key points of a good answer: what any good answer covers (the judge scores the user's work by them, and the user ticks them). One short sentence each. For open work they are what any good answer covers, not one right answer."),
  costs: z
    .object({ time: text, space: text })
    .nullable()
    .describe("The reference's time and space cost, only when how fast it runs or how much memory it uses is part of what this item practises (an algorithm or data-structure problem). A learner whose approach is slower is then not passed, so give costs only for such an item. Null for every other item, including a code item whose point is not speed."),
  codeAnswer: z
    .boolean()
    .nullable()
    .describe("For an item done on an outside site: true when the answer the learner hands in is code (a programming problem), false when it is words, a number or a worked answer (a language exercise, a science or maths problem, an essay). Otherwise null."),
  answerKey: z
    .array(text)
    .nullable()
    .describe("When the item's checks include answer_key: the complete answer as plain strings in the form the problem asks for, which the app compares with the user's answer. Several entries are all required: in any order, except in a values box whose order is in_order, where they are in that order. Never list other spellings or forms of one answer as separate entries. Otherwise null."),
  answerKind: z
    .object({
      kind: z.enum(ANSWER_KINDS).describe("What the key is: number (a value with no unit typed: 0.25, 1/4, -3), quantity (a value typed with its unit: 18 km/h), text (a word, name, symbol or short exact answer: Co), expression (a formula or equation: x^2 + 2x), values_in_order (values that keep their order: a point (2, 3), a sequence; one entry in the text box, one entry for each value in a values box), values_any_order (several entries, all needed, in any order), matrix (a matrix, its entries in their places), table (a table, its cells in their places), meaning (a short answer in words, right by what it says), or drawing (a drawing, right by what it shows)."),
      several: z.boolean().describe("True only when the problem has more than one right answer and the key is one of them (\"Give one prime number between 10 and 20\"). False when the key is the only right answer."),
      form: text.nullable().describe("The form the problem asks the answer in (said in handIn), in a few words (\"a decimal rounded to 3 decimal places\", \"in metres per second, as a number only\", \"expanded\"); null when any correct form of the answer is right."),
    })
    .nullable()
    .default(null)
    .describe("When the item is done in the app (typed, or on paper) and its checks include answer_key: what kind of answer the key is, whether other answers are right too, and the form asked for. The judge reads the learner's final answer by it. Otherwise null."),
  handIn: text
    .nullable()
    .default(null)
    .describe("For an item done in the app (typed, or on paper): how to answer, shown in a box of its own under the statement. The parts the answer must have, its form and length, and every requirement on it (a unit, a rounding, an order), to the learner in one to three short sentences; never the answer. Null when the question leaves nothing to say about the answer, and for every other item."),
  answerExample: text
    .nullable()
    .default(null)
    .describe("For a final answer in the plain or formula box that needs an example, a different problem's answer exactly as entered, with no lead-in. Use bare LaTeX in the formula box. Never share a value with the problem or the key, or a word of the key that the question does not give. Otherwise null."),
  answerEditor: answerEditorSchema.describe("When the item is done in the app (typed, or on paper) and its checks include answer_key: the box the learner gives the final answer in, by the rules for the answer box. Null for every other item."),
  symbols: z
    .array(z.enum(SYMBOL_GROUP_NAMES as [string, ...string[]]))
    .min(1)
    .nullable()
    .default(null)
    .describe("When the item is done in the app (typed, or on paper): the groups of the app's Symbols picker the learner needs for this problem's working or answer, most needed first; they then come first in the picker, and every other group stays. Null when the usual order serves, and for every other item."),
  // A listed name can include the drawing kind in brackets after the original name.
  parts: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .default(null)
    .describe("Only with the drawing box for a field's standard symbols or pieces. Give a listed set's exact name when it fits, otherwise a short name starting with a capital (\"Circuit symbols\", \"Chess board and pieces\"). Null for a free drawing or a figure marked up, and for every other item."),
  partsKind: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .nullable()
    .default(null)
    .describe("With parts, the specific kind of drawing this problem asks for. Use a listed kind exactly when it fits. For Graph distinguish network, plot and chart. Otherwise null."),
  partsNeeded: z
    .array(z.string().trim().min(1).max(60))
    .min(1)
    .nullable()
    .default(null)
    .describe("Only with parts: each part a right answer is drawn with that the set does not hold under any name (for a new kind of set, each part a right answer is drawn with), named as the field names it, with its colour or kind where the field tells such parts apart (\"Black knight\", \"Ammeter\"). Single parts only, never an arrangement. The app adds them to the set before the problem is served. Null when the set holds every part a right answer needs."),
  showWork: text
    .nullable()
    .default(null)
    .describe("When the item is done in the app and its checks include both answer_key and judge: the part of the method the learner must show besides the final answer, in a short line that the statement also asks for (\"how conservation of energy gives the speed at B\"). Null for every other item."),
  basis: z.enum(WRITER_BASES).describe("What the key rests on: source_solution (the solution the source gave for the problem served as itself), code_run (a value you worked out with run_code in this call, printed as the last line of a run that finished cleanly), tests_passed (the code box's reference solution passed every declared test when you ran exactly these files with run_tests), outside_site (the outside site's own judge checks the work; the item has no key of its own), writer_answer (your own working; it will be shown as 'the writer's answer, not checked'), key_points (open work: the key points are the key)."),
  code: z
    .object({
      language: z.string().trim().min(1).describe("The code box's language, by its id."),
      testProgram: fileText.describe("The whole test program. It loads the user's file, runs the tests and prints one marked line for each test, as the rules for the code box say. It prints nothing else of its own."),
      solution: fileText.describe("The reference solution as the user's file: the whole file, the code that passes every test. It is never shown to the user while they work."),
      starter: z.string().nullable().describe("The file the user's editor opens with: the signature and a stub with the work left to do, or null for an empty file. It is not the solution."),
      exampleTests: z.array(text).min(1).describe("The example tests, which the user sees and may Run: each as one short line with the call and what it should give. They are e1, e2, ... in this order, and the test program must report each by that id."),
      hiddenTests: z.array(text).describe("The hidden tests, which only Submit runs: the kind of case each checks, one short line each (for example 'a list with one item', 'a large input that only the intended approach finishes in time'). They are h1, h2, ... in this order. The user is told this line when the test fails, never its input, so do not put the input in it."),
      dataFiles: z.array(z.object({ name: z.string().trim().min(1), content: z.string() })).describe("Small data files the code reads (a CSV file, for example), each with its name and contents; an empty list when there are none."),
    })
    .nullable()
    .describe("For an item done in the code box: its parts. Otherwise null."),
  alsoUses: z
    .array(z.string().trim().min(1))
    .nullable()
    .optional()
    .describe("For a problem you write, when the request lists the course's ideas: the keys of the course's other ideas that finding its answer needs, found by going through your solution, or an empty list when it needs none. Never an idea the learner has not learned yet. A mixed problem names at least one of the skills offered for it. Otherwise null."),
  methodPoint: z
    .number()
    .int()
    .min(1)
    .nullable()
    .default(null)
    .describe("When the item is judged and its statement requires a method: the number of the key point that names that method, from 1. Work that does not cover that point does not pass. Null for every other item."),
  figures: figureAsksSchema,
});

export type ItemOutput = z.infer<typeof itemOutputSchema>;

/** What the checks need to know about the item being written. */
export interface ItemCheckContext {
  spec: ItemSpec;
  /** The problem of an outside site or the bank that the writer must read with read_page, as its address; null for a problem the app writes. */
  readFrom: string | null;
  /** The bank problem's own solution is among what the writer was given. */
  hasSourceSolution: boolean;
  /** The language of the code box when the item is done there. */
  codeLanguage: string | null;
  /** What read_page did in this call, by site and by address. */
  reads: PageReads;
  /** The runs of run_code in this call; absent when the call has no code tool. */
  runs: CodeRuns | undefined;
  /** The runs of run_tests in this call (a code box item); absent when the call has no such tool. */
  tests?: TestRuns | undefined;
  /** The statement is a problem's saved words, which code puts into the item whatever the writer gives (a problem of the user's own files, or one the user pasted). */
  savedStatement?: string | null;
  /** Which figures the item may use; without it, none. */
  figures?: FigureChoices;
  /** For a mixed problem the app writes: the keys of the other skills it may draw on. When there are some, it must name at least one of them. */
  mixedOffers?: readonly string[];
  /**
   * For a problem the app writes for a skill: the course's other ideas. It names the ones its answer needs, and never one the learner has not
   * learned. Absent for a capstone, a problem the app does not write and a course with no list of ideas.
   */
  courseIdeas?: CourseIdeas;
  /** The statements this one must not copy: the earlier items it varies, the problem it replaces and a bank problem it is modelled on. */
  earlier?: readonly string[];
  /** The kind of the item's rung (plain, disguised, mixed and the rest); absent where it does not matter. */
  rungKind?: string;
}

/** The bases an item's checks allow (PD-18): each check's key has its own way of being trusted. */
export function allowedBases(checks: readonly string[], hasSourceSolution: boolean): Basis[] {
  if (checks.includes("tests")) return ["tests_passed"];
  if (checks.includes("outside_verdict")) return ["outside_site"];
  // A problem served as itself with the file's own solution rests on that solution: the app writes a reference only when the file has none (P-9).
  if (hasSourceSolution) return ["source_solution"];
  if (checks.includes("answer_key")) return ["code_run", "writer_answer"];
  return ["key_points"];
}

/** The problems code finds in a written item, one plain sentence each; none when it may be kept. */
export function checkItemOutput(out: ItemOutput, ctx: ItemCheckContext): string[] {
  const problems: string[] = [];
  const checks = ctx.spec.checks;
  if (out.statement.length < 20 && ctx.savedStatement == null) problems.push("statement: the statement is too short to be a whole problem.");
  if ((checks.includes("judge") || checks.includes("ticks")) && out.keyPoints.length < 2) problems.push("keyPoints: a problem that is judged or ticked needs at least two key points.");
  if (new Set(out.keyPoints.map((p) => p.toLowerCase())).size !== out.keyPoints.length) problems.push("keyPoints: two key points are the same.");

  if (checks.includes("answer_key")) {
    if (out.answerKey === null || out.answerKey.length === 0) problems.push('answerKey: the item\'s checks include answer_key, so give the answer key.');
  } else if (out.answerKey !== null) problems.push("answerKey: this item has no answer_key check, so answerKey must be null.");
  problems.push(...answerKindProblems(out, ctx));
  problems.push(...handInProblems(out, ctx));
  problems.push(...editorProblems(out, ctx));

  const allowed = allowedBases(checks, ctx.hasSourceSolution);
  if (!allowed.includes(out.basis)) problems.push(`basis: "${out.basis}" does not fit this item. For its checks (${checks.join(", ")}) use one of: ${allowed.join(", ")}.`);
  // A number, fraction or quantity is something code can work out, so with the tool in this call the writer's own answer is not enough for
  // one (PD-18, PD-19).
  if (out.basis === "writer_answer" && ctx.runs !== undefined && out.answerKey !== null && calculableKey(out.answerKey, out.answerKind?.kind ?? null)) {
    problems.push('basis: the answer key is a number, a fraction, a quantity or a matrix of numbers, which code can work out. Work it out with run_code in this call and use the basis "code_run". "writer_answer" is only for an answer code cannot work out.');
  }
  if (out.basis === "code_run") {
    const claim = checkedClaimProblem(ctx.runs, "basis");
    if (claim !== null) problems.push(claim.replace('the working is marked "checked"', `the basis is "${out.basis}"`).replace(', or leave "checked" out.', ", or use another basis."));
    else if (out.answerKey !== null && out.answerKey.length > 0) {
      // Values kept in order (a price then a quantity, a point's x then y) must be printed in that order (the agent, 2026-12-18).
      const printed = printedKeyProblem(ctx.runs as CodeRuns, out.answerKey, out.answerEditor?.kind === "values" && out.answerEditor.order === "in_order");
      if (printed !== null) problems.push(printed);
    }
  }
  if (out.answerKey !== null && out.answerKey.length > 0) problems.push(...keyFormProblems(out, ctx));

  if (ctx.spec.workspace === "code_box") {
    if (out.code === null) problems.push("code: this item is done in the code box, so give its code parts (the test program, the example tests, the hidden tests and the data files).");
    else if (ctx.codeLanguage !== null && out.code.language !== ctx.codeLanguage) problems.push(`code.language: this item's code box is ${ctx.codeLanguage}.`);
    else if (checks.includes("tests")) {
      // The tests are the key (PD-18): the reference solution must pass every one of them, in a run the app watched in this call.
      const language = languageById(out.code.language);
      if (language === null) problems.push(`code.language: "${out.code.language}" is not a language the code box runs.`);
      else {
        problems.push(...codePartsProblems(out.code, language));
        if (out.basis === "tests_passed") problems.push(...referenceRunProblems(ctx.tests, language, out.code.solution ?? "", out.code.testProgram, out.code.dataFiles, declaredTests(out.code)));
      }
    }
  } else if (out.code !== null) problems.push("code: this item is not done in the code box, so code must be null.");

  if (ctx.spec.workspace === "outside_site") {
    if (out.codeAnswer === null) problems.push("codeAnswer: this item is done on an outside site, so say whether the answer the learner hands in is code (true) or words, a number or a worked answer (false).");
  } else if (out.codeAnswer !== null) problems.push("codeAnswer: this item is not done on an outside site, so codeAnswer must be null.");

  // A figure's line stands in the statement or in the reference solution.
  problems.push(
    ...askProblems(
      out.figures,
      [out.statement, out.reference],
      [{ where: "the nudge, a key point, the answer key or the code", text: textsIn([out.nudge, out.keyPoints, out.costs, out.answerKey, out.code]).join("\n") }],
      ctx.figures ?? NO_FIGURES,
    ),
  );

  problems.push(...alsoUsesProblems(out, ctx));
  problems.push(...methodPointProblems(out, ctx));

  if (ctx.readFrom !== null && !ctx.reads.readPage(ctx.readFrom)) {
    problems.push(`statement: the problem is at ${ctx.readFrom}. Read that page with read_page in this call, check its title, examples and constraints, and give the statement as the page gives it; never write an outside problem from memory.`);
  }
  if (writesOwn(ctx)) {
    if ((ctx.earlier ?? []).some((e) => copyKey(e) === copyKey(out.statement))) {
      problems.push("statement: it repeats, word for word, a problem it varies, replaces or is modelled on. Keep the idea and the kind of work, give the learner new givens or a new setting, and work out the answer for them.");
    }
  }
  return problems;
}

/** The course's other ideas, by key and title, as a problem the app writes for a skill is given them. */
export interface CourseIdeas {
  /** The ones the learner has: learned (`partnerChecks`), or built on by the skill's own note. */
  open: { key: string; title: string }[];
  /** The ones the learner has not learned yet: finding the answer never needs one of these. */
  unlearned: { key: string; title: string }[];
}

/**
 * The problems with the course's other ideas a written problem names as needed (the user, 2026-12-16: a problem asks only for what the
 * learner was taught). In a course with a list of ideas every problem the app writes names them, from that list and never an unlearned
 * one; a mixed problem names at least one of the skills offered for it.
 */
function alsoUsesProblems(out: ItemOutput, ctx: ItemCheckContext): string[] {
  const problems: string[] = [];
  const ideas = ctx.courseIdeas;
  const offers = ctx.mixedOffers ?? [];
  const named = out.alsoUses ?? [];
  if (ideas !== undefined && out.alsoUses == null) problems.push("alsoUses: name, by key, the course's other ideas that finding the answer needs, found by going through your solution, or give an empty list when it needs none.");
  else if (offers.length > 0 && !named.some((k) => offers.includes(k))) problems.push(`alsoUses: this is a mixed problem, so it uses at least one other skill the learner has started. Name the ones its answer needs, by key: ${offers.join(", ")}.`);
  for (const k of named) {
    const late = ideas?.unlearned.find((i) => i.key === k);
    if (late !== undefined) problems.push(`alsoUses: finding the answer needs "${late.title}" (${k}), which the learner has not learned yet. Change the problem so that it does without that idea, keep its insight and difficulty, and work it again.`);
    else if (ideas !== undefined && !ideas.open.some((i) => i.key === k)) problems.push(`alsoUses: "${k}" is not one of the course's other ideas. Name only keys from the lists in the request.`);
    else if (ideas === undefined && offers.length > 0 && !offers.includes(k)) problems.push(`alsoUses: "${k}" is not one of the skills the learner has started. Use only these: ${offers.join(", ")}.`);
  }
  return problems;
}

/**
 * The problems with the key point a judged item names as its required method: a key point it has, on an item the judge marks, and never on
 * a disguised or mixed rung, whose problem does not name its method.
 */
function methodPointProblems(out: ItemOutput, ctx: ItemCheckContext): string[] {
  const point = out.methodPoint ?? null;
  if (point === null) return [];
  if (!ctx.spec.checks.includes("judge")) return ["methodPoint: this item is not judged, so methodPoint is null."];
  if (ctx.rungKind === "disguised" || ctx.rungKind === "mixed") return [`methodPoint: on a ${ctx.rungKind} rung the problem does not name its method, so methodPoint is null and the key points accept any sound method.`];
  if (point > out.keyPoints.length) return [`methodPoint: there is no key point ${point}. Give the number of the key point that names the required method, from 1 to ${out.keyPoints.length}.`];
  return [];
}

/**
 * Whether a key is one code can work out and print as the learner types it: each entry has a digit and is made only of numbers, fraction
 * bars, signs, a dollar or percent sign, brackets and commas, with a unit after it for a quantity. An expression, an equation or words are
 * not: the writer checks those with SymPy where it can, as the brief says, but the key stays its own answer.
 */
export function calculableKey(key: readonly string[], kind: AnswerKindName | null): boolean {
  // A matrix of numbers is worked out like a number: its cells by code, and the LaTeX printed from them (Astra's answer-tools consult,
  // 2026-12-18).
  if (key.length === 1 && numericGrid(key[0] as string)) return true;
  if (kind === null) return isNumericKey(key);
  if (kind !== "number" && kind !== "quantity" && kind !== "values_in_order" && kind !== "values_any_order") return false;
  return key.every((entry) => {
    const t = entry.trim();
    const body = kind === "quantity" ? t.replace(/\s*[A-Za-zµ°Ω][A-Za-z0-9µ°Ω/^·*²³ ]*$/, "") : t;
    return /\d/.test(body) && /^[\d\s.,+\-$/()%]+$/.test(body);
  });
}

/** Whether a key is one matrix whose every cell is a plain number, a fraction or a sign: "3", "-1", "1/2", "0.25". */
function numericGrid(entry: string): boolean {
  const cells = onlyMatrixCells(entry);
  return cells !== null && cells.flat().every((c) => /\d/.test(c) && /^[+-]?\s*(?:\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|\\[dt]?frac\{-?\d+\}\{\d+\})$/.test(c.replace(/^-\s*/, "-")));
}

/** Whether the statement is the writer's own: neither a problem's saved words nor a page it was read from. */
function writesOwn(ctx: ItemCheckContext): boolean {
  return ctx.savedStatement == null && ctx.readFrom === null;
}

/**
 * Whether a printed line gives the key: the key's entries joined by commas (spaces around a comma do not matter), or, for several values,
 * the same values in another order, unless they are `ordered`.
 */
function printedAs(line: string, key: readonly string[], ordered: boolean): boolean {
  const squeeze = (s: string): string => s.trim().replace(/\s*,\s*/g, ",");
  const want = key.map((k) => k.trim());
  if (squeeze(line) === squeeze(want.join(", "))) return true;
  if (want.length < 2 || ordered) return false;
  const given = line.split(",").map((g) => g.trim());
  return given.length === want.length && [...given].sort().join("\n") === [...want].sort().join("\n");
}

/**
 * The problem with a code_run key, or null: some run of this call that finished cleanly printed the key as its last line. A run only binds
 * the key to what code printed; whether that code worked from the problem's own givens stays the writer's to check.
 */
function printedKeyProblem(runs: CodeRuns, key: readonly string[], ordered: boolean): string | null {
  if (runs.lastLines.some((line) => printedAs(line, key, ordered))) return null;
  const lines = runs.lastLines.map((l) => (l === "" ? "(nothing)" : `"${l}"`)).join(", ");
  return `basis: the basis is "code_run", but no run in this call that finished cleanly printed the key "${key.join(", ")}" as its last line (the last lines of your clean runs: ${lines}). Work the answer out from the finished problem's own givens, print it as the last line, and give that line as the key.`;
}

const WORD_NUMBER: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/**
 * How many decimal places the form of a final answer asks it to be rounded to (the writer's answerKind.form, "a decimal rounded to 3
 * decimal places"), or null when it says nothing plain about it: no such words, two different numbers, significant figures, rounding
 * along the way (each step, every payment), which may be about another value than the final answer, or a least precision ("to at least 2
 * decimal places"), which a key with more places meets. Only its last line is read.
 */
export function statedDecimalPlaces(form: string): number | null {
  const last = form.split("\n").map((l) => l.trim()).filter((l) => l !== "").at(-1) ?? "";
  if (/significant|\beach\b|\bevery\b|intermediate|along the way|at least|or more|minimum|at most|or fewer|up to/i.test(last)) return null;
  const found = [...last.matchAll(/\b(\d+|zero|one|two|three|four|five|six)\s+decimal\s+places?\b/gi)].map((m) => WORD_NUMBER[(m[1] as string).toLowerCase()] ?? Number(m[1]));
  return new Set(found).size === 1 ? (found[0] as number) : null;
}

/** Whether an item asks for a final answer: it is done in the app, typed or on paper, and its checks include the answer key. */
const asksFinal = (spec: { workspace: string; checks: readonly string[] }): boolean => (spec.workspace === "text_box" || spec.workspace === "paper") && spec.checks.includes("answer_key");

/** Whether an item asks for a final answer and marks the method too, so the part of the work to show must be named. */
/** Whether the item is done in the app, typed or on paper, where the Symbols picker is. */
const inApp = (spec: { workspace: string }): boolean => spec.workspace === "text_box" || spec.workspace === "paper";

const marksMethod = (spec: { workspace: string; checks: readonly string[] }): boolean => asksFinal(spec) && spec.checks.includes("judge");

/**
 * The problems with what the writer says the key is (fair judging, the user, 2026-12-18): it is given for an item that asks for a
 * final answer, and several entries, which are all needed in any order, are of the kind that says so. One given for any other item is
 * not kept (contentOf), so it is no problem.
 */
function answerKindProblems(out: ItemOutput, ctx: ItemCheckContext): string[] {
  if (!asksFinal(ctx.spec)) return [];
  if (out.answerKind == null) return ["answerKind: this item asks for a final answer, so say what kind of answer the key is, whether other answers are right too, and the form asked for."];
  const entries = out.answerKey?.length ?? 0;
  // A values box takes one entry for each value, in order or not; editorProblems holds its kind to its order. A drawing's key is the
  // things a right drawing shows, one entry each, and editorProblems holds its kind to drawing.
  if (out.answerEditor?.kind === "values" || out.answerEditor?.kind === "drawing") return [];
  if (entries > 1 && out.answerKind.kind !== "values_any_order") return [`answerKind: the key has ${entries} entries, which means every one is needed, in any order, so its kind is values_any_order. For values in a set order, give one entry, such as (2, 3).`];
  if (entries === 1 && out.answerKind.kind === "values_any_order") return ["answerKind: values_any_order is for a key of several entries, one for each value. Give each value as an entry of its own, or use another kind."];
  return [];
}

/** Compare individual numbers even inside a point, quantity or formula. A change of sign or trailing zeros still gives a value away. */
function numbersIn(text: string): number[] {
  // A comma can separate entries even without a space, as in (12,345). Check the thousands reading too.
  const values = text.match(/(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/gi) ?? [];
  const grouped = text.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?/g) ?? [];
  return [...values.map(Number), ...grouped.map((n) => Number(n.replaceAll(",", "")))];
}

/** Table fences and LaTeX layout commands are part of the notation, not words of the answer. */
function answerWords(text: string): string[] {
  return copyKey(text)
    .toLowerCase()
    .replace(/```table|\\(?:begin|end)\{[^{}]*\}|\\(?:[dt]?frac|left|right|text|mathrm)\b/g, " ")
    .match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
}

/** The empty box may show how to write an answer, never a piece of the answer itself (the user, 2026-12-20). */
function exampleProblem(out: ItemOutput, ctx: ItemCheckContext): string | null {
  const example = out.answerExample ?? null;
  if (!asksFinal(ctx.spec)) return example === null ? null : "answerExample: this item asks for no final answer, so answerExample must be null.";
  const box = out.answerEditor?.kind ?? "text";
  if (box !== "text" && box !== "formula") return example === null ? null : "answerExample: only the plain and formula boxes take an example. Leave it null for this box.";

  const key = out.answerKey ?? [];
  const answer = key.join("\n");
  const kind = out.answerKind?.kind;
  const needsExample = ["quantity", "values_in_order", "values_any_order", "expression", "matrix", "table"].includes(kind ?? "") || /[\n=:]/.test(answer);
  if (example === null) return needsExample ? "answerExample: give a different problem's answer of the same shape, exactly as it goes in the empty box." : null;
  if (box === "formula" && onlyFormula(example) !== example) return "answerExample: give one formula in LaTeX without dollar signs or line breaks.";

  const shown = new Set(numbersIn(example));
  if (key.some((k) => sameLatex(k, example)) || numbersIn(answer).some((n) => shown.has(n))) return "answerExample: it shows a value from the answer key. Use entirely different values.";
  // A number of the problem's own is not refused: only the key's values give the answer away, and a writer has one try to mend a
  // refused answer, so a check on every small number the statement holds would lose good problems. The instructions still ask for
  // different values.
  // A word the question itself gives (a label in "x = …", a variable, the unit it asks for) shows how to write the answer, not
  // the answer, so the example may keep it; it should, or the grey example would show another unit than the one asked for.
  const given = new Set(answerWords(askedOf(out, ctx)));
  const words = new Set(answerWords(example));
  for (const word of answerWords(answer)) {
    if (given.has(word)) continue;
    if (words.has(word)) return `answerExample: it shows the answer word "${word}". Use a different problem's words.`;
  }
  // Separate key entries may be joined on one line. The size of a matrix or table can itself be part of the answer.
  if (key.length === 1 && kind !== "matrix" && kind !== "table" && answer.includes("\n") && example.split("\n").length !== answer.split("\n").length) {
    return "answerExample: show each line of a different answer on its own line, with the same line breaks as the key.";
  }
  return needsExample ? null : "answerExample: a single number, word, name or ordinary prose needs no example. Leave it null.";
}

/** What the learner is told: the statement (a problem served as itself keeps its saved words), then how to answer. */
const askedOf = (out: ItemOutput, ctx: ItemCheckContext): string => `${ctx.savedStatement ?? out.statement}\n\n${out.handIn ?? ""}`;

/** Check how to answer, the example inside the final answer box, and the work to show when the method is marked too. */
function handInProblems(out: ItemOutput, ctx: ItemCheckContext): string[] {
  const problems: string[] = [];
  const example = exampleProblem(out, ctx);
  if (example !== null) problems.push(example);
  const handIn = out.handIn ?? null;
  const showWork = out.showWork ?? null;
  if (handIn !== null) {
    if (!inApp(ctx.spec)) problems.push("handIn: this item is not done in the app, so handIn must be null.");
    else {
      // A number of one digit is left alone: how to answer often holds one ("2 decimal places", "3 significant figures"), and a writer
      // has one try to mend a refused answer.
      const numbers = new Set(numbersIn(handIn));
      const shown = (out.answerKey ?? []).flatMap(numbersIn).find((n) => numbers.has(n) && !(Number.isInteger(n) && Math.abs(n) < 10));
      if (shown !== undefined) problems.push(`handIn: it shows the key's value "${shown}". handIn says how to answer, never the answer: take the value out.`);
    }
  }
  if (marksMethod(ctx.spec) && showWork === null) problems.push("showWork: this item marks the method as well as the final answer, so name the part of the work the learner must show, as the statement asks for it.");
  if (!marksMethod(ctx.spec) && showWork !== null) problems.push("showWork: this item does not mark the method, so showWork must be null.");
  return problems;
}

/** Numbers as a statement may write them in words. */
const COUNT_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

/** A number as a pattern: its digits, or its word ("2" or "two"). */
const numberPattern = (n: number): string => (COUNT_WORDS[n] === undefined ? String(n) : `(?:${n}|${COUNT_WORDS[n]})`);

/** Whether a statement says a count: as digits or a word, and "both" or "pair" for 2. Digits inside a formula ("$x^2 - 4$") or
 *  next to a letter or a power ("2x", "x^2") are part of the mathematics, not a count. */
function statesNumber(statement: string, n: number): boolean {
  const prose = statement.replace(/\$\$[\s\S]*?\$\$|\$[^$]*\$|\\\([\s\S]*?\\\)/g, " ");
  const digits = `(?<![\\w.^_{])${n}(?![\\w.])`;
  const word = COUNT_WORDS[n] === undefined ? "" : `|\\b${COUNT_WORDS[n]}\\b`;
  return new RegExp(`${digits}${word}${n === 2 ? "|\\bboth\\b|\\bpair\\b" : ""}`, "i").test(prose);
}

/** Whether a statement states a size, rows by columns: "2 × 3", "2x3", "2 by 3", "$2 \times 3$", in digits or words. */
function statesSize(statement: string, rows: number, columns: number): boolean {
  return new RegExp(`(?<![\\d.])${numberPattern(rows)}\\s*(?:×|x|\\\\times|by)\\s*${numberPattern(columns)}(?![\\d.])`, "i").test(statement);
}

/** What a box's key must be, said for the writer when the key cannot be read as an answer in that box. */
function keyShapeLine(editor: StructuredEditor): string {
  if (editor.kind === "number") {
    if (editor.unit === "none") return 'answerKey: a number box with no unit takes one entry, the number alone ("12.5"). Give the number alone, or let the unit be the learner\'s (unit: learner) or the statement\'s (unit: given).';
    if (editor.unit === "learner") return 'answerKey: a number box whose unit the learner gives takes one entry, the number and its unit ("18 km/h").';
    return `answerKey: a number box with the unit "${editor.givenUnit ?? ""}" takes one entry, the number alone ("12.5") or the number with that unit.`;
  }
  if (editor.kind === "values") {
    const places = editor.labels?.length ?? editor.count;
    return `answerKey: a list of values takes one entry for each value${places === null ? "" : `, ${places} in all`}${editor.order === "in_order" ? ", in their order" : ""}.`;
  }
  if (editor.kind === "formula") return "answerKey: a formula box takes one entry, the formula in LaTeX between $ signs and nothing else (\"$x^2 - 4x + 4$\").";
  if (editor.kind === "drawing") return "answerKey: a drawing takes its key in words, one entry for each thing a right drawing must show (\"a parabola opening upward\", \"its vertex at (1, -2)\").";
  const fixed = editor.given !== null ? `${editor.given.length} by ${editor.given[0]?.length ?? 0}` : editor.rows !== null && editor.columns !== null ? `${editor.rows} by ${editor.columns}` : null;
  if (editor.look === "matrix") return `answerKey: a matrix box takes one entry, the matrix in LaTeX and nothing else (a bmatrix, or an array with | for a dividing line)${fixed === null ? "" : `, ${fixed}`}${editor.divider === null ? "" : `, with its line after column ${editor.divider}`}.`;
  return `answerKey: a table box takes one entry, the table as a block of rows between a \`\`\`table fence and a closing \`\`\` fence${editor.headings === null ? "" : ", its first row the headings the box gives, under them a row of dashes"}${fixed === null ? "" : `, its body ${fixed}`}.`;
}

/**
 * The problems with the box the writer chose for the final answer (stage C of "Answers that fit the problem"; the answer-tools consult,
 * 2026-12-18): one of the app's own only for an item that asks for a final answer; what it is given (a unit, a count, names, a size,
 * headings) stated in the statement, so the empty box shows nothing the problem does not give; its kind of answer the box's; on a
 * disguised or mixed rung a grid only where the problem asks for a matrix or a table itself; and the key one the box can hold, with the
 * cells the problem gives.
 */
function editorProblems(out: ItemOutput, ctx: ItemCheckContext): string[] {
  const editor = out.answerEditor ?? null;
  if (out.parts != null && editor?.kind !== "drawing") return ["parts: a set of parts is only for the drawing box, so parts is null."];
  if (out.partsNeeded != null && out.parts == null) return ["partsNeeded: it names parts of the set in parts, so with no set it is null."];
  if (out.parts != null && (out.partsKind == null || /^(graph|tree|diagram)s?$/i.test(out.partsKind))) return ["partsKind: give the specific kind of drawing the problem asks for, such as network, plot or chart."];
  if (out.parts == null && out.partsKind != null) return ["partsKind: with no set of parts it is null."];
  if (out.answerKind?.kind === "drawing" && editor?.kind !== "drawing") return ["answerEditor: an answer of the kind drawing is handed in as a drawing, so answerEditor is the drawing box (kind drawing)."];
  if (editor === null || editor.kind === "text") return [];
  if (!asksFinal(ctx.spec)) return ["answerEditor: this item asks for no final answer, so answerEditor must be null."];
  const problems: string[] = [];
  const statement = askedOf(out, ctx);
  const named = (word: string): boolean => locateQuote(statement.toLowerCase(), word.toLowerCase()) !== null;
  const kind = out.answerKind?.kind ?? null;
  if (editor.kind === "number") {
    const unit = (editor.givenUnit ?? "").trim();
    if (editor.unit === "given" && unit === "") problems.push("answerEditor.givenUnit: with unit given, write the unit the statement states.");
    else if (editor.unit === "given" && locateQuote(statement, unit) === null) problems.push(`answerEditor.givenUnit: "${unit}" is not in the statement. A given unit is one the statement states, written as it writes it; when the learner must give the unit, use unit learner.`);
    if (editor.unit !== "given" && editor.givenUnit !== null) problems.push("answerEditor.givenUnit: only for unit given; otherwise null.");
    const kinds = editor.unit === "none" ? ["number"] : editor.unit === "learner" ? ["quantity"] : ["number", "quantity"];
    if (kind !== null && !kinds.includes(kind)) problems.push(`answerKind: a number box with unit ${editor.unit} holds ${editor.unit === "learner" ? "a quantity" : "a number"}, so its kind is ${kinds.join(" or ")}.`);
  } else if (editor.kind === "values") {
    if (editor.labels !== null && editor.order !== "in_order") problems.push("answerEditor.order: values whose places have names keep their order, so order is in_order.");
    if (editor.labels !== null && editor.count !== null && editor.count !== editor.labels.length) problems.push(`answerEditor.count: there are ${editor.labels.length} labels, so count is ${editor.labels.length}, or null.`);
    const unnamed = (editor.labels ?? []).find((l) => !named(l));
    if (unnamed !== undefined) problems.push(`answerEditor.labels: "${unnamed}" is not in the statement. Name only the places the statement names, as it names them, or leave labels null.`);
    if (editor.count !== null && !statesNumber(statement, editor.count)) problems.push(`answerEditor.count: the statement does not say there are ${editor.count} values. Give count only when the statement says how many; when finding how many is part of the work, leave it null.`);
    const want = editor.order === "any_order" ? "values_any_order" : "values_in_order";
    if (kind !== null && kind !== want) problems.push(`answerKind: a list of values with order ${editor.order} is of the kind ${want}.`);
  } else if (editor.kind === "formula") {
    if (kind !== null && kind !== "expression") problems.push("answerKind: the formula box holds an expression or an equation, so its kind is expression.");
  } else if (editor.kind === "drawing") {
    if (kind !== null && kind !== "drawing") problems.push("answerKind: the drawing box holds a drawing, so its kind is drawing.");
    if (editor.on !== null && !figureMarks(statement).some((m) => m.id === editor.on)) problems.push(`answerEditor.on: the statement has no figure marked figure:${editor.on}. Give the id of the figure the answer is drawn over as its mark in the statement writes it, or null for a blank page.`);
    // A drawing's key is words, which code cannot hold a drawing to: only that there is one is checked.
    if ((out.answerKey ?? []).every((k) => k.trim() === "")) problems.push(keyShapeLine(editor));
    return problems;
  } else {
    if (editor.look === "matrix" && editor.headings !== null) problems.push("answerEditor.headings: a matrix has no headings, so headings is null.");
    if (editor.look === "table" && editor.divider !== null) problems.push("answerEditor.divider: only a matrix has a dividing line, so divider is null.");
    const unnamed = (editor.headings ?? []).find((h) => !named(h));
    if (unnamed !== undefined) problems.push(`answerEditor.headings: "${unnamed}" is not in the statement. Give only the headings the statement gives, as it writes them, or leave headings null.`);
    const given = editor.given;
    if (given !== null) {
      const width = given[0]?.length ?? 0;
      if (width === 0 || given.some((r) => r.length !== width)) problems.push("answerEditor.given: give every row with the same number of cells, \"\" for each cell the learner fills.");
      else {
        if ((editor.rows !== null && editor.rows !== given.length) || (editor.columns !== null && editor.columns !== width)) problems.push(`answerEditor.rows and columns: the cells given are ${given.length} by ${width}, so give that size, or null.`);
        if (editor.headings !== null && editor.headings.length !== width) problems.push(`answerEditor.headings: the cells given have ${width} columns, so give ${width} headings.`);
        if (!given.flat().some((c) => c.trim() === "")) problems.push("answerEditor.given: every cell is filled, so nothing is left to complete. Leave \"\" in each cell the learner fills.");
      }
    } else {
      const columns = editor.headings !== null ? null : editor.columns;
      if (editor.headings !== null && editor.columns !== null && editor.columns !== editor.headings.length) problems.push(`answerEditor.columns: there are ${editor.headings.length} headings, so columns is ${editor.headings.length}, or null.`);
      if (editor.rows !== null && columns !== null ? !statesSize(statement, editor.rows, columns) : editor.rows !== null ? !statesNumber(statement, editor.rows) : columns !== null && !statesNumber(statement, columns)) {
        problems.push("answerEditor.rows and columns: the statement does not state that size. Give a size only when the statement states it (\"a 3 × 3 matrix\") or gives the cells to complete; when finding the size is part of the work, leave rows and columns null, and the learner sets them.");
      }
      if (editor.divider !== null && (editor.rows === null || editor.columns === null)) problems.push("answerEditor.divider: a dividing line is given only with a matrix of a size the statement states or the cells it gives to complete; otherwise null, and the learner may draw one.");
    }
    if (kind !== null && kind !== editor.look) problems.push(`answerKind: a grid shown as a ${editor.look} holds a ${editor.look}, so its kind is ${editor.look}.`);
    if ((ctx.rungKind === "disguised" || ctx.rungKind === "mixed") && !new RegExp(`\\b${editor.look === "matrix" ? "matri(?:x|ces)" : "tables?"}\\b`, "i").test(statement)) {
      problems.push(`answerEditor: on a ${ctx.rungKind} rung the box follows from what the problem asks for, never from the method, so a grid is only for a problem that asks for a ${editor.look} itself. Choose the number, values or text box.`);
    }
  }
  const key = out.answerKey ?? [];
  if (problems.length > 0 || key.length === 0) return problems;
  const record = keyAnswer(editor, key);
  if (record === null) return [keyShapeLine(editor)];
  if (editor.kind === "grid" && editor.given !== null && record.kind === "grid") {
    const top = record.headings ? 1 : 0;
    for (const [r, row] of editor.given.entries()) {
      for (const [c, cell] of row.entries()) {
        const keyed = (record.cells[top + r]?.[c] ?? "").replace(/\$/g, "").trim();
        if (cell.trim() !== "" && cell.replace(/\$/g, "").trim() !== keyed) return [`answerEditor.given: row ${r + 1}, column ${c + 1} gives "${cell.trim()}", but the key has "${keyed}" there. The cells the problem gives stand in the key as they are given.`];
      }
    }
  }
  return problems;
}

/** The problems with the form of an answer key: the app's own comparison accepts it, and its precision is the one its form asks for. */
function keyFormProblems(out: ItemOutput, ctx: ItemCheckContext): string[] {
  const key = out.answerKey as string[];
  const typed = key.join(", ");
  // A key in one of the app's own boxes is read part by part (editorProblems); the typed comparison is for the plain box.
  const boxed = out.answerEditor != null && out.answerEditor.kind !== "text";
  if (!boxed && compareFinal({ workspace: "text_box", checks: ["answer_key"], answerKey: key, answerKind: out.answerKind ?? null }, typed, false) !== "right") {
    return [`answerKey: the app cannot match your own key, typed as "${typed}". Check its punctuation and separators. For several values in any order, give one entry for each value, with no comma, semicolon or "and" inside an entry; for an ordered answer, give one entry.`];
  }
  const ws = ctx.spec.workspace;
  if (!writesOwn(ctx) || (ws !== "text_box" && ws !== "paper") || key.length !== 1) return [];
  const places = statedDecimalPlaces(out.answerKind?.form ?? "");
  // A quantity's number is held to the places asked for; its unit is not part of them.
  const value = (out.answerKind?.kind === "quantity" || out.answerEditor?.kind === "number" ? (splitQuantity(key[0] as string)?.value ?? (key[0] as string)) : (key[0] as string)).trim();
  if (places === null || !/^[+-]?\d+(?:\.\d+)?$/.test(value)) return [];
  const written = value.includes(".") ? (value.split(".")[1] as string).length : 0;
  if (written === places) return [];
  return [`answerKey: the key "${value}" has ${written} decimal ${written === 1 ? "place" : "places"}, but its form asks for ${places}. Work out the rounded result and write the key with ${places} decimal ${places === 1 ? "place" : "places"}${places > 0 ? ", keeping a trailing zero where there is one" : ""}.`];
}

/** The output shape for one item. */
export function itemShape(ctx: ItemCheckContext, onRefused?: (problems: string[]) => void) {
  return defineShape({
    name: "write_practice_item",
    description: "Give the finished practice item. Call it once, when the item is complete.",
    schema: itemOutputSchema,
    extraChecks: (value) => checkItemOutput(value, ctx),
    ...(onRefused === undefined ? {} : { onRefused }),
  });
}

// ---- What the writer is given ---------------------------------------------------------------------------

/** One of the entry's last items, with how it went. */
export interface RecentItem {
  rung: number;
  statement: string | null;
  /** How the result counted: pass, assisted, study, miss or nothing. */
  result: string | null;
  /** The share of key points the work covered, 0 to 1, when it was judged by them. */
  score: number | null;
  /** What the user wrote or coded, on a miss; null when the item screen kept nothing. */
  work: unknown;
  /** For a design the user checked against the reference by their own ticks (PD-27): the key points they said their work had and lacked. Their word, not a result. */
  ticks: { had: string[]; lacked: string[] } | null;
}

/** Everything the writer is given for one item (PD-17), as plain data: a stored item keeps exactly what it was written from. */
export interface PracticeWriterInput {
  subject: { code: string; name: string };
  entry: { key: string; title: string; kind: "skill" | "capstone"; phase: string; rung: number; rungCount: number; rungKind: string; slot: number; itemsOnRung: number };
  spec: ItemSpec;
  recipeReason: string | null;
  /** The bank problem the item is, or is modelled on. */
  bank: {
    key: string;
    title: string;
    url: string | null;
    summary: string;
    statement: string | null;
    solution: string | null;
    /** Where it came from when it is a problem of the user's own files: the file and the place in it; null for a problem of a site. */
    from?: string | null;
    /** Its figure's picture is attached to the call. */
    figure?: boolean;
    /** The problem is served as itself: its saved statement is given back word for word. */
    asItself?: boolean;
  } | null;
  /** For a variant: the item whose idea it keeps, with how it went. */
  variantOf: { statement: string | null; reference: string | null; keyPoints: string[]; result: string | null } | null;
  /** The earlier item of this ladder the spec varies. */
  varies: { statement: string | null } | null;
  /** A skill's note. */
  concept: WriterNote | null;
  /** A capstone's: the notes of the skills it needs. */
  needs: WriterNote[];
  prerequisites: WriterNote[];
  recent: RecentItem[];
  requiredSkills?: string[];
  assessment: PastAssessment | null;
  /** What a capstone's judge found weak in this skill and no item has answered yet (PD-39); empty for an item stored before slice 2. */
  weak: WeakForWriter[];
  /** The skill's finished lesson: its win, what it explained and showed how to do, and its text. Absent when there is none, and in an item stored before the field. */
  lesson?: { win?: string; taught: string; text?: string } | null;
  /** For a mixed problem the app writes: the other skills it may draw on, those the learner has started. Absent for any other item. */
  availableSkills?: { key: string; title: string }[];
  /**
   * For a problem the app writes for a skill: the course's other ideas, those the learner has and those not learned yet. Absent for a
   * capstone, a problem the app does not write, a course with no list of ideas, and an item stored before the field.
   */
  courseIdeas?: CourseIdeas;
  aboutMe: string;
  goal: string;
  toward?: string | undefined;
  /** The practice schedules this skill is in, in the learner's words ("Final exam (exam): chapters 9 to 14"). Absent in an item stored before the field. */
  preparing?: string[] | undefined;
  /** The app's own problem at this place on the ladder that the learner just marked broken, with their reason. Absent for any other item. */
  replaces?: { statement: string; reason: string } | null;
  broken: { problems: { key: string; title: string; url: string | null; reason: string }[]; links: { url: string; reason: string }[] };
  codeLanguage: string | null;
  /** The problem's own page must be read with read_page (an outside problem the app can read). */
  readFrom: string | null;
  /**
   * The sets of parts the app keeps for drawn answers (core/parts), each with its parts' names. Absent in an item stored before sets of
   * parts; names alone in one stored before the writer saw what each set holds.
   */
  partSets?: (string | { name: string; kind?: string; parts: string[] })[];
}

export const PRACTICE_WRITER_BRIEF = `You are the item writer in a personal study app. You write one practice item for one skill, from the notes you are given, and give it to the app by calling the write_practice_item tool once. A practice item is one problem the learner works on to learn to use an idea. The learner may spend half an hour on it, so they must be able to solve it from what they are given, and every answer you give must be right.

## What you work from
- The skill's note, and the notes it builds on (for a capstone, the notes of the skills it needs). Each is shown with its unusable claims already removed. A sentence that a saved source backs ends with an anchor such as ⟦c3⟧. An item has no citations. The notes give you the ideas and the facts.
- The item's place on the skill's ladder (its rung and the rung's kind) and what the planner said about it: where its problem comes from, what it should be like, the insight it needs, where the learner works and how the work is checked.
- What the skill's lesson showed, when the learner has finished it: its win and what it explained and showed how to do. It tells you what the learner was taught, and is never a source of facts. A note may hold more than the lesson taught.
- Sometimes a problem of the problem bank or an outside problem, or the earlier item this one varies. A problem of the learner's own files (a past exam, a problem set) comes with its words exactly as the file has them, its solution when the file has one, and sometimes a picture of the page that shows its figure.
- For a problem you write, the course's other ideas by key and title: those the learner has learned or this skill builds on, and, under a heading of its own, those not learned yet. For a mixed problem, also the other skills it may use, which the learner has started.
- The learner's last items on this skill with how each went, the latest conversation's findings, what a larger problem found weak, what the learner wrote about themselves and what they want from the course, and what they prepare for with this skill. They help you aim the problem. They are background only.
- Problems and links marked broken. Never pick or use them.

## Which problem you give
- A variant, or an item that varies an earlier one, keeps the idea. Change the numbers or the setting, and keep the kind of information given and the kind of work asked for. It may ask for the reverse of what the earlier problem asked only when the learner was shown that direction, or can reach it from what they were shown. Check that the new version still needs the intended insight. Work from the new givens throughout: the figure, the examples, the files, the tests, the reference and the key. The earlier answer is no evidence for this one. A variant is a new problem, never a copy.
- A bank problem used as a model gives the idea for a new problem. Write your own statement and solution for this rung. Check that its setting needs no skill the learner has not learned. The model's answer and figure do not belong to your problem.
- A problem served as itself keeps its words and its material: the app puts its saved words into the item, whatever you give. Work from those words and the part of its figure that matters, with its labels, units and scale. Never rely on an addition or a correction the learner will not see. You write the rest of the item for it: the nudge, the reference, the key points and the key. When its source gave a solution, that solution is the reference. When it gave none, write the reference yourself: it is the app's own, and the learner is told so.
- When the request gives a page to read, read that problem's address with read_page. Read on as needed to get the whole problem: its definitions, examples and constraints. Check its title and part. Give the statement as the page gives it, without a solution, and never fill a gap from memory. Code checks that you read that page in this call.

## Work the problem before you give it
Do this as you write. The learner gets the finished problem and the worked reference, never your checking notes.
1. Draft what the learner will see: the givens, what to find or do, and what to hand in. For a problem served as itself, start from its own words and material.
2. Find the answer from that statement as the learner will read it. Set aside the answer you had in mind, the planner's insight and any earlier solution. Ask what in the givens suggests a way in, and follow it through.
3. As you work, account for each fact, value and convention you use. Is it given, does it follow, can the learner know it from what they were taught, or did you assume it? If a reasonable other reading would change the answer or the work, settle it in the statement. Check that all the givens can be true together.
4. Check that the learner can find the answer with the skills open to them on this rung: what the lesson showed, the notes it builds on and, for a mixed problem, the skills listed for it. Go through your solution and name in alsoUses each of the course's other ideas it uses, from the lists the request gives. If your draft needs a method the learner was not taught, one of the ideas not learned yet (even where the planner's words ask for it, and even if only to read a notation), or a fact about its setting that the problem does not state, change the draft and keep the intended insight and difficulty.
5. Work out the key for the settled problem, on the basis below. Then try a check that could show your answer is wrong. For a value, put it back into the original conditions. For a conclusion, try to make the strongest rival fit. For a set of answers, check that each one belongs and that none is missing.
6. Read the finished statement beside the reference and the key. Trace every value and condition the working uses back to what the learner gets. Check that the result asked for, its form, the reference's conclusion and the key agree. If anything changed, redo the work it touches, including the run or the tests.

## What the learner gets
- An item done in the app (typed, or on paper) shows the learner two parts. The statement is the problem itself: the situation, what is given, its conditions, and the question (what to find, decide, prove, write or do). It ends with the question. handIn, shown in a box of its own under the statement, says how to answer: the parts the answer must have, its form and length, every requirement on it, and how to enter it where the answer's box does not make that plain. So "**True or false:** A heavy stone always falls faster than a light one." ends the statement, and "Answer True or False. Then justify it in one line: say what decides how fast a stone falls." is handIn. Never put how to answer in the statement, and never put a given or a condition of the problem in handIn. Write handIn to the learner in one to three short sentences. It is null only when the question leaves nothing to say about the answer. A problem served as itself keeps its own words, and its handIn says only what those words leave out. Any other item has no handIn.
- A statement you write is one complete problem with one reading. It states each condition the answer depends on, such as units, the domain, conventions, constants, endpoints and special cases, where they matter. It leaves the learner to find what follows from them. It does not teach the idea: the learner has a Study button for the note.
- A plain first problem is within reach after the lesson. A harder rung may ask for more steps, a less familiar setting, and choosing and combining methods. On a disguised or mixed rung the learner must recognise the methods: keep their names, telltale wording and the intermediate steps out of the problem.
- A mixed problem you write uses at least one of the other skills listed for it.
- A capstone is a whole piece of work that needs the skills together, such as an essay, a proof, a program or a design: its statement gives the requirements, the size of the task where that matters, and what must be decided, and it does not say which skills to use. Its key points are what any good answer covers (the parts, the choices and the reasons for them), not one right answer.
- A figure is optional in a problem you write. Use one where it belongs naturally in the problem, especially where someone doing this kind of work would expect to be given one. Give the learner the information the problem supplies. Leave them the work the problem asks them to do. If drawing a construction, choosing a layout or finding a value is part of the work, keep that part out of the figure they are given, and say in hidden what that is. Check the figure's labels, values and relations against the finished statement: a new version of a problem uses its new values and conditions throughout. A worked solution may have its own figure showing the completed work. ${FIGURE_HOW} A figure's line stands in the statement or in the reference solution, and nowhere else. A problem of an outside site, and a problem served as itself, keeps its own material and has no figure of yours.
- The minutes are an honest estimate for this learner on this rung.
- The first nudge says what to notice and never the method or the answer.

## A final answer
- The answer key is only for an item whose checks include answer_key; otherwise it is null. It is a value, the complete set of values asked for, or a short exact answer, each as a plain string.
- An item done in the app (typed, or on paper) whose checks include answer_key asks the learner for a final answer, which the app checks against the key. The learner gives it on a tab of its own, apart from the problem, in the box you choose in answerEditor (the rules for the answer box, below).
- The statement is the problem as it would stand on a sheet of paper: what is given and what to find. handIn holds every requirement of the subject that the answer must meet. For a numerical final answer, it says where it matters which unit and how to round it. Say "decimal places" or "significant figures", never only "places" or "digits". Say whether to round only at the end or at each step, and how to round an exact half where that changes the answer.
- answerExample appears in grey inside the empty final answer box. In the plain or formula box, give one for every quantity with a unit, set or ordered list of values (including a point), expression or equation, matrix, table, or answer with labels or several lines. Leave it null for a lone number, word, name or ordinary prose, for number, values, grid and drawing boxes, and for items with no final answer.
- Give just a right answer to a DIFFERENT problem of the same shape, exactly as the learner would enter it, without a lead-in or explanation. For example, "(-1, 4)" or "x = 3, y = -2". For two lines, use a real line break. In the formula box give one formula in bare LaTeX without dollar signs. Use none of this problem's values. Keep the labels, variables and unit the question gives, and no word of the answer that the question does not give. Never hint at the method, the answer or anything the learner must find, including how many solutions there are.
- handIn says how to type the answer in the app only for a detail the box and answerExample cannot show, such as a unit's spelling. Do not repeat the example, and never put the answer or a value of the key in handIn. The judge takes any clear way of entering a right answer, so a way of typing is never a requirement.
- Give the key in the form the problem asks for. Usually ask for a number in a stated unit. Write a number with a decimal point where needed, without grouping commas, and to the full precision asked for, trailing zeros included (12.30 for 2 decimal places). When finding or giving the unit is part of the work, keep that.
- Several entries in the key mean that every one is needed, in any order, except in a values box whose order is in_order. Never put other spellings or other forms of one answer in separate entries. In the plain box, give an ordered answer (a point, a sequence) as one entry in the plain form a person would write it, such as (2, 3). The answer box rules say how the key fits each of the app's own boxes. Use a short exact answer only where the learner can tell which word or notation to give.
- The app accepts the key's answer written another correct way (1/2 for 0.5, 2x + x^2 for x^2 + 2x, 5 m/s for 18 km/h) unless handIn asks for one form: then an answer in another form is wrong. So say the form in handIn only where it matters to the work (a rounding, a unit, expanded or factorised, an order), and say it plainly.
- In answerKind, say what kind of answer the key is, whether the problem has other right answers, and the form the statement asks for (null when any correct form is right). The form holds only requirements of the subject that handIn sets; how the app enters an answer (its boxes, separators, line breaks) is never a form. Say several is true only for a problem that asks for one of several right answers, and say so in the statement ("Give one prime number between 10 and 20"). Then check that your key meets every condition the statement and handIn set. A problem you write otherwise has exactly one right answer: rule out any answer you did not intend. Where what is right depends on a judgment, or on something the statement leaves open, no key fits as it stands: settle that in the statement (a budget, a convention, a precision, a list to choose from), then give the key.
- When the checks include both answer_key and judge, the problem marks part of the method as well as the final answer: a part a correct answer could leave unshown, such as a derivation, a justification or a check the problem asks for. Ask for that part in handIn, name the same part in showWork, and tie the key points to it. For any other item showWork is null, and the learner hands in the finished answer once, with any working optional.

## The answer box
- In these rules, what "the statement" states, says or gives includes handIn.
- For an item that asks for a final answer, answerEditor is the box the learner gives it in. Choose the one that fits what the problem asks for:
  - text: the plain box of several lines, with symbols, formulas and tables. For a word, a name, a sentence, an answer of formulas and words together, or any answer the other boxes do not fit.
  - formula: the formula box, where one formula is built as it is drawn. For an answer that is one expression or one equation (answerKind expression). It opens empty.
  - drawing: a drawing, on a page of the app's pad or as a photo of paper. For an answer that is a sketch, a graph, a diagram, or one of the problem's figures marked up (answerKind drawing). An answer that is itself something the field draws (a position, a circuit, a tune, a structure) is a drawing, never a description of it in words. on: when the problem asks the learner to draw on one of its figures (to mark, complete or label it), that figure's id from its mark in the statement (f1), and the page opens with the figure on it; otherwise null, a blank page. Draw such a figure as one of the problem's figures, without what the learner must add. When the answer is drawn on a ground the field always draws on (a staff for notes, a board for a position) and the drawing has no parts, give that ground as one of the problem's figures, empty, and open the page on it; with parts, the set holds the ground and the page starts with it, so give no figure of it and keep on null. parts: when the drawing is built from a field's standard symbols or pieces (a circuit diagram, a position on a chess board, notes on a staff), the set of parts the learner draws with, which the pad then offers, each with the points lines join to: one of the app's sets by its exact name when one fits, otherwise the kind of set in a few words, and the app makes it. Name the field's whole kind of drawing, never only what your answer uses: the learner chooses the parts. Null for a free drawing. partsKind: give the specific kind of drawing the question asks for. Use a listed set's exact name and kind together only when its parts belong to that kind. The same name can mean different things: for Graph give network for vertices and edges, plot for a function on axes, or chart for data. When the kind differs, name the new kind and all the parts needed, even if the name matches. partsNeeded: check a right answer's parts against the parts the set holds, as the prompt lists them, and name each one it lacks; the app adds them, and the pad offers them with the rest. A part the set holds under another name is not lacking. notation: when the field also writes such a drawing in a standard text notation that a learner of the subject may know (fen for a chess position, smiles for a molecule, abc for a tune in staff notation, dot for a graph of nodes and edges, netlist for a circuit), name it: the learner may then type the drawing instead of drawing it, and the app draws what they type. It is only a way in for a learner who knows the notation: never write the statement or the hand-in line so that the notation is needed or named, and keep answerKey in words. What is typed is the whole drawing, ground and all. Null when the field has no such notation, or when the learner marks up one of the problem's own figures (a ground, such as an empty staff, keeps its notation).
  - number: one number. unit: none for a number with no unit; learner when the learner gives the unit, in a box of its own after the number; given when the statement states the unit the answer is in (givenUnit, written exactly as the statement writes it), which then stands after the box.
  - values: several values, one box each. order: in_order when each value has its place, any_order when the order does not matter. count: how many, only when the statement says. labels: the name of each place, only when the statement names them (x, y, z).
  - grid: a matrix or a table. rows and columns: only when the statement states the size or gives the cells to complete. divider: the column after which a matrix the statement gives has its dividing line. headings: a table's column headings, only when the statement gives them. given: the cells of a matrix or table the statement gives to complete, "" for each cell the learner fills.
- The box prepares only what the problem gives. What the learner must find (a size, how many answers there are, a unit, headings, the shape of the answer) they set themselves. So never give a size, a count, names, a unit, headings or cells that the statement does not give, even when your key has them: the empty box must look the same whatever the key is. "Write the forms of this verb in a table" gives no size: the learner finds it, so rows and columns are null.
- On a disguised or mixed rung, choose the box from what the problem asks for, never from the method: a grid only when the problem asks for a matrix or a table itself.
- For an item done in the app (typed, or on paper), symbols names the groups of the app's Symbols picker the learner needs for this problem's working or answer, most needed first (IPA consonants, IPA vowels and IPA marks for a transcription), and they then come first in the picker. Leave it null when the usual order serves: arithmetic and Greek letters come first already.
- The key fits the box. A number box takes one entry: the number and its unit for unit learner ("18 km/h"), the number alone otherwise. A values box takes one entry for each value, in their order for in_order. A formula box takes one entry, the formula in LaTeX between $ signs and nothing else. A drawing takes its key in words, one entry for each thing a right drawing must show, each one a feature a reader can see in the drawing (\"a parabola opening upward\", \"its vertex at (1, -2)\", \"crossing the y-axis at -1\"). A matrix takes one entry, the matrix in LaTeX and nothing else (a bmatrix, or an array with | for a dividing line, such as \\left[\\begin{array}{rr|r} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\end{array}\\right]). A table takes one entry, the table as a block, its headings over a row of dashes:
  \`\`\`table
  | Account | Debit | Credit |
  | --- | --- | --- |
  | Cash | 1200 |  |
  \`\`\`
  In the plain box, a matrix or a table is given the same way.

## The reference and the key points
- The reference is a worked solution. Start from the problem's givens. Show what suggests each main step, how to carry it out and why it works. Show one sound approach through to the result asked for. A check of the answer may follow the working.
- The key points are what any good answer covers, one short sentence each: at least two for work that is judged or ticked. Tie each to a requirement of the problem or a reason the answer must give, never to one way of doing it unless the problem asks for that way. Try a different sound answer against them: it should cover them. Never count the same achievement twice in different words. For open work (a design, an essay, a case analysis) a different answer that covers them is as good.
- When the checks include judge and the skill is a method or a tool, the problem asks for that way: the statement says the method is required, one key point names it, and methodPoint gives that key point's number, so a right result reached another way does not pass. When the rung asks for any good solution, or is disguised or mixed, the statement names no method, the key points accept any sound one, and methodPoint is null.
- An item done on paper with the check "ticks" is work the learner does on paper (a design, a proof, a worked solution) and then checks against your reference by ticking the key points. Write each key point as a short statement a person can check against their work (for example "Labels both axes of the graph"), and write the reference as an answer a person can read: its parts, how they connect and why.
- The costs are the reference's time and space cost, only when speed is part of what the item practises (an algorithm or data-structure problem, where an approach that is correct but slower is not what the item teaches). A slower approach is then not passed. For any other item, costs is null.

## Outside work and the code box
- An item done on an outside site says in codeAnswer whether the learner's answer is code (true) or words, a number or a worked answer (false). For any other item it is null.
- A code box item is a program the learner writes in the app, and the app runs your tests on it in a sealed box. Give:
  - a statement that names exactly what the learner writes (the language, the function's name, its parameters, what it returns or prints) and every condition the tests depend on;
  - the learner's starting file with the work left to do (or null), the reference solution as a whole file, the test program, any small data files, the example tests (the learner sees these and may Run them) and the hidden tests (only Submit runs them; each is described by its kind of case, never its input);
  - example tests that are plain cases showing what the problem asks, and hidden tests that cover what the learner must not miss: edge cases (for example empty input, one item, repeated values), larger inputs where the subject has them, and, when the rung asks for it and speed is part of the skill, a size that only the intended approach finishes in time. Give at least one hidden test.
  Work out each expected result from the statement, never from the code being tested. Check that the examples say what the tests do. Where several outputs are right (any order, any of several best answers, a tolerance), the statement says which outputs are accepted, and each test checks what makes an output right and never compares it with the reference's output; its marked line gives as expected what a right output must be. A hidden test may try a case that the statement's rules cover without spelling it out; it never adds a rule the statement does not give.
  The test program loads the learner's file, so the learner's code is never pasted into another program. How the files are named and loaded in the language, and the marked line each test prints, are in the rules for the code box below. Run the reference solution through the test program with run_tests, read what comes back, and fix the test program or the solution until every test passes. Where several outputs are right, also run once a second correct solution whose output differs from the reference's: it must pass too. Give the reference solution with exactly the files it passed with.

## What the key rests on (the basis)
Every item names what its key rests on. Use the one the request allows that says what you actually did:
- source_solution: the problem is served as itself and its source gave the solution. Check that the solution answers this very problem and part, with these givens and this figure. Give it as the reference, and take any key from it in the form the problem asks for.
- code_run: you worked the answer out with run_code in this call. When the key is a number, a fraction, a quantity or a set of numbers and you have run_code, use this basis: compute an exact answer exactly (Python's fractions module for a fraction), and a rounded one at full precision before rounding where the problem says. Write code that takes the inputs from the finished problem, with its units and conventions, and works the answer out from them, keeping enough precision and rounding where the problem says. Never write code that only prints the answer you chose. Print the complete key exactly as you give it (several entries joined by a comma and a space) as the last line of a run that finishes cleanly: code checks that the key is that line. A matrix of numbers is worked out the same way: compute its entries, then print the LaTeX of the matrix from them, on one line. Then compare the code's inputs and steps with the statement and the reference.
- tests_passed: for a code box item, the reference solution passed every declared test in run_tests in this call, with exactly the files you give.
- outside_site: the checks include outside_verdict. The site decides whether the work is right, and the item has no key of its own. Base the reference and any key points on the actual problem and its constraints.
- writer_answer: the answer rests on your own working. Use it for an answer code cannot work out and print (a short exact conclusion, a diagnosis, an example in words), for an expression or an equation, or for any answer when you have no run_code. For an expression or an equation, when run_code offers Python with SymPy, check your key with it: simplify the difference between your key and an expression you derive another way, or put values in, or check that an equation's solutions satisfy it. Establish what forces the answer and what rules out the strongest rival. Know whether the answer is possible, must be true, is the only one, or is the best by a stated measure, and make the question ask for that. For a number without run_code, check it against the givens by another relation, a bound or another check that could show a mistake: reading the same working again is not a check. If a problem you write still allows an answer you did not intend, change it before you give a key. For a problem that asks for one of several right answers, check that your example meets every condition. The learner is told this answer is the writer's, not checked.
- key_points: open work. The key points are the key.

## Giving the item
Call write_practice_item once with the finished item. Code checks it before the learner sees it. A refused item comes back to you once with each problem as a line: correct them, check again any work they touch, and give the whole item again.
`;

/** What each rung kind is, for the request. */
const RUNG_LINE: Record<string, string> = {
  plain: "plain (the skill shown plainly; the problem says what it is about)",
  varied: "varied (the same idea in a new setting or with new numbers)",
  harder: "harder (more steps, an edge case and, when the subject has such limits, a tighter limit)",
  disguised: "disguised (the skill is not named and the problem does not look like the plain one)",
  mixed: "mixed (the skill together with one or more earlier skills, unnamed in the problem)",
};

const asContext = (n: WriterNote): NoteContext => n;

/** Whether the item is a bank problem served as itself whose source gave a solution: that solution is then its reference (P-9). A variant or a model is the app's own problem. */
export function takesSourceSolution(input: Pick<PracticeWriterInput, "spec" | "variantOf" | "bank">): boolean {
  return input.spec.origin === "bank" && input.variantOf === null && input.bank?.solution != null;
}

/** The request for one item: what code gathered, laid out for the writer. `hasRunCode` says whether the call has the run_code tool. */
export function practiceWriterPrompt(input: PracticeWriterInput, figures: FigureChoices = NO_FIGURES, hasRunCode = false): string {
  const e = input.entry;
  const s = input.spec;
  // A problem kept in its own words: the learner's saved problem, or one read from its page. The writer may not change it.
  const fixed = input.bank?.asItself === true || input.readFrom !== null;
  const bases = allowedBases(s.checks, takesSourceSolution(input)).filter((b) => b !== "code_run" || hasRunCode);
  const parts: string[] = [`Write the next practice item for ${e.kind === "capstone" ? "the capstone" : "the skill"} "${e.title}" in ${input.subject.name}.`];
  parts.push(
    `Its place: the learner is ${e.phase === "mastered" ? "keeping this skill up (it is mastered, and this item is an upkeep item on its top rung)" : e.phase === "new" ? "starting this skill" : "climbing this skill"}. Rung ${e.rung} of ${e.rungCount}, ${RUNG_LINE[e.rungKind] ?? e.rungKind}. This is item ${e.slot} of the ${e.itemsOnRung === 1 ? "one item" : `${e.itemsOnRung} items`} the planner gave the rung.`,
  );
  parts.push("", "WHAT THE PLANNER SAID ABOUT THIS ITEM");
  parts.push(`- The insight it needs: ${s.insight}`);
  parts.push(`- Where the learner does it: ${WORKSPACE_LABEL[s.workspace]}. How it is checked: ${s.checks.join(", ")}.`);
  parts.push(`- The basis to use: ${bases.join(" or ")}.`);
  if (bases.includes("writer_answer")) {
    parts.push(hasRunCode ? "- You have run_code in this call. Use it for a numerical key and for any other answer it can work out." : "- There is no run_code in this call, so the key rests on your own working. Check it as the basis rules say before you give it.");
  }
  if ((s.workspace === "text_box" || s.workspace === "paper") && s.checks.includes("answer_key")) {
    parts.push(
      s.checks.includes("judge")
        ? "- The learner gives a final answer on its own tab, which the app checks against your answer key, and the judge marks the part of their working named in showWork."
        : "- The learner gives a final answer on its own tab, which the app checks against your answer key. Their working is optional, so showWork is null.",
    );
    parts.push(
      fixed
        ? "- The problem's own words stay as they are. Give the key for the answer those words ask for, in the form they ask for, and choose the answer box that fits it."
        : "- The statement holds the problem and ends with its question; handIn says how to answer: the answer's parts, its form and its requirements. Choose the answer box in answerEditor.",
    );
    parts.push("- Follow the answerExample rule for the empty box.");
    const sets = input.partSets ?? [];
    if (sets.length === 0) parts.push("- The app has no sets of parts for drawings yet.");
    else if (sets.every((set) => typeof set === "string")) parts.push(`- The app's sets of parts for drawings: ${sets.map((n) => `"${n}"`).join(", ")}.`);
    else parts.push("- The app's sets of parts for drawings, each with its parts:", ...sets.map((set) => (typeof set === "string" ? `  - "${set}"` : `  - "${set.name}"${set.kind === undefined ? "" : ` (kind: ${set.kind})`}: ${set.parts.join("; ")}`)));
  }
  if (input.recipeReason !== null) parts.push(`- Why the skill is practised this way: ${input.recipeReason}`);
  if (input.variantOf !== null) {
    parts.push("- It is a VARIANT of the earlier item below: a new problem on the same idea, by the rule for variants above. Work out the answer for your new problem.");
  } else if (s.origin === "written") {
    parts.push(`- The app writes this problem. What it should be like: ${s.like ?? "(not said)"}`);
  } else if (s.origin === "bank") {
    parts.push("- It is the problem of the problem bank below, served as itself.");
  } else {
    parts.push(`- It is the outside problem "${s.name ?? ""}" at ${s.url ?? ""}.`);
  }
  if (s.modelledOn !== null) parts.push(`- It is modelled on the bank problem ${s.modelledOn}: write a new problem and its own solution.`);
  if (input.codeLanguage !== null) parts.push(`- The code box's language: ${input.codeLanguage}.`);
  if (input.readFrom !== null) parts.push(`- Read the problem's page with read_page at ${input.readFrom}, and give the whole problem as the page gives it.`);

  if (input.bank !== null) {
    const b = input.bank;
    parts.push("", `A PROBLEM OF THE PROBLEM BANK [${b.key}]: ${b.title}${b.url === null ? "" : ` (${b.url})`}`, `What it asks: ${b.summary}`);
    if (b.from != null) parts.push(`It is from the learner's own file ${b.from}.`);
    if (b.statement !== null) parts.push(`Its statement, word for word:\n${b.statement}`);
    else if (input.readFrom !== null) parts.push("Its statement is not saved: read it from its page.");
    else parts.push("Only this summary of the model problem is kept. Use its idea; do not rebuild its statement.");
    if (b.asItself === true) parts.push("It is served as itself: the app puts this saved statement into the item exactly as it is, whatever you give. Base everything you write (the nudge, the reference, the key points and the key) on these words.");
    if (b.figure === true) {
      parts.push(fixed ? "The problem needs a figure. A picture of the page that shows it is attached to this request: read the figure, its labels and its scale from it as part of the problem." : "A picture of the page that shows the model problem's figure is attached to this request. Use it to understand the problem's idea; its figure does not belong to your problem.");
    }
    if (b.solution === null) {
      if (fixed) parts.push("Its source gives no solution: write the reference yourself. It is the app's own, not the source's.");
    } else if (bases.includes("source_solution")) parts.push(`The source's own solution (the reference, basis source_solution):\n${b.solution}`);
    else if (fixed) parts.push(`The source's solution to this problem:\n${b.solution}`);
    else parts.push(`The model problem's solution, as background only (your problem is a new one, with its own answer):\n${b.solution}`);
  }
  if (input.variantOf !== null) {
    const v = input.variantOf;
    parts.push("", "THE EARLIER ITEM THIS IS A VARIANT OF", `How it went: ${v.result ?? "not recorded"}`, `Its statement:\n${v.statement ?? "(an outside problem; its statement was not saved)"}`);
    if (v.reference !== null) parts.push(`Its reference solution, as background only (its answer is no evidence for yours):\n${v.reference}`);
  } else if (input.varies !== null) {
    parts.push("", "THE EARLIER ITEM OF THIS LADDER THIS ONE VARIES", input.varies.statement ?? "(its statement is not written yet; follow the planner's words above)");
  }

  if (input.concept !== null) parts.push("", noteSection(asContext(input.concept), "THE SKILL"));
  for (const n of input.needs) parts.push("", noteSection(asContext(n), "A SKILL THE CAPSTONE NEEDS"));
  if (input.requiredSkills?.length) parts.push("Required performances:", ...input.requiredSkills.map((skill) => `- ${skill}`));
  for (const n of input.prerequisites) parts.push("", noteSection(asContext(n), "A NOTE IT BUILDS ON"));
  if (input.lesson != null) {
    parts.push("", "WHAT THE SKILL'S LESSON SHOWED (what the learner was taught; never a source of facts)");
    if (input.lesson.text !== undefined) parts.push("The lesson as the learner read it, without its pictures and its answers:", "", input.lesson.text);
    else {
      if (input.lesson.win !== undefined) parts.push(`Its win: ${input.lesson.win}`);
      parts.push(`How it taught the skill: ${input.lesson.taught}`);
    }
  }
  if (input.availableSkills !== undefined) {
    parts.push("", "THE OTHER SKILLS THIS MIXED PROBLEM MAY USE (the learner has started these)");
    parts.push(input.availableSkills.length === 0 ? "None: the course has no earlier skill, so write the problem from this skill alone, at this rung's difficulty." : input.availableSkills.map((s) => `- ${s.key}: ${s.title}`).join("\n"));
  }
  if (input.courseIdeas !== undefined) {
    const list = (ideas: readonly { key: string; title: string }[]): string => (ideas.length === 0 ? "(None.)" : ideas.map((i) => `- ${i.key}: ${i.title}`).join("\n"));
    parts.push("", "THE COURSE'S OTHER IDEAS THE LEARNER HAS (learned, or this skill builds on them; name in alsoUses each one finding the answer needs)", list(input.courseIdeas.open));
    parts.push("", "THE COURSE'S IDEAS THE LEARNER HAS NOT LEARNED YET (neither reading the problem nor finding the answer needs one of these, its terms and its notation included, even where a note above uses it)", list(input.courseIdeas.unlearned));
  }

  if (input.recent.length > 0) {
    parts.push("", "THE LEARNER'S LAST ITEMS ON THIS ENTRY (latest first; background, never a source of facts)");
    input.recent.forEach((r, i) => {
      const how = r.result === null ? "not finished" : r.result === "pass" ? "passed cleanly" : r.result === "assisted" ? "passed after hints" : r.result === "study" ? "passed after reading the note (counted as study)" : r.result === "miss" ? "not yet (a miss or Give up)" : "counted for nothing";
      parts.push(`${i + 1}. Rung ${r.rung}: ${how}${r.score === null ? "" : `, ${Math.round(r.score * 100)}% of the key points`}.`);
      if (r.statement !== null) parts.push(`   Statement: ${r.statement}`);
      if (r.work !== null && r.work !== undefined) parts.push(`   What the learner wrote: ${typeof r.work === "string" ? r.work : JSON.stringify(r.work)}`);
      if (r.ticks !== null) {
        parts.push("   The learner kept this design on paper and checked it against the reference themselves; this is their own word, not a result. Aim the next item by it.");
        parts.push(`   Points they said their work had: ${r.ticks.had.length === 0 ? "none" : r.ticks.had.join(" | ")}`);
        parts.push(`   Points they said it lacked: ${r.ticks.lacked.length === 0 ? "none" : r.ticks.lacked.join(" | ")}`);
      }
    });
  } else {
    parts.push("", "The learner has no earlier items on this entry.");
  }
  if (input.assessment !== null) parts.push("", `What the last conversation on this skill found (${input.assessment.date}). Background, not a source of facts.`, input.assessment.text.trim());
  if (input.weak.length > 0) {
    parts.push("", "WHAT A LARGER PROBLEM FOUND WEAK IN THIS SKILL (no item has answered it yet: aim this item at what was found, as plain background and never as a source of facts)");
    for (const w of input.weak) parts.push(`- In "${w.from}" (${w.day}): ${w.why}`);
  }

  if (input.replaces != null) {
    parts.push(
      "",
      "THE PROBLEM THIS ONE REPLACES",
      input.replaces.statement,
      `The learner marked it broken. Their reason: ${input.replaces.reason}`,
      "Write a fresh problem for the same place on the ladder. Check your new problem for the fault the learner reported. Their reason is a report to look into, and may be mistaken.",
    );
  }
  parts.push("", "PROBLEMS AND LINKS MARKED BROKEN (never use these)");
  const broken = input.broken;
  parts.push(
    broken.problems.length === 0 && broken.links.length === 0
      ? "(None.)"
      : [...broken.problems.map((p) => `- ${p.key} ${p.title}${p.url === null ? "" : ` (${p.url})`}: ${p.reason}`), ...broken.links.map((l) => `- ${l.url}: ${l.reason}`)].join("\n"),
  );
  parts.push(
    "",
    fixed ? "FIGURES\nThe problem keeps its own material. Ask for no new figure." : figuresSection(figures, "item", "FIGURES"),
    "",
    "ABOUT THE LEARNER",
    ...learnerLines(input, "learner"),
    ...((input.preparing ?? []).length === 0 ? [] : [`What the learner prepares for with this skill (their words):\n${(input.preparing ?? []).map((p) => `- ${p}`).join("\n")}`]),
    "",
    "Before you call write_practice_item, read the problem the learner will get beside your working and your key, and correct anything that disagrees. Then give the finished item by calling write_practice_item once.",
  );
  return parts.join("\n");
}

// ---- Gathering the input ----------------------------------------------------------------------------------------

export interface WriteItemDeps {
  db: StudyDb;
  studyDir: string;
  notes: NoteStore;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock">;
  page?: PageDeps;
  /** The figures service: with it a problem the app writes may have figures, drawn before the item is kept. */
  figures?: TextFigures;
}

/** What the figure writer is told about a Practice problem's text. */
const ITEM_FIGURE_ABOUT =
  'This text is a Practice problem and, after the line "Shown after the learner hands in their work", its worked solution. A figure in the problem gives what the problem supplies and leaves the learner\'s work undone. A figure in the solution may show the completed work.';

/** The bank problem a spec names (as itself or as a model). */
function bankProblemOf(spec: ItemSpec, bank: readonly BankRow[]): BankRow | null {
  const key = spec.bank ?? spec.modelledOn;
  return key === null ? null : (bank.find((b) => b.key === key) ?? null);
}

/** The address of the outside problem a spec is, for an item that is not a variant: a bank problem's own address, or the planner's. */
function outsideAddress(spec: ItemSpec, bank: readonly BankRow[]): string | null {
  if (spec.origin === "outside") return spec.url;
  if (spec.origin === "bank") return bankProblemOf(spec, bank)?.url ?? null;
  return null;
}

export type Readability =
  /** A problem the app writes. */
  | { kind: "written" }
  /** A problem the user's files hold, with its statement saved. */
  | { kind: "saved" }
  /** An outside problem on a site the app can read: the writer reads it with read_page. */
  | { kind: "readable"; url: string }
  /** An outside problem the app cannot read: the item is its name and link, and the user pastes the statement. */
  | { kind: "unreadable"; name: string; url: string };

/** Whether an item's problem can be written by the app, from the spec and the sources the planner said it can read (PD-3, PD-17). */
export function readabilityOf(db: StudyDb, entry: Pick<EntryRow, "subject"> & Partial<Pick<EntryRow, "id">>, plan: Pick<ItemPlan, "spec" | "kind">): Readability {
  const subject = entry.subject ?? "";
  const bank = bankOf(db, subject);
  const spec = plan.spec;
  if (plan.kind === "variant" || spec.origin === "written") return { kind: "written" };
  const row = bankProblemOf(spec, bank);
  if (spec.origin === "bank" && row?.statement !== null && row?.statement !== undefined) return { kind: "saved" };
  const url = outsideAddress(spec, bank);
  const name = spec.origin === "bank" ? (row?.title ?? spec.bank ?? "") : (spec.name ?? "");
  if (url === null) return { kind: "unreadable", name, url: "" };
  const host = hostOf(url);
  const courses = entry.id === undefined ? [] : db.prepare("SELECT subject_code FROM practice_placements WHERE entry_id = ? AND active").all(entry.id);
  const source = (courses.length ? courses.flatMap((r) => sourcesOf(db, String(r.subject_code))) : sourcesOf(db, subject))
    .find((s) => s.ticked && s.canRead === "yes" && hostOf(s.url) === host);
  return source?.canRead === "yes" ? { kind: "readable", url } : { kind: "unreadable", name, url };
}

/** What the entry's last three finished items were, with how each went and what the user gave on a miss. */
function recentItems(items: readonly ItemRow[], attempts: readonly AttemptRow[]): RecentItem[] {
  const finished = items.filter((i) => i.state === "finished").slice(-3).reverse();
  return finished.map((i) => {
    const a = [...attempts].reverse().find((x) => x.itemId === i.id);
    const ticked = (a?.work as { ticks?: { text: string; covered: boolean }[] } | null | undefined)?.ticks;
    const ticks = Array.isArray(ticked) ? { had: ticked.filter((p) => p.covered).map((p) => p.text), lacked: ticked.filter((p) => !p.covered).map((p) => p.text) } : null;
    return { rung: i.rung, statement: i.content.statement, result: a?.countedAs ?? null, score: a?.score ?? null, work: a !== undefined && (a.countedAs === "miss" || a.countedAs === "assisted") ? (a.work ?? null) : null, ticks };
  });
}

/**
 * The other skills a mixed problem the app writes may draw on: the earlier skills the user has started, and for a variant also the skills
 * the item it varies used (started already when it was written). Only a skill (an Apply concept) mixes: the other ideas a written problem
 * records as needed are offered through the course's ideas instead.
 */
function mixedSkills(db: StudyDb, entry: EntryRow, plan: ItemPlan): { key: string; title: string }[] {
  const skills = partnerSkills(db, entry);
  if (plan.variantOf === null) return skills;
  const titles = new Map(courseConcepts(db, entry.subject ?? "").filter((c) => c.depth === "Apply").map((c) => [c.key, c.title]));
  const kept = recordedNeeds(db, entry, plan.variantOf).flatMap((key) => (skills.some((s) => s.key === key) || !titles.has(key) ? [] : [{ key, title: titles.get(key) as string }]));
  return [...kept, ...skills];
}

/**
 * The course's other ideas for a problem the app writes for a skill: those the learner has learned (as the guard in partners.ts reads it) or
 * that the skill's own note builds on, since the learner is sent to this skill with those as given; the rest are not learned yet. Undefined
 * for a course with no list of ideas.
 */
function courseIdeasOf(db: StudyDb, entry: EntryRow, builtOn: readonly string[]): CourseIdeas | undefined {
  const { concepts, ready } = partnerChecks(db).course(entry.subject ?? "");
  if (concepts.size === 0) return undefined;
  const others = [...concepts.values()].filter((c) => c.key !== entry.conceptKey);
  const has = (c: { noteId: string }): boolean => ready.has(c.noteId) || builtOn.includes(c.noteId);
  const idea = (c: { key: string; title: string }) => ({ key: c.key, title: c.title });
  return { open: others.filter(has).map(idea), unlearned: others.filter((c) => !has(c)).map(idea) };
}

/**
 * The app's own problem the learner just marked broken at this place on the ladder (the latest item there, set aside), with their reason:
 * the writer of its replacement checks its new problem for that fault. A bank or outside problem marked broken is in the broken list instead.
 */
function replacedProblem(items: readonly ItemRow[], plan: ItemPlan): { statement: string; reason: string } | null {
  const here = items.filter((i) => i.rung === plan.rung && i.slot === plan.slot && i.kind === plan.kind && i.variantOf === (plan.variantOf?.id ?? null) && i.state !== "withdrawn");
  const last = here.at(-1);
  if (last === undefined || last.state !== "set_aside" || last.content.statement === null) return null;
  if (last.kind !== "variant" && last.spec.origin !== "written") return null;
  return { statement: last.content.statement, reason: last.stateReason ?? "marked broken" };
}

/** The writer's input for one item, or the reason it cannot be gathered (a note that is not ready). */
export function gatherItemInput(deps: WriteItemDeps, entry: EntryRow, plan: ItemPlan, items: readonly ItemRow[], read: Readability): { ok: true; input: PracticeWriterInput } | { ok: false; message: string } {
  const { db } = deps;
  const subject = entry.subject ?? "";
  const rungs = rungsOf(db, entry.id);
  const rung = rungs.find((r) => r.number === plan.rung);
  const bank = bankOf(db, subject);
  const bankRow = bankProblemOf(plan.spec, bank);
  let concept: WriterNote | null = null;
  let prerequisites: WriterNote[] = [];
  let lesson: { win?: string; taught: string; text?: string } | null = null;
  const needs: WriterNote[] = [];
  const requiredSkills: string[] = [];
  if (entry.kind === "skill") {
    const gathered = entry.noteId === null ? null : gatherWriterInput({ db, studyDir: deps.studyDir, notes: deps.notes }, entry.noteId);
    if (gathered === null) return { ok: false, message: "The skill's note could not be read, or it is not ready to study yet." };
    concept = gathered.concept;
    prerequisites = gathered.prerequisites;
    const taught = gathered.justTaught;
    if (taught !== undefined) lesson = { ...(taught.win === undefined ? {} : { win: taught.win }), taught: taught.taught, ...(taught.text === undefined ? {} : { text: taught.text }) };
  } else {
    for (const key of entry.needs) {
      const skill = entryByKey(db, subject, key);
      if (conceptRow(db, subject, key)?.status === "dropped") continue;
      const note = skill?.noteId === null || skill === null ? null : deps.notes.read(skill.noteId);
      const given = note === null ? null : writerNote({ db, studyDir: deps.studyDir, notes: deps.notes }, note);
      if (given === null || skill === null) return { ok: false, message: `The note for “${skill?.title ?? key}” could not be read.` };
      needs.push(given);
      // An idea the course no longer takes to Apply may be used in the problem. It is not what the problem asks the learner to show.
      if (skill.active) requiredSkills.push(skill.title);
    }
    if (needs.length === 0) return { ok: false, message: "The notes of the skills this capstone needs could not be read." };
  }
  const attempts = attemptsOf(db, entry.id);
  const earlier = plan.spec.varies === null ? null : /^(\d+)\.(\d+)$/.exec(plan.spec.varies);
  const variesItem = earlier === null ? undefined : items.find((i) => i.ladderRevision === entry.ladderRevision && i.rung === Number(earlier[1]) && i.slot === Number(earlier[2]) && i.state !== "withdrawn" && i.state !== "set_aside");
  const variantAttempt = plan.variantOf === null ? undefined : [...attempts].reverse().find((a) => a.itemId === (plan.variantOf as ItemRow).id);
  const assessment = latestEntryAssessment(db, entry);
  const learner = lessonLearner(db, entry.subject === null ? [] : [entry.subject]);
  const wanted = plan.spec.workspace === "code_box" ? (entry.recipe?.codeLanguage ?? null) : null;
  const availableSkills = entry.kind === "skill" && rung?.kind === "mixed" && plan.spec.origin === "written" ? mixedSkills(deps.db, entry, plan) : undefined;
  const courseIdeas = entry.kind === "skill" && read.kind === "written" ? courseIdeasOf(db, entry, concept?.prerequisites ?? []) : undefined;
  const replaces = replacedProblem(items, plan);
  return {
    ok: true,
    input: {
      subject: { code: subject, name: (db.prepare("SELECT name FROM subjects WHERE code = ?").get(subject) as { name: string } | undefined)?.name ?? subject },
      entry: { key: entry.key, title: entry.title, kind: entry.kind === "capstone" ? "capstone" : "skill", phase: entry.phase, rung: plan.rung, rungCount: rungs.length, rungKind: rung?.kind ?? "plain", slot: plan.slot, itemsOnRung: rung?.items.length ?? 1 },
      spec: plan.spec,
      recipeReason: entry.recipe?.reason ?? null,
      bank:
        bankRow === null
          ? null
          : {
              key: bankRow.key,
              title: bankRow.title,
              url: bankRow.url,
              summary: bankRow.summary,
              statement: bankRow.statement,
              solution: bankRow.solution,
              from: fromText([problemFile(db, bankRow.sourceId)].filter((f) => f !== null), bankRow),
              figure: bankRow.figureFile !== null,
              asItself: servesAsItself(plan, bankRow),
            },
      variantOf:
        plan.variantOf === null
          ? null
          : { statement: plan.variantOf.content.statement, reference: plan.variantOf.content.reference, keyPoints: plan.variantOf.content.keyPoints, result: variantAttempt?.countedAs ?? null },
      varies: variesItem === undefined ? null : { statement: variesItem.content.statement },
      concept,
      needs,
      prerequisites,
      recent: recentItems(items, attempts),
      requiredSkills,
      assessment: assessment ?? null,
      weak: weakForWriter(db, entry.id),
      lesson,
      ...(availableSkills === undefined ? {} : { availableSkills }),
      ...(courseIdeas === undefined ? {} : { courseIdeas }),
      aboutMe: learner.aboutMe,
      goal: learner.goal,
      toward: learner.toward,
      preparing: preparingWith(db, entry),
      ...(replaces === null ? {} : { replaces }),
      broken: brokenOf(db, subject),
      codeLanguage: wanted,
      readFrom: read.kind === "readable" ? read.url : null,
      partSets: partSetList(db),
    },
  };
}

// ---- Writing one item ---------------------------------------------------------------------------------------

export type WriteItemResult =
  | { ok: true; itemId: number; callId: number | null }
  | { ok: false; message: string; changed?: boolean; outcome?: Exclude<CallOutcome, "ok">; outage?: Outage };

/** Whether the item is a bank problem served as itself: its saved words go to the user as they are (a problem of the user's files, or one the user pasted). */
function servesAsItself(plan: ItemPlan, bankRow: BankRow | null): boolean {
  return plan.kind === "ladder" && plan.spec.origin === "bank" && bankRow !== null && bankRow.statement !== null;
}

/** Where an item's problem came from, when it is or models a problem of the user's own files (PD-14); null for any other item. */
function itemSourceOf(db: StudyDb, subject: string, plan: ItemPlan, bankRow: BankRow | null): ItemSource | null {
  if (bankRow === null || bankRow.origin !== "file") return null;
  const file = problemFile(db, bankRow.sourceId);
  return file === null ? null : { title: file.title, where: whereInFile(bankRow.fileRef), as: servesAsItself(plan, bankRow) ? "itself" : "model", plain: bankRow.fileRef?.page != null };
}

/** The picture of the page that shows a bank problem's figure, as the call reads it: for a problem served as itself, and for a model whose figure the writer must see. */
async function figureAttachments(studyDir: string, bankRow: BankRow | null): Promise<CallAttachment[]> {
  const bytes = bankRow?.figureFile == null ? null : readImage(studyDir, bankRow.figureFile);
  const image = bytes === null ? null : await imageForModel(bytes);
  return image === null ? [] : [{ kind: "images", images: [image], label: "the page that shows the problem's figure" }];
}

/**
 * The set of parts a written problem's drawing is built from: a kept one, grown first by the parts the writer says it lacks, or one made
 * now (stage F1 of "Answers that fit the problem").
 * When none can be had the problem is kept without parts, and the learner draws with the pad's own tools: a missing tool never stops a
 * problem.
 */
export async function partSetOf(out: Pick<ItemOutput, "answerEditor" | "parts"> & Partial<Pick<ItemOutput, "partsKind" | "partsNeeded">>, spec: ItemSpec, figures: TextFigures | undefined): Promise<PartSet | null> {
  if (out.answerEditor?.kind !== "drawing" || !asksFinal(spec)) return null;
  const name = out.parts?.trim();
  const kind = out.partsKind?.trim();
  return !name || !kind ? null : ((await figures?.partSet?.({ name, kind }, out.partsNeeded ?? [])) ?? null);
}

/** The content of an item made from a writer's answer. */
function contentOf(out: ItemOutput, plan: ItemPlan, read: Readability, from: { source: ItemSource | null; figure: string | null; partSet: string | null; editor?: StructuredEditor | null }): ItemContent {
  const code: CodeParts | null = out.code === null ? null : { ...out.code };
  return {
    workspace: plan.spec.workspace,
    checks: [...plan.spec.checks],
    name: read.kind === "readable" ? (plan.spec.name ?? null) : null,
    url: read.kind === "readable" ? read.url : null,
    statement: out.statement,
    minutes: out.minutes,
    nudge: out.nudge,
    reference: out.reference,
    keyPoints: out.keyPoints,
    costs: out.costs,
    answerKey: out.answerKey,
    ...(out.answerKind == null || !asksFinal(plan.spec) ? {} : { answerKind: out.answerKind }),
    ...(out.handIn == null || !inApp(plan.spec) ? {} : { handIn: out.handIn }),
    ...(out.answerExample == null || !asksFinal(plan.spec) ? {} : { answerExample: out.answerExample }),
    ...(out.showWork == null || !marksMethod(plan.spec) ? {} : { showWork: out.showWork }),
    ...(out.answerEditor == null || out.answerEditor.kind === "text" || !asksFinal(plan.spec) ? {} : { answerEditor: from.editor ?? out.answerEditor }),
    ...(out.symbols == null || !inApp(plan.spec) ? {} : { symbols: out.symbols }),
    ...(from.partSet === null ? {} : { partSet: from.partSet }),
    code,
    // Only an outside item's report asks for its answer; the field says whether that answer is code.
    ...(plan.spec.workspace === "outside_site" && out.codeAnswer !== null ? { codeAnswer: out.codeAnswer } : {}),
    // A problem the app writes keeps the ideas its writer found it needs, an empty list too, so that list and not the planner's is what it
    // needs; a problem of a site, the bank or the learner's files keeps what the planner or the bank recorded for it.
    ...(read.kind !== "written" || out.alsoUses == null ? {} : { alsoUses: [...out.alsoUses] }),
    ...(out.methodPoint == null || !plan.spec.checks.includes("judge") ? {} : { methodPoint: out.methodPoint }),
    ...(from.source === null ? {} : { source: from.source }),
    ...(from.figure === null ? {} : { figure: from.figure }),
  };
}

/**
 * Writes the entry's next item for its place on the ladder and keeps it as the entry's waiting item. An outside problem the app cannot
 * read makes the item with no call. A failed call comes back as it is: the queue records it and never starts the same entry again by itself.
 */
export async function writeItem(deps: WriteItemDeps, entry: EntryRow, plan: ItemPlan, items: readonly ItemRow[]): Promise<WriteItemResult> {
  const claim = plan.spec.origin === "written" ? null : reserveProblem(deps.db, entry, plan.spec);
  if (!claim && plan.spec.origin !== "written") return { ok: false, changed: true, message: "Another skill already has this problem." };
  try {
    return await writeReserved(deps, entry, plan, items, claim);
  } finally {
    if (claim) releaseProblem(deps.db, claim);
  }
}

async function writeReserved(deps: WriteItemDeps, entry: EntryRow, plan: ItemPlan, items: readonly ItemRow[], claim: Reservation | null): Promise<WriteItemResult> {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const read = readabilityOf(db, entry, plan);
  const layer = entry.kind === "capstone" ? "capstone" : "skill";
  const base = { entryId: entry.id, rung: plan.rung, slot: plan.slot, kind: plan.kind, variantOf: plan.variantOf?.id ?? null, layer, spec: plan.spec } as const;

  if (read.kind === "unreadable") {
    const content: ItemContent = {
      workspace: plan.spec.workspace,
      checks: [...plan.spec.checks],
      name: read.name,
      url: read.url === "" ? null : read.url,
      statement: null,
      minutes: null,
      nudge: null,
      reference: null,
      keyPoints: [],
      costs: null,
      answerKey: null,
      code: null,
      // No call writes this item, so the planner's view of its answer is all there is; with none the item counts as a coding item.
      ...(plan.spec.workspace === "outside_site" && plan.spec.codeAnswer != null ? { codeAnswer: plan.spec.codeAnswer } : {}),
    };
    return { ok: true, itemId: insertItem(db, { ...base, content, basis: "none", referenceBy: null }, clock), callId: null };
  }

  const gathered = gatherItemInput(deps, entry, plan, items, read);
  if (!gathered.ok) return { ok: false, message: gathered.message };
  // A correction during the call has no waiting item to withdraw yet.
  const skills = gathered.input.concept ? [gathered.input.concept] : gathered.input.needs;
  const revisions = skills.map(({ id }) => ({ id, count: deps.notes.read(id)!.revised.length }));
  const bankRow = bankProblemOf(plan.spec, bankOf(db, entry.subject ?? ""));
  const attachments = await figureAttachments(deps.studyDir, bankRow);
  // The writer is told of a figure's picture only when the picture could be read and is attached.
  const input: PracticeWriterInput = gathered.input.bank?.figure === true && attachments.length === 0 ? { ...gathered.input, bank: { ...gathered.input.bank, figure: false } } : gathered.input;
  const reads = new PageReads();
  const wantsTests = plan.spec.workspace === "code_box" && plan.spec.checks.includes("tests");
  const code = await openCodeTool({ ...deps.call, db, clock }, { courses: checkingHolders(db, entry) }, "practice_writer", { language: input.codeLanguage, tests: wantsTests });
  if (wantsTests) {
    // A code box item is kept only when its reference passed its own tests in a container, so without the container it cannot be written now.
    const wanted = input.codeLanguage;
    if (wanted === null) return { ok: false, message: "This item is done in the code box, but its recipe names no language for it." };
    if (code === null || code.tests === undefined || !code.languages.some((l) => l === wanted)) {
      const status = await codeBoxStatus({ db, clock, ...(deps.call?.codeChecking === undefined ? {} : { codeChecking: deps.call.codeChecking }) }, checkingHolders(db, entry), wanted);
      return { ok: false, message: `A code item cannot be written yet, because its tests must be run first. ${status.ready ? "The checking container could not be found." : status.text}` };
    }
  }
  const check: ItemCheckContext = {
    spec: plan.spec,
    readFrom: input.readFrom,
    hasSourceSolution: takesSourceSolution(input),
    codeLanguage: input.codeLanguage,
    reads,
    runs: code?.runs,
    tests: code?.tests,
    savedStatement: input.bank?.asItself === true ? input.bank.statement : null,
    ...(input.availableSkills === undefined ? {} : { mixedOffers: input.availableSkills.map((s) => s.key) }),
    ...(input.courseIdeas === undefined ? {} : { courseIdeas: input.courseIdeas }),
    earlier: [input.variantOf?.statement, input.varies?.statement, input.replaces?.statement, input.bank !== null && !input.bank.asItself ? input.bank.statement : null].filter((t): t is string => typeof t === "string"),
    rungKind: input.entry.rungKind,
  };
  /** One writing of the item, with the figures it may use. Each writing is a call of its own, so the runs of an earlier one count for nothing. */
  const write = (choices: FigureChoices) => {
    code?.runs.clear();
    code?.tests?.clear();
    return runModelCall(
      { ...deps.call, db, clock },
      {
        job: "practice_writer",
        system: withCodeRules(PRACTICE_WRITER_BRIEF, code),
        prompt: practiceWriterPrompt(input, choices, code !== null),
        shape: itemShape({ ...check, figures: choices }),
        tools: [...(input.readFrom === null ? [] : [readPageTool(reads, deps.page)]), ...(code?.tools ?? [])],
        ...(attachments.length === 0 ? {} : { attachments }),
      },
    );
  };
  // Only a problem the app writes has figures of its own: an outside site's problem and one served as itself keep their own material.
  const figures = input.readFrom === null && input.bank?.asItself !== true ? deps.figures : undefined;
  const offers = figures?.offers([...(input.concept === null ? [] : [input.concept]), ...input.needs, ...input.prerequisites].map((n) => n.id)) ?? [];
  let result = await write(figures === undefined ? NO_FIGURES : { canDraw: await figures.ready(), offers });
  if (!result.ok) return { ok: false, message: result.reason, outcome: result.outcome, ...(result.outage === undefined ? {} : { outage: result.outage }) };
  // A problem cannot be done without its figure, so the figures are drawn before the item is kept.
  const drawFigures = async (value: ItemOutput) => {
    const asked = figures?.resolve(value.figures ?? [], marksIn([value.statement, value.reference])) ?? [];
    if (figures === undefined || asked.length === 0) return { text: null, drawn: [] };
    const text: KeptText = { subject: entry.subject ?? "", title: entry.title, about: ITEM_FIGURE_ABOUT, text: `${value.statement}\n\nShown after the learner hands in their work:\n\n${value.reference}` };
    const drawn = await figures.drawNow(text, asked);
    return drawn === null ? null : { text, drawn };
  };
  let itemFiguresDrawn = await drawFigures(result.value);
  if (itemFiguresDrawn === null) {
    // A figure that could not be drawn: the item is written once more, this time with no new figure.
    result = await write({ canDraw: false, offers });
    if (!result.ok) return { ok: false, message: result.reason, outcome: result.outcome, ...(result.outage === undefined ? {} : { outage: result.outage }) };
    itemFiguresDrawn = await drawFigures(result.value);
    if (itemFiguresDrawn === null) return { ok: false, message: "The item's figure could not be drawn.", outcome: "error" };
  }
  // A problem served as itself is given to the user word for word, whatever the writer gave back; and the source's own solution, when the
  // writer's basis says the reference is it, is that solution as the file words it.
  const served = input.bank?.asItself === true ? input.bank : null;
  const out: ItemOutput =
    served === null
      ? result.value
      : { ...result.value, statement: served.statement as string, ...(result.value.basis === "source_solution" && served.solution !== null ? { reference: served.solution } : {}) };
  // The reference is the source's own when the bank problem came with one (and the writer says so); every other reference is the app's (P-9).
  const referenceBy = out.basis === "source_solution" ? "source" : "app";
  const partSet = await partSetOf(out, plan.spec, deps.figures);
  // The learner may have changed the start or replanned its ladder during the call.
  // Check after the last await, in the same turn as the insert. An unreadable link above has no await.
  const current = entryById(db, entry.id);
  const next = current?.active ? nextPlanOf(db, current, claim ?? undefined) : null;
  if (!current || !next || waitingItem(db, entry.id) || current.phase !== entry.phase || current.ladderRevision !== entry.ladderRevision || next.rung !== plan.rung || next.slot !== plan.slot ||
      next.variantOf?.id !== plan.variantOf?.id || JSON.stringify(next.spec) !== JSON.stringify(plan.spec) ||
      revisions.some(({ id, count }) => deps.notes.read(id)?.revised.slice(count).some((r) => r.meaningChanged))) {
    return { ok: false, changed: true, message: "The next problem has changed." };
  }
  // With a set that holds the drawing's ground, the page starts with that board (groundedEditor).
  const editor = out.answerEditor == null || out.answerEditor.kind === "text" ? null : groundedEditor(out.answerEditor, out.statement, out.answerKind?.form ?? null, partSet);
  const itemId = insertItem(db, { ...base, content: contentOf(out, plan, read, { source: itemSourceOf(db, entry.subject ?? "", plan, bankRow), figure: served === null ? null : (bankRow?.figureFile ?? null), partSet: partSet?.id ?? null, editor }), basis: out.basis, referenceBy, author: result.author, callId: result.callId, input }, clock);
  // The findings this item was written to aim at are answered; a finding made while it was being written is not, and the next item meets it.
  if (input.weak.length > 0) markWeakAnswered(db, input.weak.map((w) => w.id), itemId);
  if (itemFiguresDrawn.text !== null) figures?.keep(itemFigures(itemId), itemFiguresDrawn.text, itemFiguresDrawn.drawn);
  return { ok: true, itemId, callId: result.callId };
}

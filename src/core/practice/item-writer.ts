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
import { defineShape } from "../calls/output-shape.ts";
import type { Outage } from "../calls/outage.ts";
import { systemClock, type Clock } from "../clock.ts";
import { declaredTests } from "../containers/code-tests.ts";
import { checkedClaimProblem, openCodeTool, referenceRunProblems, withCodeRules, type CodeRuns, type TestRuns } from "../containers/code-tool.ts";
import { languageById } from "../containers/languages.ts";
import type { StudyDb } from "../db.ts";
import { lessonLearner } from "../teach/learner-context.ts";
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
import type { Basis, CodeParts, ItemContent, ItemSource } from "../../shared/practice-lists.ts";
import { isNumericKey } from "./answer-key.ts";
import { fileSourcesOf, fromText, whereInFile } from "./files-store.ts";
import { imageForModel, readImage } from "./images.ts";
import { attemptsOf, insertItem, type AttemptRow, type ItemRow } from "./items.ts";
import type { ItemPlan } from "./ladder.ts";
import { readPageTool } from "./page-tool.ts";
import { PageReads } from "./shapes.ts";
import { bankOf, brokenOf, courseConcepts, entryByKey, hostOf, rungsOf, sourcesOf, type BankRow, type EntryRow } from "./store.ts";
import { partnerSkills, recordedNeeds } from "./partners.ts";
import { markWeakAnswered, weakForWriter, type WeakForWriter } from "./weak.ts";
import { WORKSPACE_LABEL } from "../../shared/practice.ts";
import { itemFigures } from "../../shared/figures.ts";
import { FIGURE_HOW, NO_FIGURES, askProblems, figureAsksSchema, figuresSection, marksIn, textsIn, type FigureChoices } from "../figures/asks.ts";
import type { TextFigures } from "../figures/figures.ts";
import type { KeptText } from "../figures/kept.ts";

// ---- What the writer hands back ---------------------------------------------------------------------

// No field has a longest length and no list a largest size: how long an item is and how many key points it has are the writer's to
// decide (the user, 2026-11-27: no limit on what the user gets).
const text = z.string().trim().min(1);
/** A file's text, kept exactly as given (a test program or a solution is run as written, so its spaces are not trimmed). */
const fileText = z.string().refine((s) => s.trim() !== "", "must not be empty");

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
  answerKey: z.array(text).nullable().describe("When the item's checks include answer_key: the value, the set of values or the short exact answer, as plain strings the app compares with the user's answer. Otherwise null."),
  basis: z.enum(WRITER_BASES).describe("What the key rests on: source_solution (the source's own solution, given to you), code_run (a value you worked out by running code with run_code in this call, and the run finished cleanly), tests_passed (the code box's reference solution passed every test when you ran it with run_code), outside_site (the outside site's own judge checks the work; the item has no key of its own), writer_answer (one definite answer that code cannot work out; it will be shown as 'the writer's answer, not checked'), key_points (open work: the key points are the key)."),
  code: z
    .object({
      language: text.describe("The code box's language, by its id."),
      testProgram: fileText.describe("The whole test program. It loads the user's file, runs the tests and prints one marked line for each test, as the rules for the code box say. It prints nothing else of its own."),
      solution: fileText.describe("The reference solution as the user's file: the whole file, the code that passes every test. It is never shown to the user while they work."),
      starter: z.string().nullable().describe("The file the user's editor opens with: the signature and a stub with the work left to do, or null for an empty file. It is not the solution."),
      exampleTests: z.array(text).min(1).describe("The example tests, which the user sees and may Run: each as one short line with the call and what it should give. They are e1, e2, ... in this order, and the test program must report each by that id."),
      hiddenTests: z.array(text).describe("The hidden tests, which only Submit runs: the kind of case each checks, one short line each (for example 'a list with one item', 'a large input that only the intended approach finishes in time'). They are h1, h2, ... in this order. The user is told this line when the test fails, never its input, so do not put the input in it."),
      dataFiles: z.array(z.object({ name: text, content: z.string() })).describe("Small data files the code reads (a CSV file, for example), each with its name and contents; an empty list when there are none."),
    })
    .nullable()
    .describe("For an item done in the code box: its parts. Otherwise null."),
  alsoUses: z
    .array(text)
    .nullable()
    .optional()
    .describe("For a mixed problem you write: the keys of the other skills its answer needs, each one from the list of skills the learner has started. Otherwise null."),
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
  /** What read_page did in this call, by host. */
  reads: PageReads;
  /** The runs of run_code in this call; absent when the call has no code tool. */
  runs: CodeRuns | undefined;
  /** The runs of run_tests in this call (a code box item); absent when the call has no such tool. */
  tests?: TestRuns | undefined;
  /** The statement is a problem's saved words, which code puts into the item whatever the writer gives (a problem of the user's own files, or one the user pasted). */
  servesSaved?: boolean;
  /** Which figures the item may use; without it, none. */
  figures?: FigureChoices;
  /** For a mixed problem the app writes: the keys of the other skills it may draw on. When there are some, it must name the ones it uses. */
  mixedOffers?: readonly string[];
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
  if (out.statement.length < 20 && ctx.servesSaved !== true) problems.push("statement: the statement is too short to be a whole problem.");
  if ((checks.includes("judge") || checks.includes("ticks")) && out.keyPoints.length < 2) problems.push("keyPoints: a problem that is judged or ticked needs at least two key points.");
  if (new Set(out.keyPoints.map((p) => p.toLowerCase())).size !== out.keyPoints.length) problems.push("keyPoints: two key points are the same.");

  if (checks.includes("answer_key")) {
    if (out.answerKey === null || out.answerKey.length === 0) problems.push('answerKey: the item\'s checks include answer_key, so give the answer key.');
  } else if (out.answerKey !== null) problems.push("answerKey: this item has no answer_key check, so answerKey must be null.");

  const allowed = allowedBases(checks, ctx.hasSourceSolution);
  if (!allowed.includes(out.basis)) problems.push(`basis: "${out.basis}" does not fit this item. For its checks (${checks.join(", ")}) use one of: ${allowed.join(", ")}.`);
  // A number is something code can work out, so with the tool in this call the writer's own answer is not enough for one (PD-18, PD-19).
  if (out.basis === "writer_answer" && ctx.runs !== undefined && out.answerKey !== null && isNumericKey(out.answerKey)) {
    problems.push('basis: the answer key is a number, which code can work out. Work it out with run_code in this call and use the basis "code_run". "writer_answer" is only for an answer code cannot work out.');
  }
  if (out.basis === "code_run") {
    const claim = checkedClaimProblem(ctx.runs, "basis");
    if (claim !== null) problems.push(claim.replace('the working is marked "checked"', `the basis is "${out.basis}"`).replace(', or leave "checked" out.', ", or use another basis."));
  }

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

  const offers = ctx.mixedOffers ?? [];
  if (offers.length > 0) {
    const named = out.alsoUses ?? [];
    if (named.length === 0) problems.push(`alsoUses: this is a mixed problem, so it uses at least one other skill the learner has started. Name the ones its answer needs, by key: ${offers.join(", ")}.`);
    for (const k of named) if (!offers.includes(k)) problems.push(`alsoUses: "${k}" is not one of the skills the learner has started. Use only these: ${offers.join(", ")}.`);
  }

  if (ctx.readFrom !== null) {
    const host = hostOf(ctx.readFrom);
    if (host === null || !ctx.reads.read(host)) problems.push(`statement: the problem is on ${host ?? ctx.readFrom}. Read its page with read_page in this call and give the statement as the page gives it; never write an outside problem from memory.`);
  }
  return problems;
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
  assessment: PastAssessment | null;
  /** What a capstone's judge found weak in this skill and no item has answered yet (PD-39); empty for an item stored before slice 2. */
  weak: WeakForWriter[];
  /** The skill's finished lesson: its win and what it explained and showed how to do. Absent when there is none, and in an item stored before the field. */
  lesson?: { win?: string; taught: string } | null;
  /** For a mixed problem the app writes: the other skills it may draw on, those the learner has started. Absent for any other item. */
  availableSkills?: { key: string; title: string }[];
  aboutMe: string;
  goal: string;
  broken: { problems: { key: string; title: string; url: string | null; reason: string }[]; links: { url: string; reason: string }[] };
  codeLanguage: string | null;
  /** The problem's own page must be read with read_page (an outside problem the app can read). */
  readFrom: string | null;
}

export const PRACTICE_WRITER_BRIEF = `You are the item writer in a personal study app. You write one practice item for one skill, from the notes you are given, and give it to the app by calling the write_practice_item tool once. A practice item is one problem the user works on to learn to use an idea. The user may spend half an hour on it, so a wrong key costs a lot: take care that every answer you give is right.

## What you work from
- The skill's note, and the notes it builds on (for a capstone, the notes of the skills it needs). Each is shown with its unusable claims already removed. A sentence that a saved source backs ends with an anchor such as ⟦c3⟧. You do not cite anything: an item has no citations. The notes tell you what the idea is.
- The place of the item on the skill's ladder: its rung and kind, and what the planner said about it (where its problem comes from, what it should be like, the insight it needs, the item it varies). Plain: the skill shown plainly. Varied: the same idea in a new setting or with new numbers. Harder: more steps, an edge case and, when the subject has such limits (code or numbers), a tighter limit. Disguised: the skill is not named and the problem does not look like the plain one. Mixed: the skill together with one or more earlier skills, unnamed in the problem.
- Sometimes a problem of the problem bank, or an outside problem. Sometimes the item it is a variant of. A problem of the learner's own files (a past exam, a problem set) comes with its words exactly as the file has them, its solution when the file has one, and sometimes the picture of the page that shows its figure.
- What the skill's lesson showed, when the learner has finished it: its win and what it explained and showed how to do. It tells you what the learner was taught, and is never a source of facts.
- For a mixed problem you write, the other skills the learner has started, by key and title.
- The user's last items on this skill with how each went, the latest conversation's findings about the skill, About me and the goals. They are background only.
- Problems and links marked broken. You never pick or use them.

## What you write
- The statement is one problem, complete: it states every condition the answer depends on, and it has one reading. It does not teach the idea: the user has a Study button for the note. It does not name the method when the rung is disguised or mixed.
- Before you keep a problem you write, work it from its statement as the learner will see it. Check that they can find the answer with the skill at this rung and the other skills open to them: what the skill's lesson showed, the notes it builds on and, for a mixed problem, the skills listed for it. A plain first problem is within reach after the lesson; a harder rung may ask for more steps, a less familiar setting and choosing and combining methods for themselves.
- For a mixed problem you write, use at least one of the other skills listed for it, and name in alsoUses every one its answer needs. Keep the names of the methods out of the statement.
- A problem on an outside site: read its page with read_page and give the statement as the page gives it. Never write an outside problem's statement from memory: code checks that you read the page in this call.
- A variant keeps the idea and changes the surface: new numbers or a new setting. It gives the same kind of information and asks for the same kind of work, so never turn the question around, even when the planner's words suggest it. It is a new problem, never a copy. When a number is the answer, work out the new answer again: with run_code, from the problem's own new figures, and print the result.
- A problem of the learner's own files that is served as itself is the learner's problem, not yours: the app puts its saved words into the item, so you write the nudge, the key points and the key for it. When the file gave a solution, that is the reference (basis source_solution). When it gave none, the reference is yours: it is the app's own, and the learner is told so. A problem the learner's file only models is a model: write a new problem on its idea, never a copy.
- A figure is optional in a problem you write. Use one where it belongs naturally in the problem, especially where someone doing this kind of work would expect to be given one. Give the learner the information the problem supplies. Leave them the work the problem asks them to do. If drawing a construction, choosing a layout or finding a value is part of the work, keep that part out of the figure they are given, and say in hidden what that is. For a new version of a problem, use its new values and conditions throughout the figure. A worked solution may have its own figure showing the completed work. ${FIGURE_HOW} A figure's line stands in the statement or in the reference solution, and nowhere else. A problem of an outside site, and a problem of the learner's own files that is served as itself, keeps its own material and has no figure of yours.
- The minutes are an honest estimate for this user on this rung.
- The first nudge says what to notice and never the method or the answer.
- The reference solution is a worked solution. Start from the problem's givens and show what suggests each main step, how to carry it out and why it works. Show one sound approach, and keep the key points open to other sound ones; a check of the answer may follow the working. The key points are what any good answer covers, one short sentence each. For open work (a design, an essay, a case analysis) they are what any good answer covers, not one right answer: a different answer that covers them is as good.
- The answer key is only for an item whose checks include answer_key: the value, the set of values or the short exact answer, as plain strings. Numbers are written as numbers (with a decimal point where needed), without units, unless the unit is part of the answer.
- An item done in the app (typed, or on paper) whose checks include answer_key asks the learner for a final answer, which the app compares alone with the key. End the statement by saying what form that final answer takes: its unit, how to round it, and, for several values, that they are separated by commas (for example "Give the amount in dollars, to the nearest cent."). The key is written in exactly that form.
- A capstone is a whole piece of work that needs the skills together, such as an essay, a proof, a program or a design: its statement gives the requirements, the size of the task where that matters, and what must be decided, and it does not say which skills to use. Its key points are what any good answer covers (the parts, the choices and the reasons for them), not one right answer.
- An item done on paper with the check "ticks" is work the learner does on paper (a design, a proof, a worked solution) and then checks against your reference by ticking the key points. Write each key point as a short statement a person can check against their work (for example "Labels both axes of the graph"), and write the reference as an answer a person can read: its parts, how they connect and why.
- An item done on an outside site says in codeAnswer whether the learner's answer is code (a programming problem: true) or words, a number or a worked answer (a language exercise, a science or maths problem: false). The report asks for code only when it is true, and otherwise asks for the learner's answer or a screenshot of it.
- A code box item is a program the learner writes in the app, and the app runs your tests on it in a sealed box. Give:
  - a statement that names exactly what the learner writes (the function's name, its parameters, what it returns or prints, and the language) and every condition the tests depend on;
  - the learner's starting file (or null), the reference solution as a whole file, the test program, any small data files, the example tests (the learner sees these and may Run them) and the hidden tests (only Submit runs them; each is described by its kind of case, never its input);
  - example tests that are plain cases showing what the problem asks, and hidden tests that cover what the learner must not miss: edge cases of the problem (for example empty input, one item, repeated values), larger inputs where the subject has them, and, when the rung asks for it and speed is part of the skill (the item has costs), a size that only the intended approach finishes within the time limit;
  - the reference's time and space cost, only when speed is part of what the item practises (an algorithm or data-structure problem, where an approach that is correct but slower is not what the item teaches). For any other code item, costs is null: a correct answer is then never failed for being slow.
  The test program loads the learner's file, so the learner's code is never pasted into another program. How the files are named and loaded in the language, and the marked line each test prints, are in the rules for the code box below. Run your reference solution through your test program with run_tests, read what comes back, and fix the test program or the solution until every test passes. Code runs the files again itself, and an item whose reference does not pass every test is sent back to you.

## What its key rests on (the basis)
Every item names what its key rests on. Pick the one that is true:
- source_solution: the problem's own source gave a solution, and you give it as the reference.
- code_run: you worked the answer out by running code with run_code in this call, and the run finished cleanly. Code checks this against the runs of this call. When the answer key is a number and you have run_code, this is the basis to use: write code that works the number out from the problem's own figures (not code that only prints the number you chose) and print it.
- tests_passed: for a code box item, you ran the reference solution through the test program with run_code and every test passed.
- outside_site: the outside site checks the work itself. The item carries no key of its own.
- writer_answer: one definite answer that code cannot work out (a short exact conclusion, a diagnosis). It is shown as "the writer's answer, not checked", so be sure. Code refuses it for a number when you have run_code.
- key_points: open work. The key points are the key.

## What code checks before the user sees the item
The statement is whole; the key points are there (two or more for work that is judged or ticked); the answer key is there when the checks include answer_key and is null when they do not; the basis fits the checks; a basis of code_run or tests_passed has a clean run behind it; a code box item has its code parts (its reference solution passed every test in a run of exactly the files you give; at least one hidden test; no two tests alike; plain data file names), and any other item has none; an item done on an outside site says whether its answer is code, and any other says nothing; an outside problem's page was read in this call. A refused item comes back to you once with each problem as a line; give the whole item again.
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

/** The request for one item: what code gathered, laid out for the writer. */
export function practiceWriterPrompt(input: PracticeWriterInput, figures: FigureChoices = NO_FIGURES): string {
  const e = input.entry;
  const s = input.spec;
  const parts: string[] = [`Write the next practice item for ${e.kind === "capstone" ? "the capstone" : "the skill"} "${e.title}" in ${input.subject.name}.`];
  parts.push(
    `Its place: the learner is ${e.phase === "mastered" ? "keeping this skill up (it is mastered, and this item is an upkeep item on its top rung)" : e.phase === "new" ? "starting this skill" : "climbing this skill"}. Rung ${e.rung} of ${e.rungCount}, ${RUNG_LINE[e.rungKind] ?? e.rungKind}. This is item ${e.slot} of the ${e.itemsOnRung === 1 ? "one item" : `${e.itemsOnRung} items`} the planner gave the rung.`,
  );
  parts.push("", "WHAT THE PLANNER SAID ABOUT THIS ITEM");
  parts.push(`- The insight it needs: ${s.insight}`);
  parts.push(`- Where the learner does it: ${WORKSPACE_LABEL[s.workspace]}. How it is checked: ${s.checks.join(", ")}.`);
  if ((s.workspace === "text_box" || s.workspace === "paper") && s.checks.includes("answer_key")) {
    parts.push("- The learner types a one-line final answer, which the app compares with your answer key. End the statement by saying what form that final answer takes (its unit, how to round it, and, for several values, that they are separated by commas), for example \"Give the amount in dollars, to the nearest cent.\"");
  }
  if (input.recipeReason !== null) parts.push(`- Why the skill is practised this way: ${input.recipeReason}`);
  if (input.variantOf !== null) {
    parts.push("- It is a VARIANT: a new problem that keeps the idea of the earlier item below and changes its surface.");
  } else if (s.origin === "written") {
    parts.push(`- The app writes this problem. What it should be like: ${s.like ?? "(not said)"}`);
  } else if (s.origin === "bank") {
    parts.push("- It is the problem of the problem bank below, served as itself.");
  } else {
    parts.push(`- It is the outside problem "${s.name ?? ""}" at ${s.url ?? ""}.`);
  }
  if (s.modelledOn !== null) parts.push(`- It is modelled on the bank problem ${s.modelledOn}.`);
  if (input.codeLanguage !== null) parts.push(`- The code box's language: ${input.codeLanguage}.`);
  if (input.readFrom !== null) parts.push(`- Read the problem's page with read_page: ${input.readFrom}. Give the statement as the page gives it.`);

  if (input.bank !== null) {
    const b = input.bank;
    parts.push("", `A PROBLEM OF THE PROBLEM BANK [${b.key}]: ${b.title}${b.url === null ? "" : ` (${b.url})`}`, `What it asks: ${b.summary}`);
    if (b.from != null) parts.push(`It is from the learner's own file ${b.from}.`);
    parts.push(b.statement === null ? "Its statement is not saved: read it from its page." : `Its statement, word for word:\n${b.statement}`);
    if (b.asItself === true) parts.push("It is served as itself: the app puts this saved statement into the item exactly as it is, so write the rest of the item (the nudge, the reference, the key points and the key) for it.");
    if (b.figure === true) parts.push("The problem needs a figure. A picture of the page that shows it is attached to this request; read the figure from it.");
    if (b.solution === null) parts.push("It has no solution of its own: write the reference yourself. It is the app's own, not the source's.");
    else if (input.spec.origin === "bank" && input.variantOf === null) parts.push(`The source's own solution (the reference, basis source_solution):\n${b.solution}`);
    else parts.push(`Its solution, as a model for yours (your problem is a new one):\n${b.solution}`);
  }
  if (input.variantOf !== null) {
    const v = input.variantOf;
    parts.push("", "THE EARLIER ITEM THIS IS A VARIANT OF", `How it went: ${v.result ?? "not recorded"}`, `Its statement:\n${v.statement ?? "(an outside problem; its statement was not saved)"}`);
    if (v.reference !== null) parts.push(`Its reference solution:\n${v.reference}`);
  } else if (input.varies !== null) {
    parts.push("", "THE EARLIER ITEM OF THIS LADDER THIS ONE VARIES", input.varies.statement ?? "(its statement is not written yet; follow the planner's words above)");
  }

  if (input.concept !== null) parts.push("", noteSection(asContext(input.concept), "THE SKILL"));
  for (const n of input.needs) parts.push("", noteSection(asContext(n), "A SKILL THE CAPSTONE NEEDS"));
  for (const n of input.prerequisites) parts.push("", noteSection(asContext(n), "A NOTE IT BUILDS ON"));
  if (input.lesson != null) {
    parts.push("", "WHAT THE SKILL'S LESSON SHOWED (what the learner was taught; never a source of facts)");
    if (input.lesson.win !== undefined) parts.push(`Its win: ${input.lesson.win}`);
    parts.push(`How it taught the skill: ${input.lesson.taught}`);
  }
  if (input.availableSkills !== undefined) {
    parts.push("", "THE OTHER SKILLS THIS MIXED PROBLEM MAY USE (the learner has started these)");
    parts.push(input.availableSkills.length === 0 ? "None: the course has no earlier skill, so write the problem from this skill alone, at this rung's difficulty." : input.availableSkills.map((s) => `- ${s.key}: ${s.title}`).join("\n"));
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

  parts.push("", "PROBLEMS AND LINKS MARKED BROKEN (never use these)");
  const broken = input.broken;
  parts.push(
    broken.problems.length === 0 && broken.links.length === 0
      ? "(None.)"
      : [...broken.problems.map((p) => `- ${p.key} ${p.title}${p.url === null ? "" : ` (${p.url})`}: ${p.reason}`), ...broken.links.map((l) => `- ${l.url}: ${l.reason}`)].join("\n"),
  );
  parts.push(
    "",
    figuresSection(figures, "item", "FIGURES"),
    "",
    "ABOUT THE LEARNER",
    input.aboutMe.trim() === "" ? "About me: the learner has not written it yet." : `About me (the learner's words): ${input.aboutMe.trim()}`,
    input.goal.trim() === "" ? "Goals: the learner has not set any." : `Goals (the learner's words, in their order):\n${input.goal.trim()}`,
    "",
    "Give the finished item by calling write_practice_item once.",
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
export function readabilityOf(db: StudyDb, entry: Pick<EntryRow, "subject">, plan: Pick<ItemPlan, "spec" | "kind">): Readability {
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
  const source = sourcesOf(db, subject).find((s) => s.ticked && hostOf(s.url) === host);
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
 * the item it varies used (started already when it was written).
 */
function mixedSkills(db: StudyDb, entry: EntryRow, plan: ItemPlan): { key: string; title: string }[] {
  const skills = partnerSkills(db, entry);
  if (plan.variantOf === null) return skills;
  const titles = new Map(courseConcepts(db, entry.subject ?? "").map((c) => [c.key, c.title]));
  const kept = recordedNeeds(db, entry, plan.variantOf).flatMap((key) => (skills.some((s) => s.key === key) || !titles.has(key) ? [] : [{ key, title: titles.get(key) as string }]));
  return [...kept, ...skills];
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
  let lesson: { win?: string; taught: string } | null = null;
  const needs: WriterNote[] = [];
  if (entry.kind === "skill") {
    const gathered = entry.noteId === null ? null : gatherWriterInput({ db, studyDir: deps.studyDir, notes: deps.notes }, entry.noteId);
    if (gathered === null) return { ok: false, message: "The skill's note could not be read, or it has no claims file yet." };
    concept = gathered.concept;
    prerequisites = gathered.prerequisites;
    const taught = gathered.justTaught;
    if (taught !== undefined) lesson = { ...(taught.win === undefined ? {} : { win: taught.win }), taught: taught.taught };
  } else {
    for (const key of entry.needs) {
      const skill = entryByKey(db, subject, key);
      const note = skill?.noteId === null || skill === null ? null : deps.notes.read(skill.noteId);
      const given = note === null ? null : writerNote({ db, studyDir: deps.studyDir, notes: deps.notes }, note);
      if (given !== null) needs.push(given);
    }
    if (needs.length === 0) return { ok: false, message: "The notes of the skills this capstone needs could not be read." };
  }
  const attempts = attemptsOf(db, entry.id);
  const earlier = plan.spec.varies === null ? null : /^(\d+)\.(\d+)$/.exec(plan.spec.varies);
  const variesItem = earlier === null ? undefined : items.find((i) => i.rung === Number(earlier[1]) && i.slot === Number(earlier[2]) && i.state !== "withdrawn" && i.state !== "set_aside");
  const variantAttempt = plan.variantOf === null ? undefined : [...attempts].reverse().find((a) => a.itemId === (plan.variantOf as ItemRow).id);
  const assessment = latestEntryAssessment(db, entry);
  const learner = lessonLearner(db);
  const wanted = plan.spec.workspace === "code_box" ? (entry.recipe?.codeLanguage ?? null) : null;
  const availableSkills = entry.kind === "skill" && rung?.kind === "mixed" && plan.spec.origin === "written" ? mixedSkills(deps.db, entry, plan) : undefined;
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
              from: fromText(fileSourcesOf(db, subject), bankRow),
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
      assessment: assessment ?? null,
      weak: weakForWriter(db, entry.id),
      lesson,
      ...(availableSkills === undefined ? {} : { availableSkills }),
      aboutMe: learner.aboutMe,
      goal: learner.goal,
      broken: brokenOf(db, subject),
      codeLanguage: wanted,
      readFrom: read.kind === "readable" ? read.url : null,
    },
  };
}

// ---- Writing one item ---------------------------------------------------------------------------------------

export type WriteItemResult =
  | { ok: true; itemId: number; callId: number | null }
  | { ok: false; message: string; outcome?: Exclude<CallOutcome, "ok">; outage?: Outage };

/** Whether the item is a bank problem served as itself: its saved words go to the user as they are (a problem of the user's files, or one the user pasted). */
function servesAsItself(plan: ItemPlan, bankRow: BankRow | null): boolean {
  return plan.kind === "ladder" && plan.spec.origin === "bank" && bankRow !== null && bankRow.statement !== null;
}

/** Where an item's problem came from, when it is or models a problem of the user's own files (PD-14); null for any other item. */
function itemSourceOf(db: StudyDb, subject: string, plan: ItemPlan, bankRow: BankRow | null): ItemSource | null {
  if (bankRow === null || bankRow.origin !== "file") return null;
  const file = fileSourcesOf(db, subject).find((f) => f.id === bankRow.sourceId);
  return file === undefined ? null : { title: file.title, where: whereInFile(bankRow.fileRef), as: servesAsItself(plan, bankRow) ? "itself" : "model", plain: bankRow.fileRef?.page != null };
}

/** The picture of the page that shows a bank problem's figure, as the call reads it: for a problem served as itself, and for a model whose figure the writer must see. */
async function figureAttachments(studyDir: string, bankRow: BankRow | null): Promise<CallAttachment[]> {
  const bytes = bankRow?.figureFile == null ? null : readImage(studyDir, bankRow.figureFile);
  const image = bytes === null ? null : await imageForModel(bytes);
  return image === null ? [] : [{ kind: "images", images: [image], label: "the page that shows the problem's figure" }];
}

/** The content of an item made from a writer's answer. */
function contentOf(out: ItemOutput, plan: ItemPlan, read: Readability, from: { source: ItemSource | null; figure: string | null }): ItemContent {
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
    code,
    // Only an outside item's report asks for its answer; the field says whether that answer is code.
    ...(plan.spec.workspace === "outside_site" && out.codeAnswer !== null ? { codeAnswer: out.codeAnswer } : {}),
    ...(out.alsoUses == null || out.alsoUses.length === 0 ? {} : { alsoUses: [...out.alsoUses] }),
    ...(from.source === null ? {} : { source: from.source }),
    ...(from.figure === null ? {} : { figure: from.figure }),
  };
}

/**
 * Writes the entry's next item for its place on the ladder and keeps it as the entry's waiting item. An outside problem the app cannot
 * read makes the item with no call. A failed call comes back as it is: the queue records it and never starts the same entry again by itself.
 */
export async function writeItem(deps: WriteItemDeps, entry: EntryRow, plan: ItemPlan, items: readonly ItemRow[]): Promise<WriteItemResult> {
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
  const input = gathered.input;
  const reads = new PageReads();
  const wantsTests = plan.spec.workspace === "code_box" && plan.spec.checks.includes("tests");
  const code = await openCodeTool({ db, clock, ...(deps.call?.codeChecking === undefined ? {} : { codeChecking: deps.call.codeChecking }) }, entry.subject ?? "", "practice_writer", wantsTests ? (input.codeLanguage ?? undefined) : undefined);
  if (wantsTests) {
    // A code box item is kept only when its reference passed its own tests in a container, so without the container it cannot be written now.
    const wanted = input.codeLanguage;
    if (wanted === null) return { ok: false, message: "This item is done in the code box, but its recipe names no language for it." };
    if (code === null || code.tests === undefined || !code.languages.some((l) => l === wanted)) {
      const status = await codeBoxStatus({ db, clock, ...(deps.call?.codeChecking === undefined ? {} : { codeChecking: deps.call.codeChecking }) }, entry.subject ?? "", wanted);
      return { ok: false, message: `A code item cannot be written yet, because its tests must be run first. ${status.ready ? "The checking container could not be found." : status.text}` };
    }
  }
  const check: ItemCheckContext = {
    spec: plan.spec,
    readFrom: input.readFrom,
    // Only a problem served as itself has the source's solution as its reference; a variant or a model is the app's own problem.
    hasSourceSolution: plan.kind === "ladder" && plan.spec.origin === "bank" && input.bank?.solution !== null && input.bank?.solution !== undefined,
    codeLanguage: input.codeLanguage,
    reads,
    runs: code?.runs,
    tests: code?.tests,
    servesSaved: input.bank?.asItself === true,
    ...(input.availableSkills === undefined ? {} : { mixedOffers: input.availableSkills.map((s) => s.key) }),
  };
  const bankRow = bankProblemOf(plan.spec, bankOf(db, entry.subject ?? ""));
  const attachments = await figureAttachments(deps.studyDir, bankRow);
  /** One writing of the item, with the figures it may use. */
  const write = (choices: FigureChoices) =>
    runModelCall(
      { ...deps.call, db, clock },
      {
        job: "practice_writer",
        system: withCodeRules(PRACTICE_WRITER_BRIEF, code),
        prompt: practiceWriterPrompt(input, choices),
        shape: itemShape({ ...check, figures: choices }),
        tools: [...(input.readFrom === null ? [] : [readPageTool(reads, deps.page)]), ...(code?.tools ?? [])],
        ...(attachments.length === 0 ? {} : { attachments }),
      },
    );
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
  const itemId = insertItem(db, { ...base, content: contentOf(out, plan, read, { source: itemSourceOf(db, entry.subject ?? "", plan, bankRow), figure: served === null ? null : (bankRow?.figureFile ?? null) }), basis: out.basis, referenceBy, author: result.author, callId: result.callId, input }, clock);
  // The findings this item was written to aim at are answered; a finding made while it was being written is not, and the next item meets it.
  if (input.weak.length > 0) markWeakAnswered(db, input.weak.map((w) => w.id), itemId);
  if (itemFiguresDrawn.text !== null) figures?.keep(itemFigures(itemId), itemFiguresDrawn.text, itemFiguresDrawn.drawn);
  return { ok: true, itemId, callId: result.callId };
}

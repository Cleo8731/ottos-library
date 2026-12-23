// The Practice judge (PD-5 check 4, PD-25, PD-27, PD-28, PD-39): a model reads the user's work beside the item's reference solution and key
// points, ticks each key point the work covers with a reason, and code works out the score (4 of 6) from the ticks. 80% or more passes,
// and for an item whose problem requires a method, only with the key point that names that method covered (`methodShown`).
// The work may be an outside item's code or answer, text typed in the app, or photos of paper work. For an outside item, the site's verdict
// decides correctness and the judge decides the approach: an accepted but slower approach is not a pass yet, and the user is told a faster
// approach exists, not what it is (M29.3). That holds only when speed is part of the skill the item practises, which is when the item's
// reference has costs; with no costs the judge's "slower" is dropped when its answer becomes the record, so nothing downstream sees it.
// For open work (a design, an essay) the key points are what any good answer covers, so a different answer that covers them passes. For a
// pasted problem there is no reference yet, so the judge's one call also writes the reference solution, its key points and, when speed is
// part of the skill, its cost (PD-25); the same call with no work writes only the reference (Give up). For a capstone the judge is given
// the subject's Practice skills and may name the ones the work used badly, from that list only (PD-39).
// A final answer that code cannot settle alone (`compareFinal`) is decided by the judge, by its meaning, in the same call that reads the
// work: right only when it is sure, wrong otherwise, with no third verdict (fair judging, the user, 2026-12-18). It may run code to make
// sure, when the subject has a checking container; Docker is made ready only when it asks (`openCodeTool`, later).
// The judge follows the user's press and runs past the usage stop (PD-33).
import * as z from "zod/v4";
import { runModelCall } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import type { StudyDb } from "../db.ts";
import type { JudgeRecord, PointView, WeakNaming } from "../../shared/practice-item.ts";
import { finalForModel, type AnswerRecord } from "../../shared/answer-record.ts";
import { ANSWER_KIND_WORDS, answersWithCode, type ItemContent } from "../../shared/practice-lists.ts";
import type { CodeTestsRecord } from "../containers/code-tests.ts";
import { testsText } from "./code-item.ts";
import { openCodeTool, withCodeRules } from "../containers/code-tool.ts";
import { asksFinalAnswer, compareFinal, numbersDiffer } from "./answer-key.ts";
import { callDeps, type DoingDeps } from "./hints.ts";
import { addedInWords, answerPictureIn, asTyped, figureAttachments, isWritten, itemContext, pictureNoun, problemText, typedWhere, workAttachments, type ItemContext } from "./item-context.ts";
import { patchItemContent, setItemReferenceBasis } from "./items.ts";
import { passesByKeyPoints } from "./rules.ts";
import { weakCandidates } from "./weak.ts";
import { checkingHolders } from "./store.ts";
import { hasShownWork, pagesOf, photosOf, type ImageRef } from "./work.ts";
import { undoubleTex } from "../../shared/markdown-dollars.ts";

const text = prose.trim().min(1);
const costs = z.object({ time: text.describe('A time cost such as "O(n log n)".'), space: text.describe('A space cost such as "O(1)".') });

export const judgeSchema = z.object({
  read: prose
    .default("")
    .describe("Only when the request says the learner wrote pages by hand: first write out here what you read from those pages, faithfully, as the learner wrote it, with any maths in LaTeX between $ signs. Otherwise an empty string."),
  finalAnswer: z
    .object({
      readAs: text.describe("The learner's final answer as you read it, with any maths in LaTeX between $ signs."),
      verdict: z.enum(["right", "wrong"]).describe('"right" only when you are sure the final answer answers the problem correctly, in a form the problem allows. "wrong" otherwise, and whenever you are not sure.'),
      why: text.describe("One short sentence to the learner that they can check: for a right answer, how it is the key's answer or another right answer; for a wrong one, what is wrong with it."),
    })
    .nullable()
    .default(null)
    .describe("Only when the request asks you to decide the learner's final answer: your decision, by the rules for deciding a final answer. Otherwise null."),
  reference: z
    .object({
      solution: text.describe("A worked reference solution a learner can read, step by step, with its code when the problem is a coding problem."),
      keyPoints: z.array(text).min(2).describe("The key points of a good answer: what any good answer covers, one short sentence each. Include the approach the problem is built around."),
      costs: costs.nullable().describe("The reference's time and space cost, only when how fast it runs or how much memory it uses is part of what this problem practises (an algorithm or data-structure problem). Null for any other problem, including a coding problem whose point is not speed."),
    })
    .nullable()
    .describe("Only when the request says the problem has no reference yet: write it here. Otherwise null."),
  verdicts: z
    .array(z.object({ point: z.number().int().min(1).describe("The key point's number in the list, from 1."), covered: z.boolean().describe("True when the learner's work covers this point."), why: text.describe("One short sentence of reason, to the learner.") }))
    .describe("When the request asks you to tick the key points: one entry for every key point, in order. Empty otherwise."),
  reasons: prose.describe("When the request asks you to tick the key points: your reasons overall, to the learner, in a few plain sentences: what the work did well and what it missed. Empty otherwise."),
  yours: costs.nullable().describe("The time and space cost of the learner's approach as you read it from their code; null when you cannot tell or the problem has no costs."),
  slower: z.boolean().describe("True only when speed is part of this problem's skill (the reference has costs) and the learner's approach has a worse time or space cost than the reference's, in a way the problem's intended approach is meant to avoid. False otherwise, always false when the problem has no costs, and false when you cannot tell."),
  wentWrong: prose
    .default("")
    .describe("Only when you decide the learner's final answer is wrong and work was shown beside it: one to three plain sentences, to the learner. Name the first step in their shown work where it went wrong and what was wrong there, when you see one. When you see none, say plainly what is wrong with the answer itself (it was copied wrongly from the work, its form is not the one asked for). Never invent a mistake. Otherwise an empty string."),
  weak: z
    .array(
      z.object({
        skill: z.string().trim().min(1).describe("The key of a skill from the list of the subject's skills the request gives."),
        rung: z.number().int().min(1).describe("The rung of that skill's ladder whose demand the work failed to meet, as the list numbers them. Use 1 when the plain idea itself was wrong."),
        why: text.describe("One short sentence to the learner: how the work used this skill badly."),
      }),
    )
    .default([])
    .describe("Only when the request lists skills: the skills from that list the work used badly, with where and why. Name only skills from the list, only when the work really used one badly, and none when it used them all well. Otherwise an empty list."),
});

export type JudgeOutput = z.infer<typeof judgeSchema>;

/** What a judge call is for: scoring the user's work, or only writing the reference of a pasted problem (Give up, or a miss). */
export type JudgeMode = "judge" | "reference_only";

/** A skill of the subject's Practice entries the judge may name weak (PD-39), with how many rungs its ladder has. */
export interface WeakCandidate {
  key: string;
  title: string;
  /** The kinds of its rungs in order, from rung 1; empty when its ladder is not planned yet. */
  rungs: readonly string[];
}

export interface JudgeCheckContext {
  /** The key points the item already has; empty for a pasted problem, whose reference this call writes. */
  existing: readonly string[];
  mode: JudgeMode;
  /** For a capstone's work: the skills the judge may name weak. Absent for any other item, which names none. */
  skills?: readonly WeakCandidate[];
  /** The item's own reference has costs. Read only when the item already has a reference; a reference this call writes carries its own costs. */
  referenceCosts: boolean;
  /** The work includes handwritten pages, so the judge must write out what it read from them. */
  pages?: boolean;
  /**
   * For an item that asks for a final answer: "right" when code found it is the key's answer, so finalAnswer stays null; "decide" when the
   * judge decides it, so finalAnswer is required, and wentWrong too when it is wrong. Absent for an item that asks for none.
   */
  final?: "right" | "decide";
  /** A final answer was given with no work beside it: there is nothing to tick, so verdicts stay empty, and the decision's why says what is wrong. */
  noWork?: boolean;
  /** Work was shown beside a final answer the judge decides, but the item does not mark it: it is read only for where a wrong answer went wrong, so verdicts stay empty. */
  unmarked?: boolean;
}

/**
 * Whether speed is part of the skill this judgement is about: the reference, the item's own or the one this call writes, has costs. When it
 * is not, the judge's "slower" and "yours" mean nothing and are dropped, so a correct answer is never failed for its speed.
 */
export function speedCounts(out: Pick<JudgeOutput, "reference">, ctx: Pick<JudgeCheckContext, "existing" | "referenceCosts">): boolean {
  return ctx.existing.length > 0 ? ctx.referenceCosts : out.reference?.costs != null;
}

/** The problems code finds in a judge's answer, one plain sentence each; none when it may be kept. */
export function checkJudgeOutput(out: JudgeOutput, ctx: JudgeCheckContext): string[] {
  const problems: string[] = [];
  const points = ctx.existing.length > 0 ? ctx.existing.length : (out.reference?.keyPoints.length ?? 0);
  if (ctx.existing.length > 0 && out.reference !== null) problems.push("reference: the problem already has a reference, so reference must be null.");
  if (ctx.existing.length === 0 && out.reference === null) problems.push("reference: the problem has no reference yet, so write it.");
  if (ctx.mode === "reference_only") {
    if (out.verdicts.length > 0) problems.push("verdicts: there is no work to read, so verdicts must be empty.");
    if (out.weak.length > 0) problems.push("weak: there is no work to read, so weak must be empty.");
    return problems;
  }
  problems.push(...weakProblems(out, ctx.skills));
  if (ctx.pages === true && out.read.trim() === "") problems.push("read: the learner wrote pages by hand, so first write out what you read from them.");
  if (ctx.noWork === true) {
    if (out.verdicts.length > 0) problems.push("verdicts: no work was shown beside the final answer, so leave verdicts empty.");
  } else if (ctx.unmarked === true) {
    if (out.verdicts.length > 0) problems.push("verdicts: the work shown is not marked, so leave verdicts empty.");
  } else if (points > 0) {
    const seen = new Set(out.verdicts.map((v) => v.point));
    if (out.verdicts.length !== points || seen.size !== points || [...seen].some((n) => n < 1 || n > points)) problems.push(`verdicts: give exactly one verdict for each of the ${points} key points, numbered 1 to ${points}.`);
  }
  if (ctx.final === "decide" && out.finalAnswer === null) problems.push("finalAnswer: decide whether the learner's final answer is right, by the rules for deciding a final answer.");
  if (ctx.final !== "decide" && out.finalAnswer !== null) problems.push(ctx.final === "right" ? "finalAnswer: code already found the final answer right, so finalAnswer must be null." : "finalAnswer: this problem asks for no final answer, so finalAnswer must be null.");
  const wrong = ctx.final === "decide" && out.finalAnswer?.verdict === "wrong";
  // With no work shown, the decision's why already says what is wrong, and wentWrong is not asked for.
  if (wrong && ctx.noWork !== true && out.wentWrong.trim() === "") problems.push("wentWrong: you decided the final answer is wrong, so say where it went wrong, or, when you see no wrong step, what is wrong with the answer itself.");
  if (!wrong && out.wentWrong.trim() !== "") problems.push("wentWrong: the final answer is not wrong, so wentWrong must be empty.");
  if (ctx.noWork !== true && ctx.unmarked !== true && out.reasons.trim() === "") problems.push("reasons: give your reasons overall.");
  if (out.slower && speedCounts(out, ctx) && out.yours === null) problems.push("yours: when the approach is slower, give the cost of the learner's approach.");
  return problems;
}

/** The problems code finds in the skills the judge named weak: each from the list, once, on a rung its ladder has (PD-39). */
function weakProblems(out: JudgeOutput, skills: readonly WeakCandidate[] | undefined): string[] {
  if (out.weak.length === 0) return [];
  if (skills === undefined) return ["weak: this work is not a capstone's, so no skills were listed. Leave weak empty."];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const w of out.weak) {
    const skill = skills.find((s) => s.key === w.skill);
    if (skill === undefined) problems.push(`weak: "${w.skill}" is not on the list of skills. Name only a skill from the list, by its key.`);
    else if (seen.has(w.skill)) problems.push(`weak: "${w.skill}" is named twice.`);
    else if (w.rung > Math.max(1, skill.rungs.length)) problems.push(`weak: "${w.skill}" has ${Math.max(1, skill.rungs.length)} ${skill.rungs.length <= 1 ? "rung" : "rungs"}, so rung ${w.rung} does not exist.`);
    seen.add(w.skill);
  }
  return problems;
}

/**
 * How a final answer is decided by meaning, the same for the judge and for a contest of its verdict (fair judging, the user, 2026-12-18):
 * right when the judge is sure it answers the problem, in a form the problem allows; wrong otherwise, with no third verdict.
 */
export const FINAL_ANSWER_RULES = `- The answer key is your reference, not the only answer you accept. The final answer is right when you are sure it answers the problem correctly: the key's answer written another way (50% for 0.5, 2x + x^2 for x^2 + 2x, 5 m/s for 18 km/h, "six" for 6), or, only where the request says the problem has several right answers, another right answer.
- The form matters only where the problem asks for one: a rounding, a number of decimal places or significant figures, a unit, a way of writing it (as a decimal, as a fraction in lowest terms, expanded, factorised), an order. Where it asks for one, an answer in another form is wrong even when its value is right. Where it asks for none, any correct form is right. The problem's own words count as asking: "expand" asks for an expanded form, and a chemical symbol or formula is written with its capitals.
- When you are not sure the final answer is right, it is wrong. An answer that cannot be read or whose meaning is unclear is wrong. So is a hedged answer, even one that names a single value ("probably 6", "6?"), and one that offers competing answers where the problem asks for one ("x = 2 or x = 3"). A problem that asks for several values (both roots of an equation) needs all of them, and only them. There is no third verdict.
- Take the problem as clear and its key as right. A final answer whose value differs from the key's is wrong, unless the problem has several right answers and it is another of them, or the problem allows more precision than the key shows ("to at least 2 decimal places") and the answer rounds to the key.
- Decide from the final answer alone. Work that reaches the right answer does not make a wrong final answer right, and a mistake in the work does not make a right final answer wrong.
- Words around the answer do not matter ("The area is 3.14 cm²" for 3.14) unless they change what it says or the problem asked for the number alone and the words are the unit it did not ask for.
- How the app let the learner enter the answer is never part of the form: a matrix as LaTeX, as a table or as rows, values parted by commas or by lines, a formula drawn or typed. Any clear way of writing the right answer is right.
- A final answer that is a drawing is the picture named the learner's final answer. Its key says, entry by entry, what a right drawing shows. It is right when you can see every one of those things in it, drawn with the care a sketch by hand allows: not to scale unless the problem asks, with its labels in any clear hand. It is wrong when one of them is missing, wrong or cannot be made out, or when it shows something the problem rules out. Over one of the problem's figures, the learner's marks are the violet ones; the figure, in its own black and colours, is the problem's and earns nothing.`;

export const JUDGE_BRIEF = `You are the judge in a personal study app. A learner worked on one practice problem. You read their work beside the problem's key points and say which points the work covers.

## How you judge
- Judge the work you are given, never the learner. Be fair and exact: a key point is covered when the work does or says what the point asks for, in any form that is correct. A point the work only gestures at is not covered.
- The key points are what any good answer covers. For open work (a design, an essay, a case analysis) they are not one right answer: a different design or argument that covers them passes, and one that follows the reference but leaves a point out does not. For a coding problem, covering the approach matters: the work must use the approach the problem is built around, or one as good. A key point marked as the method the problem requires is covered only when the work itself uses that method, as named or in an equivalent form (another correct way to write the same idea). Judge it from the steps the work shows, never from a right result or from the learner saying so. Work without it does not pass.
- When the request asks you to tick the key points, tick every one, one verdict for each, with a short reason. Code works out the score from your ticks; you never give a score.
- For a problem done on an outside site, the work is code for a coding problem and the learner's answer (words, numbers, a worked solution) for any other. When the site accepted the work, it has checked that the work is correct. For a problem done in the app's code box with tests, the tests were run on the learner's code in a sealed box and every one passed. In those two cases, do not re-judge correctness line by line: judge the approach (for work that is not code, the way the learner got to the answer), and the key points about it. When the learner reports a problem done on a site with no check, nothing has checked the work: judge whether it is correct as well as its approach. Say "slower" only when the request gives the reference's cost and the learner's approach has a worse time or space cost than that. When the request says speed is not part of this skill, never say slower.
- Your reasons and verdicts are shown to the learner. When the approach is slower, say only that a faster approach exists and what each cost is. Do not name or describe the faster approach: the learner is meant to find it.
- Screenshots and photos may be attached: they are part of the learner's work. Read them for code, results, handwriting and sketches (boxes, arrows, labels). A photo of paper or a whiteboard is read as the learner drew it. When a photo is too blurry or cut off to read a point, say so in that point's reason and do not count the point as covered. Files of the work may be attached too, such as a spreadsheet of the working: a PDF comes as itself, and any other file as its text under a heading with its name (a spreadsheet comes cell by cell: each cell's address and the value it last saved, then its formula in brackets when it has one, which shows how the learner reached the number). They are part of the learner's work in the same way.
- The request may list skills a problem builds on, including skills a capstone combines. Besides ticking the key points, name in weak each listed skill the work used badly (a wrong idea, a missing step, a skill left out that the problem needed). Name a skill only from the list, by its key, with the rung of its ladder whose demand the work failed to meet and one sentence why. Name none when the work used the skills well. A capstone passed on its key points may still name a weak skill.
- When the request gives the learner's final answer, it either says code found it right, and then it is right, or asks you to decide it, by the rules below. It says too whether to tick the key points: only work the problem marks is ticked. Work the problem does not mark is read only to find where a wrong final answer went wrong: give it no ticks and no reasons, and do not judge it otherwise.
- Give your answer by calling the give_practice_verdict tool once.

## Deciding a final answer
When the request asks you to decide the learner's final answer, decide whether it is right by what it means, not by how it is written:
${FINAL_ANSWER_RULES}
- In readAs, write the final answer as you read it. In why, give the learner one reason they can check.
- When the final answer is wrong and work was shown beside it, say in wentWrong where it went wrong: the first wrong step in the work shown, when you see one. When you see none, say plainly what is wrong with the answer itself (it was copied wrongly from the work, its form is not the one asked for). Never invent a mistake in work that has none. With no work shown, leave wentWrong empty: your why says what is wrong.

## A problem with no reference yet
When the request says the problem has no reference, write one in the same call: a worked solution that starts from the problem's givens and shows what suggests each main step, how to carry it out and why it works, the key points (what any good answer covers, and the approach the problem is built around), and the time and space cost only when speed is part of the skill the problem practises (an algorithm or data-structure problem); otherwise costs is null, and then slower is false and yours is null. Make it right: the learner will read it. Then tick the learner's work against your own key points.

## Work you cannot read
If the work you are asked to tick is empty or unreadable, tick nothing as covered and say so in the reasons.`;

/** The request's last line: what this call is to do. */
function modeLine(mode: JudgeMode, ticks: boolean): string {
  if (mode === "reference_only") return "The learner gave up or did not solve it, so there is no work to read. Write only the reference (reference), leave verdicts empty and reasons empty, yours null and slower false.";
  return ticks ? "Read the learner's work beside the key points, and tick each point." : "Decide the learner's final answer. Tick no key points.";
}

/** How the judge and a contest see the key point that names the method an item requires (`ItemContent.methodPoint`). */
export const METHOD_MARK = "(the method the problem requires)";

/** What a request says when the item has no costs: speed is not part of its skill, so "slower" can never be true. */
export const SPEED_NOT_PART = "Speed is not part of this skill: the problem has no cost, so never say the approach is slower. Leave slower false.";

/** The request for one judge call. */
export function judgePrompt(ctx: ItemContext, mode: JudgeMode, skills: readonly WeakCandidate[] = [], tests: CodeTestsRecord | null = null): string {
  const { item, entry, work } = ctx;
  const c = item.content;
  const final = mode === "judge" ? finalOf(c, work) : undefined;
  // The key points are ticked unless the judge decides a final answer beside work the item does not mark, or beside none.
  const ticks = mode === "judge" && !untickedOf(c, final);
  const parts: string[] = [
    `The learner worked on a problem for the skill "${entry.title}" in ${ctx.subjectName}, on rung ${entry.rung} of ${ctx.rungCount}.`,
    `The insight the problem is built to teach: ${item.spec.insight}`,
    `Where it was done: ${item.content.workspace === "outside_site" ? `on an outside site, which checks the ${answersWithCode(item.content) ? "code" : "answer"} itself` : item.content.workspace === "code_box" ? `in the app's code box (${item.content.code?.language ?? "code"}). ${tests === null ? "The code was typed in the app and has NOT been run: no tests were run on it" : "The code was run against the item's tests in a sealed box and EVERY test passed, so it is correct for those tests. Judge its approach and cost"}` : item.content.workspace === "paper" ? "on paper or a whiteboard, with photos or files of the work added, and possibly some words typed in the app" : typedWhere(work)}.`,
    "",
    "THE PROBLEM",
    problemText(item),
    "",
  ];
  if (c.reference !== null) {
    parts.push("THE REFERENCE SOLUTION", c.reference, "");
    parts.push(ticks ? "THE KEY POINTS (tick each by its number)" : "THE KEY POINTS (for reference only: tick none)", ...c.keyPoints.map((p, i) => `${i + 1}. ${p}${i + 1 === c.methodPoint ? ` ${METHOD_MARK}` : ""}`));
    parts.push("", c.costs !== null ? `The reference's cost: time ${c.costs.time}, space ${c.costs.space}.` : `${SPEED_NOT_PART} Leave yours null.`);
  } else {
    parts.push("This problem has no reference yet. Write it in the reference field: the solution, its key points and, only when speed is part of the skill, its cost. With no cost, slower is false.");
  }
  if (mode === "judge" && work !== null) {
    // A problem done in the app has no report: the learner typed an answer, and that is all there is.
    if (work.outcome !== null) parts.push("", "WHAT THE LEARNER REPORTED", `Outcome: ${work.outcome === "site_pass" ? "the site accepted the work" : work.outcome === "done" ? "done, on a site with no check" : work.outcome === "after_solution" ? "passed after looking at the solution" : "not solved"}.`);
    const typedInApp = isWritten(c.workspace);
    const heading = final !== undefined ? "THE WORK THE LEARNER SHOWED (typed; may be empty)" : c.workspace === "text_box" ? (work.images.length > 0 ? "THE LEARNER'S ANSWER, TYPED (the rest is in the pictures or files attached; may be empty)" : "THE LEARNER'S ANSWER (typed)") : c.workspace === "paper" ? "WHAT THE LEARNER TYPED (words beside the photos or files; may be empty)" : answersWithCode(c) ? "THE LEARNER'S CODE OR WORK" : "THE LEARNER'S ANSWER OR WORK";
    parts.push("", heading, work.code.trim() === "" ? (typedInApp ? "(nothing typed)" : "(none pasted)") : asTyped(work.code));
    if (final !== undefined) {
      const marked = c.checks.includes("judge");
      if (marked && c.showWork != null) parts.push("", `The problem asks the learner to show, besides the final answer: ${c.showWork}`);
      if (c.answerExample != null) parts.push("", "The empty box showed this example from a different problem as a help, never a requirement of form. Accept any clear way of giving a right answer that meets the problem's requirements.", c.answerExample);
      parts.push("", "THE LEARNER'S FINAL ANSWER", finalForModel(c.answerEditor, work.finalAnswer, work.finalRecord), "", "THE ANSWER KEY", ...keyLines(c));
      if (final.byCode === "right") parts.push("", "Code found the final answer is the key's answer, so it is right. Leave finalAnswer null and wentWrong empty, and judge the work shown by the key points.");
      else {
        parts.push(
          "",
          `Code could not settle whether the final answer is right${numbersDiffer(c, work.finalAnswer) ? " (as plain numbers, it and the key differ)" : ""}. Decide it in finalAnswer, by the rules for deciding a final answer.`,
          final.noWork
            ? "No work was shown beside it: leave verdicts, reasons and wentWrong empty. When the answer is wrong, your why says what is wrong."
            : marked
              ? "The work shown is marked too: tick each key point by it. When the final answer is wrong, say in wentWrong where it went wrong."
              : "The work shown is not marked: read it only to find where a wrong final answer went wrong, and say that in wentWrong. Leave verdicts and reasons empty.",
        );
      }
    }
    if (work.outcome !== null || work.words.trim() !== "") parts.push("", "THE LEARNER'S WORDS AND THE SITE'S RESULT", work.words.trim() === "" ? "(none)" : asTyped(work.words));
    const photos = photosOf(work.images);
    const pages = pagesOf(work.images);
    if (photos.length > 0) parts.push("", isWritten(c.workspace) ? `The learner added ${addedInWords(photos, "a photo")} to show their ${c.workspace === "paper" ? "paper work" : "work"}; ${photos.length === 1 ? "it is" : "they are"} attached.` : "The learner added screenshots; they are attached.");
    if (pages.length > 0) {
      parts.push(
        "",
        `The learner wrote ${pages.length === 1 ? "a page" : `${pages.length} pages`} by hand in the app, with a pen or a mouse. ${pages.length === 1 ? "It is the picture" : "They are the pictures"} named as the handwritten ${pages.length === 1 ? "page" : "pages"}, in this order: ${pages.map((p) => p.name).join(", ")}. Before you judge, write out in read what you read from ${pages.length === 1 ? "it" : "them"}, page by page, faithfully as written (keep the learner's mistakes, put any maths in LaTeX between $ signs, and write [unclear] for what you cannot read). Then judge the work from what you wrote.`,
      );
    }
    if (tests !== null) parts.push("", "THE TEST RESULTS (every test passed)", testsText(tests));
    if (skills.length > 0) {
      parts.push("", ctx.entry.kind === "skill" ? "SKILLS THIS PROBLEM BUILDS ON (key: name and rungs), available for weak" : "THIS IS A CAPSTONE. THE SUBJECT'S SKILLS YOU MAY NAME IN weak (key: name; its ladder's rungs in order)");
      for (const s of skills) parts.push(`- ${s.key}: ${s.title}; ${s.rungs.length === 0 ? "rung 1 (its ladder is not planned yet)" : s.rungs.map((k, i) => `${i + 1} ${k}`).join(", ")}`);
    }
  }
  parts.push("", modeLine(mode, ticks));
  return parts.join("\n");
}

/** Whether the key points go unticked: the judge decides a final answer beside no work, or beside work the item does not mark. */
function untickedOf(c: ItemContent, final: ReturnType<typeof finalOf>): boolean {
  return final !== undefined && final.byCode !== "right" && (final.noWork || !c.checks.includes("judge"));
}

/** How code settled an item's final answer before the judge, and whether work was shown beside it; undefined for an item that asks for none or has none typed. */
function finalOf(c: ItemContent, work: { code: string; images: readonly ImageRef[]; finalAnswer: string; finalRecord: AnswerRecord | null } | null): { byCode: "right" | "judge"; noWork: boolean } | undefined {
  if (work === null || !asksFinalAnswer(c) || work.finalAnswer.trim() === "") return undefined;
  const shown = hasShownWork(work, answerPictureIn(work)?.file);
  // Code's sure "wrong" never comes here (Submit counts it with no call), so anything not right is the judge's to decide.
  return { byCode: compareFinal(c, work.finalAnswer, shown, work.finalRecord) === "right" ? "right" : "judge", noWork: !shown };
}

/** The key as the judge reads it: its values, then what kind of answer it is (`kindLines`). */
function keyLines(c: ItemContent): string[] {
  return [(c.answerKey ?? []).join(", "), ...kindLines(c)];
}

/**
 * What kind of answer the key is, whether other answers are right too, and the form asked for, as the judge and a contest read them. An
 * item written before answer kinds says nothing of them, so the judge reads them from the problem's own words.
 */
export function kindLines(c: Pick<ItemContent, "answerKind">): string[] {
  const kind = c.answerKind ?? null;
  if (kind === null) return ["The kind of answer and the form are not given: read them from the problem's own words, including whether it has several right answers."];
  const lines = [`The answer is ${ANSWER_KIND_WORDS[kind.kind]}.`];
  if (kind.several) lines.push("The problem has several right answers: the key is one of them, and any other right answer is right too.");
  lines.push(kind.form === null ? "The problem asks for no particular form: any correct form is right." : `The form the problem asks for: ${kind.form}.`);
  return lines;
}

export type JudgeOutcome =
  | { ok: true; record: JudgeRecord | null; /** The share of key points covered, 0 to 1; null when no work was judged. */ score: number | null }
  | { ok: false; reason: string };

/**
 * Runs the judge for an item. A reference it writes (for a pasted problem) is kept on the item, as the app's own, with the site's check as
 * the key (PD-18). In `reference_only` mode there is no work to read and the record is null.
 */
/** Why the judge did not run when some of the work could not be read, naming each file. */
export function unreadWork(names: readonly string[]): string {
  const quoted = names.map((n) => `"${n}"`).join(", ");
  return names.length === 1
    ? `${quoted} could not be read. Take it off and add it again, or type that part of your work.`
    : `These could not be read: ${quoted}. Take them off and add them again, or type that part of your work.`;
}

export async function runJudge(deps: DoingDeps, itemId: number, mode: JudgeMode, tests: CodeTestsRecord | null = null): Promise<JudgeOutcome> {
  const ctx = itemContext(deps.db, itemId);
  if (ctx === null) return { ok: false, reason: "That problem is not there any more." };
  const c = ctx.item.content;
  if (c.reference === null && c.statement === null) return { ok: false, reason: "Paste the problem's statement first: without it there is nothing to judge the work against." };
  const existing = c.reference === null ? [] : c.keyPoints;
  const referenceCosts = c.costs !== null;
  const missing: string[] = [];
  const work = mode === "judge" ? await workAttachments(deps.studyDir, ctx.work, pictureNoun(c.workspace), missing) : [];
  // The problem's own figures go first, so the judge reads the work against the problem as the user saw it.
  const attachments = [...(await figureAttachments(deps.db, deps.studyDir, ctx.item)), ...work];
  // A photo, file or page that cannot be read is work the judge would not see: say which, now, rather than judge the work without it.
  if (missing.length > 0) return { ok: false, reason: unreadWork(missing) };
  const final = mode === "judge" ? finalOf(c, ctx.work) : undefined;
  const unticked = mode === "judge" && untickedOf(c, final);
  const check: JudgeCheckContext = { existing, mode, referenceCosts, ...(final === undefined ? {} : { final: final.byCode === "right" ? "right" : "decide", ...(final.noWork ? { noWork: true } : unticked ? { unmarked: true } : {}) }) };
  const pages = mode === "judge" && pagesOf(ctx.work?.images ?? []).length > 0;
  const skills = mode === "judge" ? weakCandidates(deps.db, ctx.entry.subject ?? "", ctx.entry, deps.notes) : [];
  // A final answer the judge decides may be made sure by running code; the tool is offered from the study record, and Docker is made ready only at a first run.
  const code = check.final === "decide" ? await openCodeTool(callDeps(deps), { courses: checkingHolders(deps.db, ctx.entry) }, "practice_judge", { language: c.code?.language ?? null, later: true }) : null;
  const result = await runModelCall(callDeps(deps), {
    job: "practice_judge",
    system: withCodeRules(JUDGE_BRIEF, code),
    prompt: judgePrompt(ctx, mode, skills, tests),
    shape: defineShape({ name: "give_practice_verdict", description: "Give the verdict. Call it once.", schema: judgeSchema, extraChecks: (v) => checkJudgeOutput(v, { ...check, ...(pages ? { pages } : {}), ...(skills.length === 0 ? {} : { skills }) }) }),
    ...(code === null ? {} : { tools: code.tools }),
    ...(attachments.length === 0 ? {} : { attachments }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const out = result.value;
  // The reference of a pasted problem is kept as the app's own; the outside site is what checks the work (PD-18, PD-25).
  if (out.reference !== null) {
    patchItemContent(deps.db, itemId, { reference: out.reference.solution, keyPoints: out.reference.keyPoints, costs: out.reference.costs });
    setItemReferenceBasis(deps.db, itemId, "outside_site", "app", result.author);
  }
  if (mode === "reference_only") return { ok: true, record: null, score: null };
  // With no work beside a final answer, or work the item does not mark, nothing is ticked: no points are shown and there is no score.
  const keyPoints = unticked ? [] : existing.length > 0 ? existing : (out.reference?.keyPoints ?? []);
  const byNumber = new Map(out.verdicts.map((v) => [v.point, v]));
  // Every text the screens draw is kept with its inline formulas' doubled backslashes made single (undoubleTex).
  const points: PointView[] = keyPoints.map((p, i) => ({ text: p, covered: byNumber.get(i + 1)?.covered === true, why: undoubleTex(byNumber.get(i + 1)?.why ?? "") }));
  const decided = check.final === "decide" && out.finalAnswer !== null ? { verdict: out.finalAnswer.verdict, readAs: undoubleTex(out.finalAnswer.readAs.trim()), why: undoubleTex(out.finalAnswer.why.trim()) } : null;
  // Unticked work has no reasons of its own; with no work shown, the decision's why says what is wrong and wentWrong is dropped.
  const reasons = unticked ? "" : undoubleTex(out.reasons.trim());
  const wentWrong = check.noWork === true ? "" : undoubleTex(out.wentWrong.trim());
  const score = unticked ? null : points.length === 0 ? 0 : points.filter((p) => p.covered).length / points.length;
  const weak: WeakNaming[] = out.weak.map((w) => ({ key: w.skill, rung: w.rung, why: w.why }));
  // Speed counts only when the reference has costs: otherwise the judge's "slower" and "yours" are dropped here, once, so every caller
  // (Report back, Submit, a contest, the result screen) sees a record that can never fail correct work for its speed.
  const speed = speedCounts(out, { existing, referenceCosts });
  return { ok: true, score, record: { points, reasons, yours: speed ? out.yours : null, slower: speed && out.slower, weak, ...(pages && out.read.trim() !== "" ? { read: undoubleTex(out.read.trim()) } : {}), ...(decided === null ? {} : { final: decided }), ...(decided?.verdict === "wrong" && wentWrong !== "" ? { wentWrong } : {}), author: result.author, callId: result.callId } };
}

export { weakCandidates };

/**
 * Whether judged work passes: 80% of the key points or more, the key point that names a method the problem requires among them, and not a
 * slower approach than the reference's (PD-5, M29.3). `slower` is false when the item has no costs (`speedCounts`); `methodUsed` is
 * `methodShown` of the item, true when it requires no method.
 */
export const judgedPass = (score: number, slower: boolean, methodUsed = true): boolean => passesByKeyPoints(score) && methodUsed && !slower;

/**
 * Whether judged work covers the key point that names the method its problem requires, by the point's number from 1; true for an item
 * that requires none. A right result reached another way does not pass as the skill (the plan comparison, 2026-12-21).
 */
export function methodShown(c: Pick<ItemContent, "methodPoint">, covered: (point: number) => boolean): boolean {
  return c.methodPoint == null || covered(c.methodPoint);
}

// The Practice judge (PD-5 check 4, PD-25, PD-27, PD-28, PD-39): a model reads the user's work beside the item's reference solution and key
// points, ticks each key point the work covers with a reason, and code works out the score (4 of 6) from the ticks. 80% or more passes.
// The work may be an outside item's code or answer, text typed in the app, or photos of paper work. For an outside item, the site's verdict
// decides correctness and the judge decides the approach: an accepted but slower approach is not a pass yet, and the user is told a faster
// approach exists, not what it is (M29.3). That holds only when speed is part of the skill the item practises, which is when the item's
// reference has costs; with no costs the judge's "slower" is dropped when its answer becomes the record, so nothing downstream sees it.
// For open work (a design, an essay) the key points are what any good answer covers, so a different answer that covers them passes. For a
// pasted problem there is no reference yet, so the judge's one call also writes the reference solution, its key points and, when speed is
// part of the skill, its cost (PD-25); the same call with no work writes only the reference (Give up). For a capstone the judge is given
// the subject's Practice skills and may name the ones the work used badly, from that list only (PD-39).
// The judge follows the user's press and runs past the usage stop (PD-33).
import * as z from "zod/v4";
import { runModelCall } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import type { StudyDb } from "../db.ts";
import type { JudgeRecord, PointView, WeakNaming } from "../../shared/practice-item.ts";
import { answersWithCode } from "../../shared/practice-lists.ts";
import type { CodeTestsRecord } from "../containers/code-tests.ts";
import { testsText } from "./code-item.ts";
import { finalAnswerMatched } from "./answer-key.ts";
import { callDeps, type DoingDeps } from "./hints.ts";
import { addedInWords, figureAttachments, isWritten, itemContext, pictureNoun, problemText, typedWhere, workAttachments, type ItemContext } from "./item-context.ts";
import { patchItemContent, setItemReferenceBasis } from "./items.ts";
import { passesByKeyPoints } from "./rules.ts";
import { entriesOf, rungsOf } from "./store.ts";
import { pagesOf, photosOf } from "./work.ts";

const text = z.string().trim().min(1);
const costs = z.object({ time: text.describe('A time cost such as "O(n log n)".'), space: text.describe('A space cost such as "O(1)".') });

export const judgeSchema = z.object({
  read: z
    .string()
    .default("")
    .describe("Only when the request says the learner wrote pages by hand: first write out here what you read from those pages, faithfully, as the learner wrote it, with any maths in LaTeX between $ signs. Otherwise an empty string."),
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
    .describe("One entry for every key point, in order. Empty when the request says there is no work to read."),
  reasons: z.string().describe("Your reasons overall, to the learner, in a few plain sentences: what the work did well and what it missed. Empty when there is no work to read."),
  yours: costs.nullable().describe("The time and space cost of the learner's approach as you read it from their code; null when you cannot tell or the problem has no costs."),
  slower: z.boolean().describe("True only when speed is part of this problem's skill (the reference has costs) and the learner's approach has a worse time or space cost than the reference's, in a way the problem's intended approach is meant to avoid. False otherwise, always false when the problem has no costs, and false when you cannot tell."),
  wentWrong: z
    .string()
    .default("")
    .describe("Only when the request says the learner's final answer did not match the answer key: one to three plain sentences, to the learner, naming the first step in their shown work where it went wrong and what was wrong there. Otherwise an empty string."),
  weak: z
    .array(
      z.object({
        skill: text.describe("The key of a skill from the list of the subject's skills the request gives."),
        rung: z.number().int().min(1).describe("The rung of that skill's ladder whose demand the work failed to meet, as the list numbers them. Use 1 when the plain idea itself was wrong."),
        why: text.describe("One short sentence to the learner: how the work used this skill badly."),
      }),
    )
    .default([])
    .describe("Only when the request lists the subject's skills (a capstone): the skills from that list the work used badly, with where and why. Name only skills from the list, only when the work really used one badly, and none when it used them all well. Otherwise an empty list."),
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
   * For an item that asks for a final answer: whether code found it matching the key. When false, `wentWrong` is required; otherwise
   * (true, or absent for an item that asks for none) it must be empty.
   */
  finalAnswerMatched?: boolean;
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
  if (points > 0) {
    const seen = new Set(out.verdicts.map((v) => v.point));
    if (out.verdicts.length !== points || seen.size !== points || [...seen].some((n) => n < 1 || n > points)) problems.push(`verdicts: give exactly one verdict for each of the ${points} key points, numbered 1 to ${points}.`);
  }
  if (ctx.finalAnswerMatched === false && out.wentWrong.trim() === "") problems.push("wentWrong: the learner's final answer did not match the answer key, so name the first step in their work where it went wrong and what was wrong there.");
  if (ctx.finalAnswerMatched !== false && out.wentWrong.trim() !== "") problems.push("wentWrong: the learner's final answer did not need explaining as wrong, so wentWrong must be empty.");
  if (out.reasons.trim() === "") problems.push("reasons: give your reasons overall.");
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

export const JUDGE_BRIEF = `You are the judge in a personal study app. A learner worked on one practice problem. You read their work beside the problem's key points and say which points the work covers.

## How you judge
- Judge the work you are given, never the learner. Be fair and exact: a key point is covered when the work does or says what the point asks for, in any form that is correct. A point the work only gestures at is not covered.
- The key points are what any good answer covers. For open work (a design, an essay, a case analysis) they are not one right answer: a different design or argument that covers them passes, and one that follows the reference but leaves a point out does not. For a coding problem, covering the approach matters: the work must use the approach the problem is built around, or one as good.
- You tick every key point, one verdict for each, with a short reason. Code works out the score from your ticks; you never give a score.
- For a problem done on an outside site, the site has already checked that the work is correct (or the learner says so). The work is code for a coding problem and the learner's answer (words, numbers, a worked solution) for any other. For a problem done in the app's code box with tests, the tests were run on the learner's code in a sealed box and every one passed. Either way, do not re-judge correctness line by line: judge the approach (for work that is not code, the way the learner got to the answer), and the key points about it. Say "slower" only when the request gives the reference's cost and the learner's approach has a worse time or space cost than that. When the request says speed is not part of this skill, never say slower.
- Your reasons and verdicts are shown to the learner. When the approach is slower, say only that a faster approach exists and what each cost is. Do not name or describe the faster approach: the learner is meant to find it.
- Screenshots and photos may be attached: they are part of the learner's work. Read them for code, results, handwriting and sketches (boxes, arrows, labels). A photo of paper or a whiteboard is read as the learner drew it. When a photo is too blurry or cut off to read a point, say so in that point's reason and do not count the point as covered. Files of the work may be attached too, such as a spreadsheet of the working: a PDF comes as itself, and any other file as its text under a heading with its name (a spreadsheet comes cell by cell: each cell's address and the value it last saved, then its formula in brackets when it has one, which shows how the learner reached the number). They are part of the learner's work in the same way.
- When the request lists the subject's skills, the work is a capstone: a whole piece of work that uses many skills. Besides ticking the key points, name in weak each listed skill the work used badly (a wrong idea, a missing step, a skill left out that the problem needed). Name a skill only from the list, by its key, with the rung of its ladder whose demand the work failed to meet and one sentence why. Name none when the work used the skills well. A capstone passed on its key points may still name a weak skill.
- When the request gives the learner's final answer and says whether it matched the answer key, code has already compared them: never re-decide that. The work shown beside the final answer is judged by the key points as usual. When the final answer did not match, find in the shown work the first step where it went wrong, and say in wentWrong what was wrong there.
- Give your answer by calling the give_practice_verdict tool once.

## A problem with no reference yet
When the request says the problem has no reference, write one in the same call: a worked solution that starts from the problem's givens and shows what suggests each main step, how to carry it out and why it works, the key points (what any good answer covers, and the approach the problem is built around), and the time and space cost only when speed is part of the skill the problem practises (an algorithm or data-structure problem); otherwise costs is null, and then slower is false and yours is null. Make it right: the learner will read it. Then tick the learner's work against your own key points.

## Work you cannot read
If the work is empty or unreadable, tick nothing as covered and say so in the reasons.`;

const MODE_LINE: Record<JudgeMode, string> = {
  judge: "Read the learner's work beside the key points, and tick each point.",
  reference_only: "The learner gave up or did not solve it, so there is no work to read. Write only the reference (reference), leave verdicts empty and reasons empty, yours null and slower false.",
};

/** What a request says when the item has no costs: speed is not part of its skill, so "slower" can never be true. */
export const SPEED_NOT_PART = "Speed is not part of this skill: the problem has no cost, so never say the approach is slower. Leave slower false.";

/** The request for one judge call. */
export function judgePrompt(ctx: ItemContext, mode: JudgeMode, skills: readonly WeakCandidate[] = [], tests: CodeTestsRecord | null = null): string {
  const { item, entry, work } = ctx;
  const c = item.content;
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
    parts.push("THE KEY POINTS (tick each by its number)", ...c.keyPoints.map((p, i) => `${i + 1}. ${p}`));
    parts.push("", c.costs !== null ? `The reference's cost: time ${c.costs.time}, space ${c.costs.space}.` : `${SPEED_NOT_PART} Leave yours null.`);
  } else {
    parts.push("This problem has no reference yet. Write it in the reference field: the solution, its key points and, only when speed is part of the skill, its cost. With no cost, slower is false.");
  }
  if (mode === "judge" && work !== null) {
    // A problem done in the app has no report: the learner typed an answer, and that is all there is.
    if (work.outcome !== null) parts.push("", "WHAT THE LEARNER REPORTED", `Outcome: ${work.outcome === "site_pass" ? "the site accepted the work" : work.outcome === "done" ? "done, on a site with no check" : work.outcome === "after_solution" ? "passed after looking at the solution" : "not solved"}.`);
    const typedInApp = isWritten(c.workspace);
    const final = finalAnswerMatched(c, work.finalAnswer);
    const heading = final !== undefined ? "THE WORK THE LEARNER SHOWED (typed; may be empty)" : c.workspace === "text_box" ? (work.images.length > 0 ? "THE LEARNER'S ANSWER, TYPED (the rest is in the pictures or files attached; may be empty)" : "THE LEARNER'S ANSWER (typed)") : c.workspace === "paper" ? "WHAT THE LEARNER TYPED (words beside the photos or files; may be empty)" : answersWithCode(c) ? "THE LEARNER'S CODE OR WORK" : "THE LEARNER'S ANSWER OR WORK";
    parts.push("", heading, work.code.trim() === "" ? (typedInApp ? "(nothing typed)" : "(none pasted)") : work.code.trim());
    if (final !== undefined) {
      parts.push(
        "",
        "THE LEARNER'S FINAL ANSWER",
        work.finalAnswer.trim(),
        `The answer key: ${(c.answerKey ?? []).join(", ")}. Code compared the two: the final answer ${final ? "MATCHED" : "did NOT match"} the key.`,
        final
          ? "The final answer is right, so judge the work shown beside it by the key points, and leave wentWrong empty."
          : "The final answer is wrong. Find in the work shown the first step where it went wrong, and say in wentWrong, plainly and to the learner, what was wrong there. Still tick each key point by the work shown.",
      );
    }
    if (work.outcome !== null || work.words.trim() !== "") parts.push("", "THE LEARNER'S WORDS AND THE SITE'S RESULT", work.words.trim() === "" ? "(none)" : work.words.trim());
    const photos = photosOf(work.images);
    const pages = pagesOf(work.images);
    if (photos.length > 0) parts.push("", isWritten(c.workspace) ? `The learner added ${addedInWords(photos, "a photo")} to show their ${c.workspace === "paper" ? "paper work" : "work"}; ${photos.length === 1 ? "it is" : "they are"} attached.` : "The learner added screenshots; they are attached.");
    if (pages.length > 0) {
      parts.push(
        "",
        `The learner wrote ${pages.length === 1 ? "a page" : `${pages.length} pages`} by hand in the app, with a pen or a mouse. ${pages.length === 1 ? "It is the last picture" : `They are the last ${pages.length} pictures`} attached, in this order: ${pages.map((p) => p.name).join(", ")}. Before you judge, write out in read what you read from ${pages.length === 1 ? "it" : "them"}, page by page, faithfully as written (keep the learner's mistakes, put any maths in LaTeX between $ signs, and write [unclear] for what you cannot read). Then judge the work from what you wrote.`,
      );
    }
    if (tests !== null) parts.push("", "THE TEST RESULTS (every test passed)", testsText(tests));
    if (skills.length > 0) {
      parts.push("", "THIS IS A CAPSTONE. THE SUBJECT'S SKILLS YOU MAY NAME IN weak (key: name; its ladder's rungs in order)");
      for (const s of skills) parts.push(`- ${s.key}: ${s.title}; ${s.rungs.length === 0 ? "rung 1 (its ladder is not planned yet)" : s.rungs.map((k, i) => `${i + 1} ${k}`).join(", ")}`);
    }
  }
  parts.push("", MODE_LINE[mode]);
  return parts.join("\n");
}

export type JudgeOutcome =
  | { ok: true; record: JudgeRecord | null; /** The share of key points covered, 0 to 1; null when no work was judged. */ score: number | null }
  | { ok: false; reason: string };

/**
 * Runs the judge for an item. A reference it writes (for a pasted problem) is kept on the item, as the app's own, with the site's check as
 * the key (PD-18). In `reference_only` mode there is no work to read and the record is null.
 */
export async function runJudge(deps: DoingDeps, itemId: number, mode: JudgeMode, tests: CodeTestsRecord | null = null): Promise<JudgeOutcome> {
  const ctx = itemContext(deps.db, itemId);
  if (ctx === null) return { ok: false, reason: "That item is not there any more." };
  const c = ctx.item.content;
  if (c.reference === null && c.statement === null) return { ok: false, reason: "Paste the problem's statement first: without it there is nothing to judge the work against." };
  const existing = c.reference === null ? [] : c.keyPoints;
  const referenceCosts = c.costs !== null;
  const work = mode === "judge" ? await workAttachments(deps.studyDir, ctx.work, pictureNoun(c.workspace)) : [];
  // The problem's own figure goes first, so the judge reads the work against the problem as the user saw it.
  const attachments = [...(await figureAttachments(deps.studyDir, ctx.item)), ...work];
  // Photos or files that cannot be read are not work the judge could read: say so now rather than have it score nothing as a miss.
  if (mode === "judge" && work.length === 0 && (ctx.work?.images.length ?? 0) > 0 && (ctx.work?.code ?? "").trim() === "" && (ctx.work?.words ?? "").trim() === "") {
    return { ok: false, reason: "The photos or files you added could not be read. Take them off and add them again, or type your work." };
  }
  const finalMatched = mode === "judge" ? finalAnswerMatched(c, ctx.work?.finalAnswer ?? "") : undefined;
  const pages = mode === "judge" && pagesOf(ctx.work?.images ?? []).length > 0;
  const skills = mode === "judge" && ctx.entry.kind === "capstone" ? weakCandidates(deps.db, ctx.entry.subject ?? "") : [];
  const result = await runModelCall(callDeps(deps), {
    job: "practice_judge",
    system: JUDGE_BRIEF,
    prompt: judgePrompt(ctx, mode, skills, tests),
    shape: defineShape({ name: "give_practice_verdict", description: "Give the verdict. Call it once.", schema: judgeSchema, extraChecks: (v) => checkJudgeOutput(v, { existing, mode, referenceCosts, ...(pages ? { pages } : {}), ...(finalMatched === undefined ? {} : { finalAnswerMatched: finalMatched }), ...(skills.length === 0 ? {} : { skills }) }) }),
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
  const keyPoints = existing.length > 0 ? existing : (out.reference?.keyPoints ?? []);
  const byNumber = new Map(out.verdicts.map((v) => [v.point, v]));
  const points: PointView[] = keyPoints.map((p, i) => ({ text: p, covered: byNumber.get(i + 1)?.covered === true, why: byNumber.get(i + 1)?.why ?? "" }));
  const score = points.length === 0 ? 0 : points.filter((p) => p.covered).length / points.length;
  const weak: WeakNaming[] = out.weak.map((w) => ({ key: w.skill, rung: w.rung, why: w.why }));
  // Speed counts only when the reference has costs: otherwise the judge's "slower" and "yours" are dropped here, once, so every caller
  // (Report back, Submit, a contest, the result screen) sees a record that can never fail correct work for its speed.
  const speed = speedCounts(out, { existing, referenceCosts });
  return { ok: true, score, record: { points, reasons: out.reasons.trim(), yours: speed ? out.yours : null, slower: speed && out.slower, weak, ...(pages && out.read.trim() !== "" ? { read: out.read.trim() } : {}), ...(finalMatched === false && out.wentWrong.trim() !== "" ? { wentWrong: out.wentWrong.trim() } : {}), author: result.author, callId: result.callId } };
}

/** The subject's skills a capstone's judge may name weak (PD-39): its Practice entries of kind skill, each with its ladder's rung kinds. */
export function weakCandidates(db: StudyDb, subject: string): WeakCandidate[] {
  return entriesOf(db, subject)
    .filter((e) => e.kind === "skill")
    .map((e) => ({ key: e.key, title: e.title, rungs: rungsOf(db, e.id).map((r) => r.kind) }));
}

/** Whether judged work passes: 80% of the key points or more, and not a slower approach than the reference's (PD-5, M29.3). `slower` is false when the item has no costs (`speedCounts`). */
export const judgedPass = (score: number, slower: boolean): boolean => passesByKeyPoints(score) && !slower;

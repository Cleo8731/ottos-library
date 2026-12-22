// Contests (PD-28): on a "not yet" from the judge, a test or the answer key, the user may argue with the verdict. One live call reads their argument and
// the item and either keeps the verdict, with its reason, or changes it. A changed verdict is recorded beside the original as a regrade (the
// attempt is never edited, regrades.ts), and the entry's rung, and for a mastered entry its FSRS state, are worked out again from its attempts
// with the regrade in (replay.ts), as Review's corrected answers are (RD-36). A variant written for a miss that became a pass is withdrawn if it was
// not started, and the next item is written again. A declined contest may be contested again, with the earlier one shown (M24.6). Each message
// is one live call and follows the user's press, so it runs past the usage stop (PD-33). The call is the judge's own job (PD-32).
import * as z from "zod/v4";
import { runModelCall } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { systemClock } from "../clock.ts";
import { logEvent } from "../events.ts";
import { finalForModel, type AnswerRecord } from "../../shared/answer-record.ts";
import type { JudgeRecord, PointView } from "../../shared/practice-item.ts";
import { answersWithCode } from "../../shared/practice-lists.ts";
import type { ContestResult } from "../../shared/practice-conversation.ts";
import { callDeps, type DoingDeps } from "./hints.ts";
import { asksFinalAnswer } from "./answer-key.ts";
import { isTestsRecord, testsText } from "./code-item.ts";
import { asTyped, figureAttachments, pictureNoun, problemText, typedWhere, workAttachments } from "./item-context.ts";
import { resultView } from "./item-screen.ts";
import { attemptById, itemById, withdrawWaiting } from "./items.ts";
import { FINAL_ANSWER_RULES, METHOD_MARK, SPEED_NOT_PART, judgedPass, kindLines, methodShown } from "./judge.ts";
import { insertRegrade, setRegradeAfter, type RegradeRow } from "./regrades.ts";
import { applyReplay } from "./replay.ts";
import { atomically, countOf, syncNew } from "./rules.ts";
import { entryById, markSourceBroken } from "./store.ts";
import { workOf } from "./work.ts";
import type { PracticeWriter } from "./writer-queue.ts";

const text = prose.trim().min(1);

export const contestSchema = z.object({
  decision: z.enum(["keep", "change"]).describe('"keep" when the verdict stands, "change" when the learner is right.'),
  reason: text.describe("Your reasons, to the learner, in a few plain sentences: why the verdict stands (naming what the work lacks), or what the learner was right about."),
  verdicts: z
    .array(z.object({ point: z.number().int().min(1).describe("The key point's number in the list, from 1."), covered: z.boolean().describe("True when the learner's work covers this point."), why: text.describe("One short sentence of reason, to the learner.") }))
    .describe('When you change a verdict that was given by key points: one entry for every key point, in order, as you now read the work. Otherwise an empty list.'),
  passes: z.boolean().nullable().describe("When the request asks whether the learner's answer is right: true when it is right, false when it is not. Otherwise null."),
  slower: z.boolean().describe("True only when the request gives the reference's cost and the learner's approach still has a worse time or space cost than it, in a way the intended approach is meant to avoid. False otherwise, and always false when the request says speed is not part of this skill."),
  faultyProblem: prose
    .nullable()
    .optional()
    .describe("Only when the learner's argument shows that the problem itself is faulty (its statement can be read two ways or leaves out a fact the answer needs, or its test or answer key is wrong): what is wrong, in one or two plain sentences. Otherwise null."),
});

export type ContestOutput = z.infer<typeof contestSchema>;

export interface ContestCheckContext {
  /** How many key points the verdict was given by; 0 when the result was checked by an answer key alone, or the work beside a final answer is not marked. */
  points: number;
  /** The result was a miss because the final answer was counted wrong: a change needs the answer found right, whatever the points (fair judging). */
  final?: boolean;
  failedTest?: boolean;
  /** Speed is part of the item's skill (its reference has costs); when it is not, "slower" is ignored. */
  speed: boolean;
  /** The number of the key point that names the method the problem requires (`ItemContent.methodPoint`); a change needs it covered. */
  methodPoint?: number;
}

/** The problems code finds in a contest answer, one plain sentence each; none when it may be kept. */
export function checkContest(out: ContestOutput, ctx: ContestCheckContext): string[] {
  const answerOnly = ctx.points === 0;
  if (out.decision === "keep") {
    // On an answer the verdict turns on alone, a right answer cannot keep a miss; marked work may still fail beside a right answer.
    if (ctx.final === true && out.passes === null) return ["passes: the request asks whether the learner's final answer is right. Say so in passes."];
    if (answerOnly && out.passes === true) return ["decision: you found the learner's answer right (passes true), and the verdict turns on that answer alone, so change it."];
    return [];
  }
  const problems: string[] = [];
  if (ctx.failedTest && !out.faultyProblem?.trim()) problems.push("faultyProblem: only a fault in the problem or its tests can overturn a failed test. Identify it, or keep the verdict.");
  if (ctx.failedTest && ctx.speed && out.slower) problems.push("decision: a slower approach does not pass. Keep the verdict.");
  if (ctx.final === true && out.passes !== true) problems.push("passes: the learner's final answer was counted wrong. To change the verdict it must be right (passes true), by the rules for deciding a final answer; otherwise keep it.");
  if (ctx.points > 0) {
    const seen = new Set(out.verdicts.map((v) => v.point));
    if (out.verdicts.length !== ctx.points || seen.size !== ctx.points || [...seen].some((n) => n < 1 || n > ctx.points)) problems.push(`verdicts: to change the verdict, give exactly one verdict for each of the ${ctx.points} key points, numbered 1 to ${ctx.points}.`);
    else if (!judgedPass(out.verdicts.filter((v) => v.covered).length / ctx.points, ctx.speed && out.slower, methodShown(ctx, (n) => out.verdicts.some((v) => v.point === n && v.covered)))) {
      problems.push("decision: with the key points you ticked, the work still does not pass (80% of the points, the point marked as the method the problem requires among them, and not a slower approach). Keep the verdict, or tick the points you now find covered.");
    }
  } else if (ctx.final !== true && out.passes !== true) problems.push("passes: this result was checked against an answer key only. To change the verdict the learner's answer must be right (passes true); otherwise keep it.");
  return problems;
}

export const CONTEST_BRIEF = `You are the judge in a personal study app. You gave a verdict on a learner's work, and the learner contests it: they say it was marked "not yet" and should not have been. You read their argument fairly and decide, by calling the give_contest_answer tool once.

## How you decide
- Judge the work, never the learner. Read the problem, the key points, the learner's work as they handed it in (their text or code; photos, screenshots and files are attached to the request) and your earlier verdict with its reasons for each key point. Then read their argument.
- Change the verdict only when the argument shows that the work really does what a key point asks, in any form that is correct, or, when the request asks whether the learner's answer is right, that it is right by the rules for deciding a final answer below. A point the work only gestures at is not covered. Insistence is not an argument, and neither is an explanation of what the learner meant when the work does not show it.
- The rules below take the problem as clear and its key as right. A contest is the one place where that may be shown wrong. When the learner's argument shows that the statement can be read two ways, leaves out a fact the answer needs, or that the answer key is wrong, say what is wrong in faultyProblem, and judge the learner's answer against the problem as it should have been: a right answer then changes the verdict. Do not call a problem faulty only because the learner read it carelessly.
- When the request says the work is not marked, it is evidence only: the verdict turns on the final answer alone, never on the key points.
- When you were wrong, say so plainly and change the verdict. When you were right, keep it and say why, naming what the work lacks, so the learner can see it: a contest that is declined may be made again, and the earlier ones are shown to you.
- To change a verdict given by key points, give a verdict for every key point again, as you now read the work. Code works out the score and whether it passes (80% of the points or more, the point marked as the method the problem requires among them, and not a slower approach when the request gives the reference's cost), and refuses a change that does not pass: keep the verdict then.
- Your reasons are shown to the learner. When the approach is slower, say only that a faster approach exists and what each cost is. Never name or describe the faster approach.
- Give your answer by calling the give_contest_answer tool once.

## Deciding a final answer
When the request asks whether the learner's answer is right, decide it by what it means, not by how it is written:
${FINAL_ANSWER_RULES}`;

/** The request for one contest: the item, the work, the earlier verdict and contests, and the new argument. */
export function contestPrompt(input: {
  title: string;
  subjectName: string;
  problem: string;
  where: string;
  reference: string | null;
  keyPoints: readonly string[];
  /** The number of the key point that names the method the problem requires, when it requires one. */
  methodPoint?: number | null;
  costs: string | null;
  work: { code: string; words: string; photos: number };
  verdict: { line: string | null; points: readonly PointView[]; reasons: string; slower: boolean };
  /**
   * The key and whether the answer matched it; `given` is the final answer the learner typed, for an item that asks for one, and `judged`
   * the decision the judge gave on it when code could not settle it.
   */
  answerKey: { key: readonly string[]; matched: boolean | null; given?: string; judged?: { verdict: "right" | "wrong"; why: string; readAs?: string }; kind?: readonly string[] } | null;
  /** What the judge first wrote out from the learner's handwritten pages, and where it said the work went wrong. */
  firstReading?: { read?: string; wentWrong?: string };
  failedTests?: string;
  /** The result was a miss because the final answer was counted wrong, so the contest says whether it is right. */
  final?: boolean;
  /** Whether the work beside a final answer is marked by its key points; false when it is only read. */
  marked?: boolean;
  earlier: readonly Pick<RegradeRow, "argument" | "outcome" | "reason">[];
  argument: string;
}): string {
  const parts: string[] = [`The learner worked on a problem for the skill "${input.title}" in ${input.subjectName}. ${input.where}`, "", "THE PROBLEM", input.problem, ""];
  if (input.reference !== null) parts.push("THE REFERENCE SOLUTION", input.reference, "");
  if (input.failedTests) parts.push("THE TESTS AND THEIR RESULTS", input.failedTests,
    "Only change the verdict if a test or the problem itself is faulty and the submitted code is right for the intended problem, including its required costs. Identify the fault in faultyProblem. Never reveal hidden inputs, expected values or test code in your reply.", "");
  if (input.keyPoints.length > 0) parts.push(input.final === true && input.marked === false ? "THE KEY POINTS (for reference only: the work is not marked)" : "THE KEY POINTS (numbered)", ...input.keyPoints.map((p, i) => `${i + 1}. ${p}${i + 1 === input.methodPoint ? ` ${METHOD_MARK}` : ""}`), "");
  parts.push(input.costs ?? SPEED_NOT_PART, "");
  parts.push("WHAT THE LEARNER HANDED IN", input.work.code.trim() === "" ? "(no text or code)" : asTyped(input.work.code));
  if (input.work.words.trim() !== "") parts.push("", "THEIR WORDS AND THE SITE'S RESULT", asTyped(input.work.words));
  if (input.work.photos > 0) parts.push("", `${input.work.photos === 1 ? "A photo, screenshot or file" : `${input.work.photos} photos, screenshots or files`} of their work ${input.work.photos === 1 ? "is" : "are"} attached.`);
  parts.push("", "YOUR VERDICT", input.verdict.line ?? "(none recorded)");
  if (input.answerKey?.given !== undefined) parts.push(`The learner's final answer: ${input.answerKey.given.trim() === "" ? "(none)" : input.answerKey.given.trim()}`);
  if (input.answerKey?.judged !== undefined) parts.push(`The answer key: ${input.answerKey.key.join(", ")}. You ${input.answerKey.judged.readAs === undefined ? "" : `read the learner's final answer as ${input.answerKey.judged.readAs} and `}decided it was ${input.answerKey.judged.verdict}: ${input.answerKey.judged.why}`);
  else if (input.answerKey !== null) parts.push(`The answer key: ${input.answerKey.key.join(", ")}. The learner's ${input.answerKey.given === undefined ? "answer" : "final answer"} ${input.answerKey.matched === null ? "was not compared" : input.answerKey.matched ? "matched it" : "did not match it (compared by code)"}.`);
  if (input.answerKey?.kind !== undefined) parts.push(...input.answerKey.kind);
  if (input.firstReading?.read !== undefined) parts.push("", "WHAT YOU READ FROM THEIR HANDWRITTEN PAGES THEN", input.firstReading.read);
  if (input.firstReading?.wentWrong !== undefined) parts.push("", `Where you said the work went wrong: ${input.firstReading.wentWrong}`);
  for (const [i, p] of input.verdict.points.entries()) parts.push(`${i + 1}. ${p.covered ? "Covered" : "Not covered"}${p.why === "" ? "" : `: ${p.why}`}`);
  if (input.verdict.reasons !== "") parts.push("", `Your reasons then: ${input.verdict.reasons}`);
  if (input.verdict.slower) parts.push("", "You found the approach slower than the reference's.");
  if (input.earlier.length > 0) {
    parts.push("", "EARLIER CONTESTS OF THIS VERDICT (oldest first)");
    input.earlier.forEach((e, i) => parts.push(`${i + 1}. The learner argued: ${e.argument}\n   Your answer (${e.outcome === "kept" ? "the verdict stood" : "the verdict was changed"}): ${e.reason}`));
  }
  parts.push("", "THE LEARNER'S ARGUMENT NOW", input.argument.trim(), "");
  if (input.failedTests) parts.push("Say in passes whether the submitted code is right. Leave verdicts empty.");
  else parts.push(
    input.final === true
      ? `The final answer was counted wrong, so the verdict changes only if it is right: say in passes whether it is, by the rules for deciding a final answer.${input.marked === false ? " The work is not marked: it is evidence only." : input.verdict.points.length > 0 && input.keyPoints.length > 0 ? " The work is marked too: to change the verdict, also tick every key point again." : ""}`
      : input.keyPoints.length === 0
        ? "This result was checked against an answer key alone: say in passes whether the learner's answer is right."
        : "Decide whether the verdict stands, and give your answer.",
  );
  return parts.join("\n");
}

export interface ContestDeps extends DoingDeps {
  /** The item writer, which writes the entry's next item again when a contest changed the result. */
  writer: Pick<PracticeWriter, "afterResult">;
  onChange?: () => void;
}

/** What a changed verdict is called on the result screen. */
const verdictLine = (hit: number, total: number): string => (total > 0 ? `Passed: ${hit} of ${total} key points (after a contest)` : "Passed: the answer is right (after a contest)");

/**
 * The user contests the verdict of a finished attempt (PD-28). One live call. A kept verdict is recorded and changes nothing; a changed one is
 * recorded beside the original and the entry is worked out again from its attempts.
 */
export async function contestVerdict(deps: ContestDeps, attemptId: number, argument: string): Promise<ContestResult> {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const view = resultView(db, attemptId);
  const attempt = attemptById(db, attemptId);
  const item = attempt === null ? null : itemById(db, attempt.itemId);
  const entry = item === null ? null : entryById(db, item.entryId);
  if (view === null || attempt === null || item === null || entry === null) return { ok: false, reason: "That result is not there any more." };
  if (!view.canContest) return { ok: false, reason: attempt.gaveUp ? "You gave up on this one, so there is no verdict to contest." : "This result has no verdict to contest." };
  if (argument.trim() === "") return { ok: false, reason: "Say why the verdict is wrong first." };

  const c = item.content;
  // Speed is part of the skill only when the reference has costs; with none, a "slower" in the answer is dropped.
  const speed = c.costs !== null;
  const work = (attempt.work ?? {}) as { code?: string; words?: string; finalAnswer?: string; finalRecord?: AnswerRecord; finalBy?: string };
  const points = view.points;
  // A miss on a final answer counted wrong is contested on the answer, by the judge's rules (fair judging); the work beside it is ticked
  // again only when the item marks it.
  const final = asksFinalAnswer(c) && view.keyMatched === false;
  const marked = !asksFinalAnswer(c) || c.checks.includes("judge");
  const markedPoints = marked ? points.length : 0;
  const first = attempt.judge as JudgeRecord | null;
  const judged = work.finalBy === "judge" ? first?.final : undefined;
  const saved = workOf(db, item.id);
  const tests = isTestsRecord(attempt.tests) && !attempt.tests.allPassed ? attempt.tests : null;
  const failedTest = tests !== null;
  const where = c.workspace === "outside_site" ? `It was done on an outside site, which checks the ${answersWithCode(c) ? "code" : "answer"} itself.`
    : c.workspace === "paper" ? "It was done on paper, with photos or files."
    : c.workspace !== "code_box" ? `It was done ${typedWhere(saved)}.`
    : failedTest ? "The submitted code failed a test."
    : view.tests !== null ? "It was done in the app's code box, and every test passed in a sealed box: only the approach was judged."
    : "It was done in the app's code box; the code was read, not run.";
  const attachments = [...(await figureAttachments(db, deps.studyDir, item)), ...(await workAttachments(deps.studyDir, saved, pictureNoun(c.workspace)))];
  const result = await runModelCall(callDeps(deps), {
    job: "practice_judge",
    system: CONTEST_BRIEF,
    prompt: contestPrompt({
      title: entry.title,
      subjectName: (db.prepare("SELECT name FROM subjects WHERE code = ?").get(entry.subject ?? "") as { name: string } | undefined)?.name ?? entry.subject ?? "",
      problem: problemText(item),
      where,
      ...(failedTest ? { failedTests: [c.code?.testProgram, JSON.stringify(c.code?.dataFiles), testsText(tests)].join("\n") } : {}),
      reference: c.reference,
      keyPoints: c.keyPoints,
      methodPoint: c.methodPoint ?? null,
      costs: c.costs === null ? null : `The reference's cost: time ${c.costs.time}, space ${c.costs.space}.`,
      work: { code: work.code ?? "", words: work.words ?? "", photos: view.added.length },
      verdict: { line: attempt.verdict, points, reasons: view.reasons ?? "", slower: view.hideReference },
      answerKey: c.answerKey !== null && c.answerKey.length > 0 ? { key: c.answerKey, matched: view.keyMatched, ...(view.finalAnswer === null ? {} : { given: view.finalAnswer.trim() === "" ? "" : finalForModel(c.answerEditor, view.finalAnswer, work.finalRecord) }), ...(judged === undefined ? {} : { judged: { verdict: judged.verdict, why: judged.why, readAs: judged.readAs } }), ...(asksFinalAnswer(c) ? { kind: kindLines(c) } : {}) } : null,
      firstReading: { ...(first?.read === undefined ? {} : { read: first.read }), ...(first?.wentWrong === undefined ? {} : { wentWrong: first.wentWrong }) },
      final,
      marked,
      earlier: attempt.regrades,
      argument,
    }),
    shape: defineShape({ name: "give_contest_answer", description: "Give your answer to the contest. Call it once.", schema: contestSchema, extraChecks: (v) => checkContest(v, { points: markedPoints, speed, final, failedTest, ...(c.methodPoint == null ? {} : { methodPoint: c.methodPoint }) }) }),
    ...(attachments.length === 0 ? {} : { attachments }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const out = result.value;
  // A problem the contest found faulty is marked broken where it came from, so it is never given again (fair judging).
  const faulty = out.faultyProblem?.trim() ?? "";
  if (faulty !== "") {
    markSourceBroken(db, entry.subject ?? "", item.spec, c, faulty, clock);
    logEvent(db, "practice_problem_faulty", { attemptId, itemId: item.id, reason: faulty, callId: result.callId }, clock);
  }

  if (out.decision === "keep") {
    insertRegrade(db, { attemptId, argument: argument.trim(), outcome: "kept", reason: out.reason, callId: result.callId, author: result.author }, clock);
    logEvent(db, "practice_contest_kept", { attemptId, callId: result.callId }, clock);
    deps.onChange?.();
    return finish(db, attemptId, "kept", out.reason);
  }

  // The verdict changes: how the attempt counts now follows from the new verdict, with the hints and Study it already had. Points the item
  // does not mark are kept as the judge ticked them.
  const newPoints: PointView[] = markedPoints === 0 ? points : points.map((p, i) => ({ text: p.text, covered: out.verdicts.find((v) => v.point === i + 1)?.covered === true, why: out.verdicts.find((v) => v.point === i + 1)?.why ?? "" }));
  const hit = newPoints.filter((p) => p.covered).length;
  const score = markedPoints > 0 ? hit / markedPoints : null;
  const countedAs = countOf({ outcome: "pass", hints: attempt.hints !== null && Array.isArray(attempt.hints) && attempt.hints.length > 0, studied: attempt.studied });
  atomically(db, () => {
    const regradeId = insertRegrade(
      db,
      {
        attemptId,
        argument: argument.trim(),
        outcome: "changed",
        reason: out.reason,
        verdict: verdictLine(hit, markedPoints),
        score,
        points: markedPoints > 0 ? newPoints : null,
        slower: speed && out.slower,
        countedAs: countedAs === "nothing" ? "pass" : countedAs,
        callId: result.callId,
        author: result.author,
      },
      clock,
    );
    const here = applyReplay(db, entry.id).get(attemptId);
    if (here !== undefined) setRegradeAfter(db, regradeId, here.rung, here.phase);
    // An unstarted variant may be for the wrong result or rung (PD-28).
    withdrawWaiting(db, entry.id, "a contest changed the result", false);
  });
  syncNew({ db, clock });
  logEvent(db, "practice_contest_changed", { attemptId, callId: result.callId, score }, clock);
  deps.writer.afterResult(entry.id);
  deps.onChange?.();
  return finish(db, attemptId, "changed", out.reason);
}

/** The answer the window gets: what came of the contest, and the result screen as it is now. */
function finish(db: DoingDeps["db"], attemptId: number, outcome: "kept" | "changed", reason: string): ContestResult {
  const result = resultView(db, attemptId);
  return result === null ? { ok: false, reason: "That result is not there any more." } : { ok: true, outcome, reason, result };
}


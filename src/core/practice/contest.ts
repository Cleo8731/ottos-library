// Contests (PD-28): on a "not yet" the judge or the answer key gave, the user may argue with the verdict. One live call reads their argument and
// the item and either keeps the verdict, with its reason, or changes it. A changed verdict is recorded beside the original as a regrade (the
// attempt is never edited, regrades.ts), and the entry's rung, and for a mastered entry its FSRS state, are worked out again from its attempts
// with the regrade in (replay.ts), as Review's corrected answers are (RD-36). A variant written for a miss that became a pass is withdrawn if it was
// not started, and the next item is written again. A declined contest may be contested again, with the earlier one shown (M24.6). Each message
// is one live call and follows the user's press, so it runs past the usage stop (PD-33). The call is the judge's own job (PD-32).
import * as z from "zod/v4";
import { runModelCall } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import { systemClock } from "../clock.ts";
import { logEvent } from "../events.ts";
import type { PointView } from "../../shared/practice-item.ts";
import { answersWithCode } from "../../shared/practice-lists.ts";
import type { ContestResult } from "../../shared/practice-conversation.ts";
import { callDeps, type DoingDeps } from "./hints.ts";
import { figureAttachments, pictureNoun, problemText, typedWhere, workAttachments } from "./item-context.ts";
import { resultView } from "./item-screen.ts";
import { attemptById, itemById, withdrawWaiting } from "./items.ts";
import { SPEED_NOT_PART, judgedPass } from "./judge.ts";
import { insertRegrade, setRegradeAfter, type RegradeRow } from "./regrades.ts";
import { replayEntry } from "./replay.ts";
import { atomically, countOf, syncNew } from "./rules.ts";
import { entryById, patchEntry } from "./store.ts";
import { workOf } from "./work.ts";
import type { PracticeWriter } from "./writer-queue.ts";

const text = z.string().trim().min(1);

export const contestSchema = z.object({
  decision: z.enum(["keep", "change"]).describe('"keep" when the verdict stands, "change" when the learner is right.'),
  reason: text.describe("Your reasons, to the learner, in a few plain sentences: why the verdict stands (naming what the work lacks), or what the learner was right about."),
  verdicts: z
    .array(z.object({ point: z.number().int().min(1).describe("The key point's number in the list, from 1."), covered: z.boolean().describe("True when the learner's work covers this point."), why: text.describe("One short sentence of reason, to the learner.") }))
    .describe('When you change a verdict that was given by key points: one entry for every key point, in order, as you now read the work. Otherwise an empty list.'),
  passes: z.boolean().nullable().describe("When the request says the result was checked against an answer key only (no key points): whether the learner's answer is right. Otherwise null."),
  slower: z.boolean().describe("True only when the request gives the reference's cost and the learner's approach still has a worse time or space cost than it, in a way the intended approach is meant to avoid. False otherwise, and always false when the request says speed is not part of this skill."),
});

export type ContestOutput = z.infer<typeof contestSchema>;

export interface ContestCheckContext {
  /** How many key points the verdict had; 0 when the result was checked by an answer key alone. */
  points: number;
  /** Speed is part of the item's skill (its reference has costs); when it is not, "slower" is ignored. */
  speed: boolean;
}

/** The problems code finds in a contest answer, one plain sentence each; none when it may be kept. */
export function checkContest(out: ContestOutput, ctx: ContestCheckContext): string[] {
  if (out.decision === "keep") return [];
  const problems: string[] = [];
  if (ctx.points > 0) {
    const seen = new Set(out.verdicts.map((v) => v.point));
    if (out.verdicts.length !== ctx.points || seen.size !== ctx.points || [...seen].some((n) => n < 1 || n > ctx.points)) problems.push(`verdicts: to change the verdict, give exactly one verdict for each of the ${ctx.points} key points, numbered 1 to ${ctx.points}.`);
    else if (!judgedPass(out.verdicts.filter((v) => v.covered).length / ctx.points, ctx.speed && out.slower)) problems.push("decision: with the key points you ticked, the work still does not pass (80% of the points, and not a slower approach). Keep the verdict, or tick the points you now find covered.");
  } else if (out.passes !== true) problems.push("passes: this result was checked against an answer key only. To change the verdict the learner's answer must be right (passes true); otherwise keep it.");
  return problems;
}

export const CONTEST_BRIEF = `You are the judge in a personal study app. You gave a verdict on a learner's work, and the learner contests it: they say it was marked "not yet" and should not have been. You read their argument fairly and decide, by calling the give_contest_answer tool once.

## How you decide
- Judge the work, never the learner. Read the problem, the key points, the learner's work as they handed it in (their text or code; photos, screenshots and files are attached to the request) and your earlier verdict with its reasons for each key point. Then read their argument.
- Change the verdict only when the argument shows that the work really does what a key point asks, in any form that is correct, or (for a result checked against an answer key alone) that the learner's answer is right in another form. A point the work only gestures at is not covered. Insistence is not an argument, and neither is an explanation of what the learner meant when the work does not show it.
- When you were wrong, say so plainly and change the verdict. When you were right, keep it and say why, naming what the work lacks, so the learner can see it: a contest that is declined may be made again, and the earlier ones are shown to you.
- To change a verdict given by key points, give a verdict for every key point again, as you now read the work. Code works out the score and whether it passes (80% of the points or more, and not a slower approach when the request gives the reference's cost), and refuses a change that does not pass: keep the verdict then.
- Your reasons are shown to the learner. When the approach is slower, say only that a faster approach exists and what each cost is. Never name or describe the faster approach.
- Give your answer by calling the give_contest_answer tool once.`;

/** The request for one contest: the item, the work, the earlier verdict and contests, and the new argument. */
export function contestPrompt(input: {
  title: string;
  subjectName: string;
  problem: string;
  where: string;
  reference: string | null;
  keyPoints: readonly string[];
  costs: string | null;
  work: { code: string; words: string; photos: number };
  verdict: { line: string | null; points: readonly PointView[]; reasons: string; slower: boolean };
  /** The key and whether the answer matched it; `given` is the final answer the learner typed, for an item that asks for one. */
  answerKey: { key: readonly string[]; matched: boolean | null; given?: string } | null;
  earlier: readonly Pick<RegradeRow, "argument" | "outcome" | "reason">[];
  argument: string;
}): string {
  const parts: string[] = [`The learner worked on a problem for the skill "${input.title}" in ${input.subjectName}. ${input.where}`, "", "THE PROBLEM", input.problem, ""];
  if (input.reference !== null) parts.push("THE REFERENCE SOLUTION", input.reference, "");
  if (input.keyPoints.length > 0) parts.push("THE KEY POINTS (numbered)", ...input.keyPoints.map((p, i) => `${i + 1}. ${p}`), "");
  parts.push(input.costs ?? SPEED_NOT_PART, "");
  parts.push("WHAT THE LEARNER HANDED IN", input.work.code.trim() === "" ? "(no text or code)" : input.work.code.trim());
  if (input.work.words.trim() !== "") parts.push("", "THEIR WORDS AND THE SITE'S RESULT", input.work.words.trim());
  if (input.work.photos > 0) parts.push("", `${input.work.photos === 1 ? "A photo, screenshot or file" : `${input.work.photos} photos, screenshots or files`} of their work ${input.work.photos === 1 ? "is" : "are"} attached.`);
  parts.push("", "YOUR VERDICT", input.verdict.line ?? "(none recorded)");
  if (input.answerKey?.given !== undefined) parts.push(`The learner's final answer: ${input.answerKey.given.trim() === "" ? "(none)" : input.answerKey.given.trim()}`);
  if (input.answerKey !== null) parts.push(`The answer key: ${input.answerKey.key.join(", ")}. The learner's ${input.answerKey.given === undefined ? "answer" : "final answer"} ${input.answerKey.matched === null ? "was not compared" : input.answerKey.matched ? "matched it" : "did not match it (compared by code)"}.`);
  for (const [i, p] of input.verdict.points.entries()) parts.push(`${i + 1}. ${p.covered ? "Covered" : "Not covered"}${p.why === "" ? "" : `: ${p.why}`}`);
  if (input.verdict.reasons !== "") parts.push("", `Your reasons then: ${input.verdict.reasons}`);
  if (input.verdict.slower) parts.push("", "You found the approach slower than the reference's.");
  if (input.earlier.length > 0) {
    parts.push("", "EARLIER CONTESTS OF THIS VERDICT (oldest first)");
    input.earlier.forEach((e, i) => parts.push(`${i + 1}. The learner argued: ${e.argument}\n   Your answer (${e.outcome === "kept" ? "the verdict stood" : "the verdict was changed"}): ${e.reason}`));
  }
  parts.push("", "THE LEARNER'S ARGUMENT NOW", input.argument.trim(), "");
  parts.push(input.keyPoints.length === 0 ? "This result was checked against an answer key alone: say in passes whether the learner's answer is right." : "Decide whether the verdict stands, and give your answer.");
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
  if (!view.canContest) return { ok: false, reason: attempt.gaveUp ? "You gave up on this one, so there is no verdict to contest." : "This result has no verdict to contest. Only a \"not yet\" from the judge or the answer key can be." };
  if (argument.trim() === "") return { ok: false, reason: "Say why the verdict is wrong first." };

  const c = item.content;
  // Speed is part of the skill only when the reference has costs; with none, a "slower" in the answer is dropped.
  const speed = c.costs !== null;
  const work = (attempt.work ?? {}) as { code?: string; words?: string; finalAnswer?: string };
  const points = view.points;
  const saved = workOf(db, item.id);
  const attachments = [...(await figureAttachments(deps.studyDir, item)), ...(await workAttachments(deps.studyDir, saved, pictureNoun(c.workspace)))];
  const result = await runModelCall(callDeps(deps), {
    job: "practice_judge",
    system: CONTEST_BRIEF,
    prompt: contestPrompt({
      title: entry.title,
      subjectName: (db.prepare("SELECT name FROM subjects WHERE code = ?").get(entry.subject ?? "") as { name: string } | undefined)?.name ?? entry.subject ?? "",
      problem: problemText(item),
      where: c.workspace === "outside_site" ? `It was done on an outside site, which checks the ${answersWithCode(c) ? "code" : "answer"} itself.` : c.workspace === "paper" ? "It was done on paper, with photos or files." : c.workspace === "code_box" ? (view.tests !== null ? "It was done in the app's code box, and every test passed in a sealed box: only the approach was judged." : "It was done in the app's code box; the code was read, not run.") : `It was done ${typedWhere(saved)}.`,
      reference: c.reference,
      keyPoints: c.keyPoints,
      costs: c.costs === null ? null : `The reference's cost: time ${c.costs.time}, space ${c.costs.space}.`,
      work: { code: work.code ?? "", words: work.words ?? "", photos: view.photos },
      verdict: { line: attempt.verdict, points, reasons: view.reasons ?? "", slower: view.hideReference },
      answerKey: c.answerKey !== null && c.answerKey.length > 0 ? { key: c.answerKey, matched: view.keyMatched, ...(view.finalAnswer === null ? {} : { given: view.finalAnswer }) } : null,
      earlier: attempt.regrades,
      argument,
    }),
    shape: defineShape({ name: "give_contest_answer", description: "Give your answer to the contest. Call it once.", schema: contestSchema, extraChecks: (v) => checkContest(v, { points: points.length, speed }) }),
    ...(attachments.length === 0 ? {} : { attachments }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const out = result.value;

  if (out.decision === "keep") {
    insertRegrade(db, { attemptId, argument: argument.trim(), outcome: "kept", reason: out.reason, callId: result.callId, author: result.author }, clock);
    logEvent(db, "practice_contest_kept", { attemptId, callId: result.callId }, clock);
    deps.onChange?.();
    return finish(db, attemptId, "kept", out.reason);
  }

  // The verdict changes: how the attempt counts now follows from the new verdict, with the hints and Study it already had.
  const newPoints: PointView[] = points.map((p, i) => ({ text: p.text, covered: out.verdicts.find((v) => v.point === i + 1)?.covered === true, why: out.verdicts.find((v) => v.point === i + 1)?.why ?? "" }));
  const hit = newPoints.filter((p) => p.covered).length;
  const score = points.length > 0 ? hit / points.length : null;
  const countedAs = countOf({ outcome: "pass", hints: attempt.hints !== null && Array.isArray(attempt.hints) && attempt.hints.length > 0, studied: attempt.studied });
  atomically(db, () => {
    const regradeId = insertRegrade(
      db,
      {
        attemptId,
        argument: argument.trim(),
        outcome: "changed",
        reason: out.reason,
        verdict: verdictLine(hit, points.length),
        score,
        points: points.length > 0 ? newPoints : null,
        slower: speed && out.slower,
        countedAs: countedAs === "nothing" ? "pass" : countedAs,
        callId: result.callId,
        author: result.author,
      },
      clock,
    );
    const replayed = replayEntry(db, entry.id);
    if (replayed !== null) {
      const { after, ...state } = replayed;
      patchEntry(db, entry.id, state);
      const here = after.get(attemptId);
      if (here !== undefined) setRegradeAfter(db, regradeId, here.rung, here.phase);
    }
    // The item written for the old result (a variant for a miss that became a pass) is withdrawn if it was not started (PD-28).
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


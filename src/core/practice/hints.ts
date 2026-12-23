// Practice hints (PD-24, PD-32): one live call for each ask. "Ask for help" ("Where are you stuck?") gives a hint aimed at what the user
// wrote, never the solution; the user may ask as often as they like. "Get a pre-written hint" shows the item's first nudge at once when the item writer
// wrote one, and for a pasted problem, which has none, one live call writes it (and it is kept on the item, so it is never asked for twice).
// Any hint marks the attempt as assisted. Both follow the user's press and run past the usage stop (PD-33).
import * as z from "zod/v4";
import { runModelCall, type CallDeps } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { finalForModel } from "../../shared/answer-record.ts";
import type { HintRecord } from "../../shared/practice-item.ts";
import { asTyped, figureAttachments, itemContext, problemText, workAttachments, type ItemContext } from "./item-context.ts";
import { patchItemContent } from "./items.ts";
import { patchWork } from "./work.ts";

export interface DoingDeps {
  notes?: import("../notes/store.ts").NoteStore;
  db: StudyDb;
  studyDir: string;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database, clock and usage are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  /** The user's plan usage, which a call tells its readings to; the stop itself is never asked, because the user pressed (PD-33). */
  usage?: PlanUsage;
}

/** What a call needs of its deps. */
export const callDeps = (deps: DoingDeps): CallDeps => ({ ...deps.call, db: deps.db, ...(deps.clock === undefined ? {} : { clock: deps.clock }), ...(deps.usage === undefined ? {} : { usage: deps.usage }) });

const text = prose.trim().min(1);

export const hintSchema = z.object({
  hint: text.describe("The hint, in plain words and Markdown. For a hint aimed at where the learner is stuck, it speaks to what they wrote. For a first nudge, it says what to notice. Never the method, the method's name, the code or the answer."),
});

/** A hint is words; code that solves the problem is the one thing it must not hold. */
export function hintProblems(hint: string): string[] {
  const fenced = [...hint.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].some((m) => (m[1] ?? "").split("\n").filter((l) => l.trim() !== "").length > 2);
  return fenced ? ["hint: a hint is words. It must not hold a block of code that could solve the problem."] : [];
}

export const HINT_BRIEF = `You are the hint giver in a personal study app. A learner is working on one practice problem, and you help them take the next step without doing it for them.

## What a hint is
- A hint for a learner who says where they are stuck speaks to what they wrote: it names what to look at again, a question to ask of the problem, or a small fact they may have missed. It is one small step, not a path.
- A first nudge, for a learner with nothing to say yet, says what to notice about the problem. It never names the method and never gives the answer.
- A learner may ask many times. If hints were given before, move on from them: do not repeat one, and make each a little more specific only when the learner's words show the earlier one was not enough.
- Never give the solution, the method's name, a block of code that solves the problem, or the final answer. You may be given the reference solution so your hint aims in the right direction; the learner must not read it from you.
- Be brief: a few sentences. Write to the learner as "you".
- Give the hint by calling the give_practice_hint tool once.`;

/** The request for one hint or nudge. */
export function hintPrompt(ctx: ItemContext, stuck: string | null): string {
  const { item, entry, work } = ctx;
  const c = item.content;
  const parts: string[] = [
    `The learner is working on a problem for the skill "${entry.title}" in ${ctx.subjectName}. It is on rung ${entry.rung} of ${ctx.rungCount}.`,
    `The insight the problem is built to teach: ${item.spec.insight}`,
    "",
    "THE PROBLEM",
    problemText(item),
  ];
  if (c.reference !== null) parts.push("", "THE REFERENCE SOLUTION (for you only: aim your hint by it, and never let the learner read it from you)", c.reference);
  const earlier = (work?.hints ?? []).filter((h) => h.text.trim() !== "");
  if (earlier.length > 0) {
    parts.push("", "HINTS ALREADY GIVEN ON THIS PROBLEM (oldest first)");
    earlier.forEach((h, i) => parts.push(`${i + 1}. ${h.kind === "nudge" ? "A first nudge" : `The learner wrote: ${h.stuck}\n   The hint: `}${h.kind === "nudge" ? `: ${h.text}` : h.text}`));
  }
  if (work !== null && work.code.trim() !== "") parts.push("", "WHAT THE LEARNER HAS WRITTEN SO FAR (code or work)", asTyped(work.code));
  if (work !== null && work.words.trim() !== "") parts.push("", "THE LEARNER'S OWN WORDS AND RESULTS SO FAR", asTyped(work.words));
  // A final answer typed but not handed in is part of what the learner sees, and a question may be about it ("is my conversion right?").
  if (work !== null && work.finalAnswer.trim() !== "") parts.push("", "THE FINAL ANSWER THE LEARNER HAS TYPED SO FAR (not handed in; it may change)", work.finalRecord === null ? asTyped(work.finalAnswer) : finalForModel(c.answerEditor, work.finalAnswer, work.finalRecord));
  if (work !== null && work.images.length > 0) parts.push("", "The learner added pictures or files of their work; they are attached.");
  parts.push("", "ABOUT THE LEARNER", ctx.aboutMe.trim() === "" ? "About me: the learner has not written it yet." : `About me (the learner's words): ${ctx.aboutMe.trim()}`);
  parts.push("");
  if (stuck === null) parts.push("The learner has no idea where to start. Give the first nudge: what to notice, never the method.");
  else parts.push(`WHERE THE LEARNER SAYS THEY ARE STUCK (their words):\n${stuck.trim()}`, "", "Give a hint aimed at this.");
  return parts.join("\n");
}

export type HintOutcome = { ok: true; hint: HintRecord } | { ok: false; reason: string };

/** Keeps a hint on the item's work: any hint marks the attempt as assisted. */
function keep(deps: DoingDeps, ctx: ItemContext, hint: HintRecord): void {
  patchWork(deps.db, ctx.item.id, { hints: [...(ctx.work?.hints ?? []), hint] }, deps.clock);
}

/** "Where are you stuck?" (PD-24): one live call for each ask. */
export async function askHint(deps: DoingDeps, itemId: number, stuck: string): Promise<HintOutcome> {
  const ctx = itemContext(deps.db, itemId);
  if (ctx === null) return { ok: false, reason: "That problem is not there any more." };
  if (ctx.item.state === "finished" || ctx.item.state === "set_aside" || ctx.item.state === "withdrawn") return { ok: false, reason: "That problem is finished." };
  if (stuck.trim() === "") return { ok: false, reason: 'Write where you are stuck first. If you have nothing to say yet, press "No idea where to start".' };
  if (ctx.item.content.statement === null) return { ok: false, reason: "Paste the problem's statement first, so the hint can be aimed at it." };
  return callForHint(deps, ctx, "stuck", stuck.trim());
}

/** "Get a pre-written hint" (PD-24): the item's first nudge at once, with no call, or one live call for a problem that has none. */
export async function showNudge(deps: DoingDeps, itemId: number): Promise<HintOutcome> {
  const ctx = itemContext(deps.db, itemId);
  if (ctx === null) return { ok: false, reason: "That problem is not there any more." };
  if (ctx.item.state === "finished" || ctx.item.state === "set_aside" || ctx.item.state === "withdrawn") return { ok: false, reason: "That problem is finished." };
  const clock = deps.clock ?? systemClock;
  const written = ctx.item.content.nudge;
  if (written !== null) {
    const hint: HintRecord = { kind: "nudge", stuck: "", text: written, at: timestamp(clock()), author: ctx.item.author };
    keep(deps, ctx, hint);
    return { ok: true, hint };
  }
  if (ctx.item.content.statement === null) return { ok: false, reason: "Paste the problem's statement first, so a first nudge can be written for it." };
  return callForHint(deps, ctx, "nudge", null);
}

async function callForHint(deps: DoingDeps, ctx: ItemContext, kind: HintRecord["kind"], stuck: string | null): Promise<HintOutcome> {
  const attachments = [...(await figureAttachments(deps.db, deps.studyDir, ctx.item)), ...(await workAttachments(deps.studyDir, ctx.work))];
  const result = await runModelCall(callDeps(deps), {
    job: "practice_hints",
    system: HINT_BRIEF,
    prompt: hintPrompt(ctx, stuck),
    shape: defineShape({ name: "give_practice_hint", description: "Give the hint. Call it once.", schema: hintSchema, extraChecks: (v) => hintProblems(v.hint) }),
    ...(attachments.length === 0 ? {} : { attachments }),
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const hint: HintRecord = { kind, stuck: stuck ?? "", text: result.value.hint, at: result.author.at, author: result.author };
  // A nudge written for a pasted problem stays on the item, so it is never asked for twice.
  if (kind === "nudge") patchItemContent(deps.db, ctx.item.id, { nudge: hint.text });
  keep(deps, ctx, hint);
  return { ok: true, hint };
}

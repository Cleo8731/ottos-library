// What the probing conversation needs to know to serve Practice as well as Review (PD-30, PD-31). Review's conversation (probe.ts) is given
// ticked review rows; Practice's is given one item, with everything known about it, and its assessment also picks the ladder's next
// step. Practice's own code (practice/conversation.ts) builds these from its records and hands them in, so the conversation never
// imports Practice. Nothing here touches the disk or a model.
import * as z from "zod/v4";
import { prose } from "../calls/output-shape.ts";
import type { CallAttachment } from "../calls/call-types.ts";

const text = prose.trim().min(1);

/**
 * The ladder's next step, as the assessment of a Practice conversation names it (PD-11, PD-21, PD-30). For an entry being climbed:
 * `stay` (the gap is this rung's own demand: a variant comes next), `step_down` (a lower rung's idea is not solid: to `rung`), or
 * `earlier_skill` (the gap is in an earlier skill, named in `skills`; the entry stays). For a mastered entry: `slip` (nothing more
 * changes), `more_than_slip` (Back to rung `rung` is offered) or `earlier_skill`.
 */
export const LADDER_DECISIONS = ["stay", "step_down", "earlier_skill", "slip", "more_than_slip"] as const;
export type LadderDecision = (typeof LADDER_DECISIONS)[number];

export const ladderSchema = z.object({
  decision: z.enum(LADDER_DECISIONS).describe("The ladder's next step. For an entry being climbed: stay, step_down or earlier_skill. For a mastered entry: slip, more_than_slip or earlier_skill."),
  rung: z.number().int().min(1).nullable().describe("For step_down: the rung to step down to (lower than the rung the learner stands on). For more_than_slip: the rung Back to rung offers. Otherwise null."),
  skills: z
    .array(
      z.object({
        skill: z.string().trim().min(1).describe("The key of an earlier skill from the list in the request."),
        rung: z.number().int().min(1).describe("The rung of that skill's ladder whose demand the work failed to meet. Use 1 when the plain idea itself was wrong."),
        why: text.describe("One short sentence to the learner: how the work used this skill badly."),
      }),
    )
    .describe("For earlier_skill: the earlier skills the gap lies in, from the list in the request. Otherwise an empty list."),
  reason: text.describe("One or two plain sentences to the learner: what the next step is and why."),
});

export type LadderNext = z.infer<typeof ladderSchema>;

/** What the assessment may choose from, worked out by Practice from the entry's phase and ladder. */
export interface LadderRules {
  phase: "new" | "climbing" | "mastered";
  /** The rung the entry stands on now (a mastered entry's top rung). */
  rung: number;
  /** The kinds of the entry's rungs in order, from rung 1. */
  rungKinds: readonly string[];
  /** The skills the assessment may name weak, with the kinds of their rungs. */
  skills: readonly { key: string; title: string; rungs: readonly string[] }[];
}

/** What a Practice conversation is about instead of ticked review rows. */
export interface PracticeFacts {
  /** Only the course of this item can supply its re-teach's checking tools. */
  subject: string;
  /** The concepts the item concerns (the skill's, or the skills a capstone needs that have notes): they stand where ticked rows stand. */
  concepts: readonly { noteId: string; title: string }[];
  /** What the Teacher is told about the item, laid out in sections: the item, the work, the judge's verdict, the entry's place on its ladder. */
  sections: readonly string[];
  ladder: LadderRules;
  /** The learner's photos and screenshots for the call, scaled down for the model. */
  attachments(): Promise<CallAttachment[]>;
}

export interface PracticeSource {
  /** The facts of a Practice conversation; null when the session is not one, or what it is about is gone. */
  facts(sessionId: number): PracticeFacts | null;
  /** Keeps the assessment's ladder step with the conversation. It runs inside the transaction that saves the assessment, so the two are kept together or not at all. */
  keepStep(sessionId: number, ladder: LadderNext): void;
  /** The assessment is kept and its transaction is over: its ladder step is applied to the entry. */
  assessed(sessionId: number): void;
}

/** The problems code finds in an assessment's ladder step, one plain sentence each (PD-11, PD-21, PD-30). */
export function checkLadder(next: LadderNext, rules: LadderRules): string[] {
  const problems: string[] = [];
  const climbing = rules.phase !== "mastered";
  const allowed: readonly LadderDecision[] = climbing ? ["stay", "step_down", "earlier_skill"] : ["slip", "more_than_slip", "earlier_skill"];
  if (!allowed.includes(next.decision)) {
    problems.push(`next.ladder.decision: this entry is ${climbing ? "being climbed" : "mastered"}, so choose one of ${allowed.join(", ")}.`);
    return problems;
  }
  if (next.decision === "step_down") {
    if (next.rung === null) problems.push("next.ladder.rung: step_down needs the rung to step down to.");
    else if (next.rung >= rules.rung) problems.push(`next.ladder.rung: the learner stands on rung ${rules.rung}, so a step down goes to a lower rung (1 to ${rules.rung - 1}).`);
  } else if (next.decision === "more_than_slip") {
    const top = rules.rungKinds.length;
    if (next.rung === null) problems.push("next.ladder.rung: more_than_slip needs the rung Back to rung offers.");
    else if (next.rung > top) problems.push(`next.ladder.rung: the ladder has ${top} ${top === 1 ? "rung" : "rungs"}, so rung ${next.rung} does not exist.`);
  } else if (next.rung !== null) problems.push(`next.ladder.rung: ${next.decision} takes no rung; leave it null.`);

  if (next.decision === "earlier_skill") {
    if (next.skills.length === 0) problems.push("next.ladder.skills: earlier_skill needs the skills the gap lies in, from the list in the request.");
    const seen = new Set<string>();
    for (const s of next.skills) {
      const skill = rules.skills.find((x) => x.key === s.skill);
      if (skill === undefined) problems.push(`next.ladder.skills: "${s.skill}" is not on the list of earlier skills. Name only a skill from the list, by its key.`);
      else if (seen.has(s.skill)) problems.push(`next.ladder.skills: "${s.skill}" is named twice.`);
      else if (s.rung > Math.max(1, skill.rungs.length)) problems.push(`next.ladder.skills: "${s.skill}" has ${Math.max(1, skill.rungs.length)} ${skill.rungs.length <= 1 ? "rung" : "rungs"}, so rung ${s.rung} does not exist.`);
      seen.add(s.skill);
    }
  } else if (next.skills.length > 0) problems.push(`next.ladder.skills: ${next.decision} names no skills; leave the list empty, or choose earlier_skill.`);
  return problems;
}

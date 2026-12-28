// Sifting the user's own files (M27, M28.2): a file can hold padding next to the material
// it teaches (course promotion, an author's bio, anecdotes, examples that are only there for
// the writing). The planner reads every file anyway, so it judges each passage against what
// this learner wants to learn, in the same call that makes the plan:
//
// - sure padding is listed in the plan's `padding`; the learner is not asked;
// - a passage it cannot judge is listed in `unsure` with what it recommends. The yes page shows it ticked or unticked that
//   way, with the reason, and the user may change the tick (the user, 2026-12-28);
// - the yes turns both into `passage_choices` rows, which the note writer is told: a left-out
//   passage is never built from or cited, a ticked one is material.
//
// Code does not check that a passage's first words are in the file; the model is trusted.
import type { CoursePlan, PlanEdits, UnsurePassage } from "../../shared/courses.ts";
import type { LearnerSubject } from "../learner.ts";

/** The planner's rules for sifting; shared by the planners that read the learner's files. */
export const SIFTING_RULES = `Sifting the learner's files. A file can hold padding beside the material. Read each file through (read_source), not only the parts a search finds, so that you can judge its passages. Judge every passage against what this learner wants to learn: what they want from this course, their About me and the subject.
- Material: the ideas, definitions, rules, methods and facts that teach what the learner wants to learn, and a worked example that teaches its idea.
- Padding: marketing and course promotion ("our course is used by thousands of students"), author credentials and bios, anecdotes and stories, thanks and housekeeping, and hyper-specific examples that are in the file for the writing's sake and do not carry the idea.
- Padding depends on what the learner wants. A passage that is padding for one learner can be material for another: for someone who sits the exam, "the exam always asks for the units in your final answer" is material; for someone who wants to understand the subject out of curiosity it may be padding.
- Padding is a kind of passage, never a matter of scope: a passage that teaches an idea of the subject is material even when the learner's words do not call for that idea.
- Plan concepts only from material, and never name a padding passage as the place a concept is taught.
- A passage you are sure is padding goes in "padding", with its first words and what kind of padding it is. The learner is never asked about these and never shown the list, so do not mention padding in the summary or in any reason. The writer is told to leave these passages out. List the clear ones, the longest first; do not list single sentences of filler.
- A passage you really cannot judge (an anecdote that may show the idea at work, an example that may be essential) goes in "unsure": a short quote or summary, whether you recommend teaching it, one sentence that says what you recommend and why, and the key of the concept whose note it would go into. The app ticks the ones you recommend. The learner may change any tick, and the ones left unticked are not taught. Most passages are clearly material or clearly padding, so decide those yourself. Do not use "unsure" to avoid a decision.`;

/**
 * What the learner wants from the course a model works for, in their own words, and whether they take it in a class now, where the material's
 * homework and exams are theirs to do. These words alone lead a course (the user, 2026-12-23): what the learner prepares for in a practice
 * schedule never changes which ideas a course holds or how deep they go, so no planner is told of it.
 */
export function wantsLines(subject: Pick<LearnerSubject, "purpose" | "inClass">): string[] {
  const words = (subject.purpose ?? "").trim();
  return [
    "What the learner wants from this course, in their own words:",
    words === "" ? "(They wrote nothing. Judge it from the course's name and from what they say about themselves.)" : words,
    ...(subject.inClass === true ? ["", "The learner is taking this course in a class now, so its homework and exams are work they have to do there."] : []),
  ];
}

export interface PassageChoice {
  source: string;
  startsWith: string;
  verdict: "left_out" | "material";
  /** Left out: what kind of padding, or the unsure passage's summary. Material: what the passage says. */
  about: string;
  /** Material only: the concept whose note it feeds. */
  conceptKey: string | null;
}

/** Whether an unsure passage is ticked: as the user set it, else as the planner recommends. A plan from before it recommended has it unticked. */
export function isTaught(passage: Pick<UnsurePassage, "key" | "teach">, edits: Pick<PlanEdits, "taught" | "leftOut">): boolean {
  return edits.taught.includes(passage.key) || (passage.teach === true && !(edits.leftOut ?? []).includes(passage.key));
}

/**
 * What the yes decided about the plan's passages. Sure padding is left out; an unsure passage
 * that is ticked is material for its concept (when that concept is written), and one that is not
 * is left out.
 */
export function choicesOf(plan: CoursePlan, edits: Pick<PlanEdits, "taught" | "leftOut">, written: ReadonlySet<string>): PassageChoice[] {
  const choices: PassageChoice[] = (plan.padding ?? []).map((p) => ({ source: p.source, startsWith: p.startsWith, verdict: "left_out", about: p.about, conceptKey: null }));
  for (const u of plan.unsure ?? []) {
    if (isTaught(u, edits)) {
      if (written.has(u.concept)) choices.push({ source: u.source, startsWith: u.startsWith, verdict: "material", about: u.summary, conceptKey: u.concept });
    } else {
      choices.push({ source: u.source, startsWith: u.startsWith, verdict: "left_out", about: `the planner was unsure, and it was left out when the learner confirmed the plan: ${u.summary}`, conceptKey: null });
    }
  }
  return choices;
}

/** A passage as the writer is told about it. */
export interface PassageNote {
  source: string;
  /** The file's short name. */
  short: string;
  startsWith: string;
  about: string;
}

/** The most left-out passages one writer call lists; a long course may have more. */
const LEFT_OUT_LISTED = 40;

/** The writer's lines about the user's files: what is padding (never built from) and what the user chose as material. */
export function passageLines(leftOut: readonly PassageNote[], chosen: readonly PassageNote[]): string[] {
  const line = (p: PassageNote): string => `- ${p.source} "${p.short}", the passage that starts "${p.startsWith}": ${p.about}`;
  const lines: string[] = [];
  if (leftOut.length > 0) {
    lines.push("Padding in the user's files. These passages were judged not worth teaching this learner (promotion, bios, stories, examples only there for the writing). Build nothing from them: do not quote them, cite them or take examples from them.");
    lines.push(...leftOut.slice(0, LEFT_OUT_LISTED).map(line));
    if (leftOut.length > LEFT_OUT_LISTED) lines.push(`- ...and ${leftOut.length - LEFT_OUT_LISTED} more passages of the same kind.`);
    lines.push("");
  }
  if (chosen.length > 0) {
    lines.push("The learner chose these passages to be taught, so they are material for this note (read them with read_source and use them where they carry the idea):");
    lines.push(...chosen.map(line), "");
  }
  return lines;
}

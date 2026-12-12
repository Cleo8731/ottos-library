// Sifting the user's own files (M27, M28.2): a file can hold padding next to the material
// it teaches (course promotion, an author's bio, anecdotes, examples that are only there for
// the writing). The planner reads every file anyway, so it judges each passage against what
// this learner wants to learn, in the same call that makes the plan:
//
// - sure padding is listed in the plan's `padding`; the learner is not asked;
// - a passage it cannot judge is listed in `unsure` and asked on the yes page;
// - the yes turns both into `passage_choices` rows, which the note writer is told: a left-out
//   passage is never built from or cited, a ticked one is material.
//
// Code does not check that a passage's first words are in the file; the model is trusted.
import type { CoursePlan, PlanEdits } from "../../shared/courses.ts";
import { goalDetailParts, goalWords, type GoalKind } from "../../shared/goals.ts";
import type { LearnerGoal } from "../learner.ts";

/** The planner's rules for sifting; shared by the planners that read the learner's files. */
export const SIFTING_RULES = `Sifting the learner's files. A file can hold padding beside the material. Read each file through (read_source), not only the parts a search finds, so that you can judge its passages. Judge every passage against what this learner wants to learn: their goals, their About me and the subject.
- Material: the ideas, definitions, rules, methods and facts that teach what the learner wants to learn, and a worked example that teaches its idea.
- Padding: marketing and course promotion ("our course is used by thousands of students"), author credentials and bios, anecdotes and stories, thanks and housekeeping, and hyper-specific examples that are in the file for the writing's sake and do not carry the idea.
- Padding depends on the goals. A passage that is padding for one goal can be material for another: for a goal of passing an exam, "the exam always asks for the units in your final answer" is material; for a goal of understanding the subject out of curiosity it may be padding.
- Padding is a kind of passage, never a matter of scope: a passage that teaches an idea of the subject is material even when no goal uses that idea.
- Plan concepts only from material, and never name a padding passage as the place a concept is taught.
- A passage you are sure is padding goes in "padding", with its first words and what kind of padding it is. The learner is never asked about these and never shown the list, so do not mention padding in the summary or in any reason. The writer is told to leave these passages out. List the clear ones, the longest first; do not list single sentences of filler.
- A passage you really cannot judge (an anecdote that may show the idea at work, an example that may be essential) goes in "unsure": a short quote or summary, one sentence on why you are unsure, and the key of the concept whose note it would go into. The learner ticks the ones they want taught, and the rest are left out. Most passages are clearly material or clearly padding, so decide those yourself. Do not use "unsure" to avoid a decision.`;

/** A goal as the writers read it: its name, description and date, its kind, and what part of a subject it covers when only part (PD-40, PD-41). */
export interface PromptGoal {
  name: string;
  description?: string | undefined;
  dueDate: string | null;
  kind?: GoalKind | undefined;
  covers?: string | null | undefined;
  /** For a planner of one course: true when the user tied the goal to that course (`goalsForCourse`). */
  forThisCourse?: boolean | undefined;
}

/**
 * The goals as a planner of one course reads them: all of them, in their order, each marked when the user tied it to that course
 * (the user, 2026-12-12). A planner reads every goal, so a goal for another course can still inform this one as background.
 */
export function goalsForCourse(goals: readonly LearnerGoal[], subject: string): PromptGoal[] {
  return goals.map((g) => ({ name: g.name, description: g.description, dueDate: g.dueDate, kind: g.kind, covers: g.covers, forThisCourse: g.subjects.includes(subject) }));
}

/** What a planner is told when some goals are marked for its course and some are not. */
const FOR_THIS_COURSE_RULE = `The goals marked "for this course" are the ones the learner tied to this course: plan for them. The other goals are not tied to this course: use them only as background, where they plainly bear on this course.`;

/** The learner's goals as prompt lines, in their order. A course with no goal tied to it reads them all as before, with no mark. */
export function goalLines(goals: readonly PromptGoal[], today: string): string[] {
  if (goals.length === 0) return ["Their goals: (none written)"];
  const lines = goals.map((g, i) => {
    const notes = [...(g.forThisCourse === true ? ["for this course"] : []), ...(g.dueDate === null ? [] : [`their date: ${g.dueDate}`]), ...goalDetailParts(g)];
    return `${i + 1}. ${goalWords(g)}${notes.length === 0 ? "" : ` (${notes.join("; ")})`}`;
  });
  const marked = goals.filter((g) => g.forThisCourse === true).length;
  const rule = marked > 0 && marked < goals.length ? [FOR_THIS_COURSE_RULE] : [];
  return [goals.length === 1 ? "Their goal:" : "Their goals, in their order (the first wins when two things compete):", ...lines, `(Today is ${today}.)`, ...rule];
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

/**
 * What the yes decided about the plan's passages. Sure padding is left out; an unsure passage
 * the user ticked is material for its concept (when that concept is written), and one they did
 * not tick is left out.
 */
export function choicesOf(plan: CoursePlan, edits: Pick<PlanEdits, "taught">, written: ReadonlySet<string>): PassageChoice[] {
  const choices: PassageChoice[] = (plan.padding ?? []).map((p) => ({ source: p.source, startsWith: p.startsWith, verdict: "left_out", about: p.about, conceptKey: null }));
  for (const u of plan.unsure ?? []) {
    if (edits.taught.includes(u.key)) {
      if (written.has(u.concept)) choices.push({ source: u.source, startsWith: u.startsWith, verdict: "material", about: u.summary, conceptKey: u.concept });
    } else {
      choices.push({ source: u.source, startsWith: u.startsWith, verdict: "left_out", about: `the planner was unsure, and the learner chose not to teach it: ${u.summary}`, conceptKey: null });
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

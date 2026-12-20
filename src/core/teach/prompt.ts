// The Teacher's request for one lesson: what the app hands it (the standing instructions
// are in skill.ts). Code builds this, so the Teacher sees only what M33.2 allows: each
// note with its unusable claims taken out.
import { teacherText, usableClaimIds } from "../../shared/claims.ts";
import type { LessonLearner } from "./learner-context.ts";
import type { EarlierLesson, LessonContext, LessonLens, NoteContext } from "./lesson-shape.ts";
import type { Depth } from "../../shared/courses.ts";
import { NO_FIGURES, figuresSection } from "../figures/asks.ts";

/** The claims of a note the Teacher may cite, as one line: "c1 (quote), c2 (computed)". */
function usableClaimsLine(note: NoteContext): string {
  const usable = usableClaimIds(note.claims.claims);
  const ids = note.claims.claims.filter((c) => usable.has(c.id)).map((c) => `${c.id} (${c.basis.kind})`);
  return ids.length === 0 ? "none" : ids.join(", ");
}

export function noteSection(note: NoteContext, heading: string): string {
  const [main, ...aliases] = note.terms;
  const terms = main === undefined ? "none listed" : `${main}${aliases.length > 0 ? ` (also called: ${aliases.join(", ")})` : ""}`;
  return [
    `${heading}: ${note.title} [note ${note.id}]`,
    `Subject: ${note.subject}. Canonical term: ${terms}.`,
    `Claims you may cite from this note: ${usableClaimsLine(note)}.`,
    "",
    teacherText(note.body, note.claims.claims, true).trim(),
  ].join("\n");
}

/**
 * What each depth asks of a lesson's questions, in the meanings the planner and Review use (the user, 2026-12-16: a lesson question
 * is a quick check of the part just read, at the concept's depth). Only the lesson's own depth goes in its request.
 */
const LESSON_DEPTH: Record<Depth, string> = {
  Reference: "The user only needs to know where to look it up: ask them to say what it is or tell it from a look-alike.",
  Recognize: "The user should say what it is and tell it from look-alikes: ask them to identify it or tell it from a look-alike.",
  Understand: "The user should explain how and why: ask them to explain why, compare, classify or predict in a new case, with the reasoning the lesson gave.",
  Apply: "The user should use it on unseen problems: ask them to carry out what the lesson showed on a new case (compute, set a problem up, or find the first wrong step).",
};

/** The course the lesson is written for: its name, the depth and why, and why the idea matters there (SN-3). */
function lensSection(lens: LessonLens): string[] {
  return [
    "THE COURSE THIS LESSON IS FOR",
    `Course: ${lens.course}. Depth in this course: ${lens.depth}. ${lens.depthReason.trim()}`,
    `What this depth asks of the lesson's questions: ${LESSON_DEPTH[lens.depth]}`,
    lens.whyHere === null
      ? "Why the idea matters in this course: no line was written for this course, so work from the goals below."
      : `Why the idea matters in this course (the course's own line; frame the lesson by it): ${lens.whyHere}`,
    "The note is written in a general form. Use this course's depth and its reason to choose the win, and teach the parts of the note that serve it; use this course to choose the setting, the examples and what to stress.",
    ...(lens.otherCourses.length === 0 ? [] : [`The same note is part of these courses too: ${lens.otherCourses.join(", ")}. Do not make the lesson fit only this one.`]),
  ];
}

/** A deeper lesson can build on a mark, a class or a split without inventing a previous lesson. */
function earlierSection(earlier: EarlierLesson, lens: LessonLens | undefined): string[] {
  const to = lens === undefined ? "a deeper level" : `${lens.depth}, the depth ${lens.course} needs`;
  if (earlier.how !== "lesson") {
    const source = {
      studied: "The learner marked this concept Studied before",
      class: "The learner's class covered this concept",
      split: "The learner knows this idea from the note it was split out of",
      work: "The learner has worked on this concept",
    }[earlier.how];
    return [
      "THIS LESSON GOES DEEPER",
      `${source} at ${earlier.depth}${earlier.course === null ? "" : ` in ${earlier.course}`}. This lesson takes the idea to ${to}.`,
      "Do not refer to a previous lesson or assume the learner saw any particular example. Briefly recall the idea, then teach and practise what the new depth adds.",
    ];
  }
  return [
    "THIS LESSON GOES DEEPER",
    `The user has finished a lesson on this note already, at the depth ${earlier.depth}${earlier.course === null ? "" : `, written for ${earlier.course}`}. This lesson takes the idea to ${to}.`,
    "Do not teach it again from the start. Recall the core idea in a sentence or two, then teach what the deeper level adds: what the user must now be able to explain or do that the earlier lesson did not ask. Use new examples, not the earlier lesson's, and set the practice questions at the deeper level.",
    "The earlier lesson, as the user saw it:",
    "",
    earlier.text.trim(),
  ];
}

export function lessonPrompt(ctx: LessonContext, learner: LessonLearner): string {
  const prerequisites = ctx.concept.prerequisites.flatMap((id) => {
    const note = ctx.notes.get(id);
    return note === undefined ? [] : [note];
  });
  const parts = [`Write the lesson on one concept: "${ctx.concept.title}".`, "", noteSection(ctx.concept, "THE CONCEPT TO TEACH")];
  for (const note of prerequisites) parts.push("", noteSection(note, "A NOTE IT BUILDS ON (do not re-teach it)"));
  const missing = ctx.concept.prerequisites.filter((id) => !ctx.notes.has(id));
  if (missing.length > 0) parts.push("", `Prerequisites with no note you can use yet: ${missing.join(", ")}. Do not rely on them.`);
  if (ctx.lens !== undefined) parts.push("", ...lensSection(ctx.lens));
  if (ctx.earlier !== undefined) parts.push("", ...earlierSection(ctx.earlier, ctx.lens));
  parts.push(
    "",
    "ABOUT THE USER",
    learner.aboutMe.trim() === "" ? "About me: the user has not written it yet." : `About me (the user's words): ${learner.aboutMe.trim()}`,
    learner.goal.trim() === "" ? "Goals: the user has not set any yet, so leave goalLine empty." : `Goals (the user's words, in their order):
${learner.goal.trim()}`,
    "",
    figuresSection(ctx.figures ?? NO_FIGURES, "lesson", "FIGURES"),
    "",
    "Cite a claim by its note id and claim id, as in the anchors. Give the finished lesson by calling write_lesson once.",
  );
  return parts.join("\n");
}

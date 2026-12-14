// The Teacher's request for one lesson: what the app hands it (the standing instructions
// are in skill.ts). Code builds this, so the Teacher sees only what M33.2 allows: each
// note with its unusable claims taken out.
import { teacherText, usableClaimIds } from "../../shared/claims.ts";
import type { LessonLearner } from "./learner-context.ts";
import type { LessonContext, LessonLens, NoteContext } from "./lesson-shape.ts";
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

/** The course the lesson is written for: its name, the depth and why, and why the idea matters there (SN-3). */
function lensSection(lens: LessonLens): string[] {
  return [
    "THE COURSE THIS LESSON IS FOR",
    `Course: ${lens.course}. Depth in this course: ${lens.depth}. ${lens.depthReason.trim()}`,
    lens.whyHere === null
      ? "Why the idea matters in this course: no line was written for this course, so work from the goals below."
      : `Why the idea matters in this course (the course's own line; frame the lesson by it): ${lens.whyHere}`,
    "The note is written in a general form. Teach what the note says; use this course to choose the setting, the examples and what to stress.",
    ...(lens.otherCourses.length === 0 ? [] : [`The same note is part of these courses too: ${lens.otherCourses.join(", ")}. Do not make the lesson fit only this one.`]),
  ];
}

export function lessonPrompt(ctx: LessonContext, learner: LessonLearner): string {
  const prerequisites = ctx.concept.prerequisites.flatMap((id) => {
    const note = ctx.notes.get(id);
    return note === undefined ? [] : [note];
  });
  const parts = [`Write the lesson on one concept: "${ctx.concept.title}".`, "", noteSection(ctx.concept, "THE CONCEPT TO TEACH")];
  for (const note of prerequisites) parts.push("", noteSection(note, "A NOTE IT BUILDS ON (the user studies this first; do not re-teach it)"));
  const missing = ctx.concept.prerequisites.filter((id) => !ctx.notes.has(id));
  if (missing.length > 0) parts.push("", `Prerequisites with no note you can use yet: ${missing.join(", ")}. Do not rely on them.`);
  if (ctx.lens !== undefined) parts.push("", ...lensSection(ctx.lens));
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

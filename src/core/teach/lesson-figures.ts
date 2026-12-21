// A lesson's figures (the user, 2026-12-13): where in a lesson a figure's line may stand, and the lesson as the figure writer
// reads it. The Teacher asks for a figure as every writer does (figures/asks.ts); the lesson is kept first and its figures
// are drawn afterwards, so a lesson can be read while a figure is missing.
import { exampleSections, stepNumbers, type Lesson } from "../../shared/lesson.ts";
import { textsIn, type NoFigureField } from "../figures/asks.ts";
import type { TeacherLesson } from "./lesson-shape.ts";

/**
 * The pieces of a lesson where a figure's line may stand (a text block's text, a step or case line's text, a reveal's prompt and
 * answer, a question's stem), in the lesson's order, and the pieces where it may not.
 */
export function lessonFigurePlaces(blocks: TeacherLesson["blocks"]): { parts: string[]; elsewhere: NoFigureField[] } {
  const parts: string[] = [];
  const elsewhere: NoFigureField[] = [];
  const no = (where: string, ...texts: (string | undefined)[]): void => {
    for (const text of texts) if (text !== undefined) elsewhere.push({ where, text });
  };
  for (const b of blocks) {
    if (b.kind === "heading") no("a heading", b.text);
    else if (b.kind === "text") {
      parts.push(b.text);
      no("a title", b.title);
    } else if (b.kind === "example") {
      no("a title", b.title);
      for (const { name, lines } of exampleSections(b)) {
        no("a case name", name);
        for (const s of lines) {
          parts.push(s.text);
          no("a title", s.title);
        }
      }
    } else if (b.kind === "reveal") parts.push(b.prompt, b.answer.text);
    else if (b.kind === "question") {
      parts.push(b.stem);
      no("a question's options, feedback or explanation", b.explanation, ...textsIn(b.answer));
    }
  }
  return { parts, elsewhere };
}

/** What the figure writer is told about a lesson's text. */
export const LESSON_FIGURE_ABOUT =
  'This text is a lesson, shown to the learner piece by piece. At "Predict first" and at "Practice question" the learner answers before seeing the line "Shown after the learner answers" and what follows it, so a figure placed in one never shows its answer.';

/** A lesson as the figure writer reads it: every piece in order, each figure's line where it stands. */
export function lessonFigureText(lesson: Lesson): string {
  const out: string[] = [`What the learner will be able to do: ${lesson.win}`];
  for (const b of lesson.blocks) {
    if (b.kind === "heading") out.push(`${b.level === 2 ? "###" : "##"} ${b.text}`);
    else if (b.kind === "text") out.push(b.text);
    else if (b.kind === "example") {
      out.push(`Worked example: ${b.title}`);
      for (const { name, lines } of exampleSections(b)) {
        if (name !== undefined) out.push(`Case: ${name}`);
        const numbers = stepNumbers(lines);
        lines.forEach((s, i) => {
          if (numbers[i] !== null) out.push(`Step ${numbers[i]}${s.title === undefined ? "" : ` (${s.title})`}:`);
          out.push(s.text);
        });
      }
    } else if (b.kind === "reveal") out.push(`Predict first:\n\n${b.prompt}`, `Shown after the learner answers:\n\n${b.answer.text}`);
    else if (b.kind === "question") out.push(`Practice question:\n\n${b.question.stem}`, `Shown after the learner answers:\n\n${b.question.explanation}`);
  }
  return out.join("\n\n");
}

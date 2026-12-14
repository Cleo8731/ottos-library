// A lesson's words as plain text, so a later Teacher call can read how a concept was taught before (an earlier re-teach,
// RD-39, M21.3), without its figures. Practice questions show their stem only; the answer keys are the Teacher's own work and are not repeated.
import { withoutFigures } from "../../shared/figures.ts";
import { TEXT_ROLE_LABELS, type Lesson, type LessonBlock } from "../../shared/lesson.ts";

export function lessonAsText(lesson: Lesson): string {
  const lines: string[] = [`Win: ${lesson.win}`, `Taught with: ${lesson.taught}`];
  const block = (b: LessonBlock): void => {
    if (b.kind === "heading") lines.push(`${b.level === 2 ? "###" : "##"} ${b.text}`);
    else if (b.kind === "text") lines.push(`${b.role === undefined ? "" : `[${TEXT_ROLE_LABELS[b.role]}] `}${b.text}`);
    else if (b.kind === "example") lines.push(`Example, ${b.title}:`, ...b.steps.map((s, i) => `${i + 1}. ${s.text}`));
    else if (b.kind === "reveal") lines.push(`Predict first: ${b.prompt} Answer: ${b.answer.text}`);
    else if (b.kind === "question") lines.push(`Practice question: ${b.question.stem}`);
  };
  lesson.blocks.forEach(block);
  // A figure's line is left out: the reader of this text cannot see the drawing.
  return lines.map(withoutFigures).join("\n");
}

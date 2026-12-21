// A lesson's words as plain text, so a later Teacher call can read how a concept was taught before (an earlier re-teach,
// RD-39, M21.3), without its figures. Practice questions show their stem only; the answer keys are the Teacher's own work and are not repeated.
import { withoutFigures } from "../../shared/figures.ts";
import { TEXT_ROLE_LABELS, exampleSections, stepNumbers, type Lesson, type LessonBlock } from "../../shared/lesson.ts";

export function lessonAsText(lesson: Lesson): string {
  const lines: string[] = [`Win: ${lesson.win}`, `Taught with: ${lesson.taught}`];
  const block = (b: LessonBlock): void => {
    if (b.kind === "heading") lines.push(`${b.level === 2 ? "###" : "##"} ${b.text}`);
    else if (b.kind === "text") lines.push(`${b.role === undefined ? "" : `[${TEXT_ROLE_LABELS[b.role]}] `}${b.text}`);
    else if (b.kind === "example") {
      lines.push(`Example, ${b.title}:`);
      for (const section of exampleSections(b)) {
        if (section.name !== undefined) lines.push(`Case: ${section.name}`);
        const numbers = stepNumbers(section.lines);
        section.lines.forEach((s, i) => {
          const number = numbers[i] === null ? "" : `${numbers[i]}. `;
          lines.push(`${number}${s.title === undefined ? "" : `${s.title}: `}${s.text}`);
        });
      }
    } else if (b.kind === "reveal") lines.push(`Predict first: ${b.prompt} Answer: ${b.answer.text}`);
    else if (b.kind === "question") lines.push(`Practice question: ${b.question.stem}`);
  };
  lesson.blocks.forEach(block);
  // A figure's line is left out: the reader of this text cannot see the drawing.
  return lines.map(withoutFigures).join("\n");
}

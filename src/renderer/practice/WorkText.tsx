// What the learner typed and handed in, drawn as it was handed in, in the same reading text as the reference beside it: words keep every
// line break and space as typed, with only their formulas (between $ signs) drawn, so a money $ or a * stays what it was; code is a code
// block with its language's colours, as the reference's code is. The judge's reading of handwritten pages is drawn the same way as typed
// words: its maths, which the judge writes in LaTeX between $ signs, is drawn, and every other character stays as the judge wrote it, so a
// numbered step or a > is never made a list or a quotation and a misread is easy to spot.
import type { ReactElement } from "react";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { FormulaText } from "./FormulaText.tsx";

interface Props {
  text: string;
  as: "text" | "code";
  /** The code's language, for its colours; null when it is not known. */
  language?: string | null;
}

/** A fence longer than any run of backticks in the code, so the code cannot end its own block. */
function fenceFor(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  return "`".repeat(Math.max(3, longest + 1));
}

export function WorkText({ text, as, language = null }: Props): ReactElement {
  if (as === "code") {
    const fence = fenceFor(text);
    return <LessonMarkdown text={`${fence}${language ?? ""}\n${text}\n${fence}`} />;
  }
  return (
    <div className="lesson-prose work-typed">
      <FormulaText text={text} />
    </div>
  );
}

// A question the user met before, as the question writer reads it (RD-24): the question, how it
// was answered, and what the user gave on a miss. The same function describes a lesson's practice
// questions now and Review answers once the quiz records them.
import { gradeResponse, type Question, type Response } from "../../shared/lesson.ts";
import { givenInWords, keyInWords } from "../../shared/question-words.ts";
import type { PastGrade, PastQuestion } from "../../shared/review.ts";
import { withoutFigures } from "../../shared/figures.ts";

/** A question with the user's response (when there is one) and the day, as the writer reads it. */
export function describePastQuestion(question: Question, response: Response | undefined, day: string): PastQuestion {
  let grade: PastGrade = "wrong";
  if (response !== undefined) {
    const graded = gradeResponse(question, response);
    grade = graded.idk ? "idk" : graded.correct ? "right" : "wrong";
  }
  const body = question.body;
  return {
    day,
    format: body.format,
    kind: question.kind ?? null,
    grade,
    stem: withoutFigures(question.stem),
    key: keyInWords(question),
    options:
      body.format === "pick"
        ? body.options.map((o) => ({ text: o.text, right: o.right, ...(o.lure === undefined ? {} : { lure: o.lure }), ...(o.error === undefined ? {} : { error: o.error }) }))
        : [],
    given: grade === "wrong" && response !== undefined ? givenInWords(question, response) : null,
  };
}

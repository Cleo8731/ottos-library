// A question's key and a user's response in plain words, for the question writer's history (RD-24) and the review
// screen's folded rows. Nothing here touches the disk.
import type { Question, Response } from "./lesson.ts";
import { withoutFigures } from "./figures.ts";

/** Items joined into one line: "A; B". A sentence's closing full stop is dropped, so the line never reads "A.; B". */
function listed(texts: readonly string[]): string {
  return texts.map((t) => t.replace(/\.\s*$/, "")).join("; ");
}

/** Whether a question's own wording already says that more than one item may be right, so the form does not say it again. */
export function stemSaysChooseAll(stem: string): boolean {
  return /all that apply/i.test(withoutFigures(stem));
}

/** The key of a question, in words. */
export function keyInWords(question: Question): string {
  const body = question.body;
  switch (body.format) {
    case "pick":
      return body.options.find((o) => o.right)?.text ?? "";
    case "select_all":
      return listed(body.items.filter((i) => i.in).map((i) => i.text));
    case "order":
      return body.key.map((id) => body.pieces.find((p) => p.id === id)?.text ?? id).join(" -> ");
    case "match":
      return body.left.map((l) => `${l.text} = ${body.right.find((r) => r.id === body.key[l.id])?.text ?? ""}`).join("; ");
  }
}

/** What the user gave, in words; null when the response does not fit the question. */
export function givenInWords(question: Question, response: Response): string | null {
  const body = question.body;
  if (body.format === "pick" && response.kind === "pick") return body.options.find((o) => o.id === response.choice)?.text ?? null;
  if (body.format === "select_all" && response.kind === "select_all") {
    const chosen = body.items.filter((i) => response.chosen.includes(i.id)).map((i) => i.text);
    return chosen.length === 0 ? "nothing chosen" : listed(chosen);
  }
  if (body.format === "order" && response.kind === "order") return response.order.map((id) => body.pieces.find((p) => p.id === id)?.text ?? id).join(" -> ");
  if (body.format === "match" && response.kind === "match") {
    return body.left.map((l) => `${l.text} = ${body.right.find((r) => r.id === response.pairs[l.id])?.text ?? "(nothing)"}`).join("; ");
  }
  return null;
}

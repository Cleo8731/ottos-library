// What each picture sent with a request is called where the model reads it (stage E of "Answers that fit the problem", docs/later.md;
// the answer-tools consult, 2026-12-18, found that the labels the app gives pictures never reached the model, so a judge could tell the
// learner's handwritten pages from the problem's figure only by their place). The pictures are numbered across the request, so a prompt
// may speak of "the handwritten pages" and the model knows which pictures they are. Claude gets each name just before its pictures
// (claude-call.ts); Codex and Gemini get the pictures apart from the text, so they get a list of the names at the head of the request
// (tool-call.ts).

/** One attachment as it is named: what it holds and how many pictures the model gets of it (none for a PDF Claude reads as itself). */
export interface Attached {
  kind: "pdf" | "images";
  label: string;
  pictures: number;
}

/** An attachment's name, its pictures counted from `first`: "Picture 1: the page that shows the problem's figure", "Pictures 2 to 4: …", "A PDF: …". */
export function attachedName(a: Attached, first: number): string {
  if (a.pictures === 0) return `A PDF: ${a.label}`;
  const which = a.pictures === 1 ? `Picture ${first}` : `Pictures ${first} to ${first + a.pictures - 1}`;
  return `${which}: ${a.label}${a.kind === "pdf" ? " (a picture of each page)" : ""}`;
}

/** The list of names a request starts with where the pictures come apart from its text; empty when it has no pictures. */
export function pictureIndex(list: readonly Attached[]): string {
  const lines: string[] = [];
  let next = 1;
  for (const a of list) {
    if (a.pictures === 0) continue;
    lines.push(`- ${attachedName(a, next)}`);
    next += a.pictures;
  }
  return lines.length === 0 ? "" : `The pictures attached to this request, in their order:\n${lines.join("\n")}`;
}

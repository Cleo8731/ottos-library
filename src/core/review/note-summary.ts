// A short summary of a linked note (RD-24, RD-56): its title, its main statement and its traps
// line. Every note has the same shape (the note writer's instructions, src/core/librarian/writer.ts):
// a first paragraph with the main statement, then labelled parts, one of them "**Traps.**" with the
// common mistakes as a list. The text is read the way the Teacher reads it, with unusable claims
// taken out and the anchors removed, so a summary never carries a disputed claim.
import { teacherText } from "../../shared/claims.ts";
import type { LinkedSummary, WriterNote } from "../../shared/review.ts";

const HEADING = /^#{1,6}\s/;
/** A part's label at the start of a paragraph, such as "**Example.**" or "**Traps.**". */
const LABEL = /^\*\*[^*]+\*\*/;
const TRAPS = /^(?:\*\*\s*traps?\b|#{1,6}\s*traps?\b)/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

/** The note's own text as paragraphs: blank lines split them, anchors and unusable claims are gone. */
function paragraphs(note: WriterNote): string[] {
  return teacherText(note.body, note.claims.claims)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

export function noteSummary(note: WriterNote): LinkedSummary {
  const parts = paragraphs(note);
  const mainStatement = parts.find((p) => !HEADING.test(p) && !LABEL.test(p)) ?? "";
  const at = parts.findIndex((p) => TRAPS.test(p));
  let traps: string | null = null;
  if (at >= 0) {
    const kept = [parts[at] as string];
    // The traps may go on in following paragraphs of list items, up to the next labelled part or heading.
    for (const p of parts.slice(at + 1)) {
      if (HEADING.test(p) || LABEL.test(p) || !LIST_ITEM.test(p)) break;
      kept.push(p);
    }
    traps = kept.join("\n\n");
  }
  return { id: note.id, title: note.title, mainStatement, traps };
}

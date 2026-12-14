// The visible marks that replace a note's claim anchors in the Library (M33). They are
// worked out here, from the claims file and the sources' short names, and never stored,
// so a mark can never disagree with the claims file.
import { claimSpans, usableClaimIds, type ClaimsFile } from "./claims.ts";
import type { ClaimMark } from "./courses.ts";

/** What the marks need to know about a saved source. */
export interface SourceName {
  short: string;
  kind: "yours" | "web" | "extract";
}

/** The mark that says what one claim rests on, whether or not the claim is in doubt. */
export function basisMark(c: ClaimsFile["claims"][number], sources: Readonly<Record<string, SourceName>>): ClaimMark {
  switch (c.basis.kind) {
    case "quote": {
      const source = sources[c.basis.source];
      const name = source === undefined ? c.basis.source : source.short;
      const where = c.basis.page === undefined ? "" : `, p. ${c.basis.page}`;
      return { id: c.id, text: source?.kind === "web" ? `(web: ${name}${where})` : `(${name}${where})`, tone: "source", source: c.basis.source };
    }
    case "computed":
      return { id: c.id, text: "(computed)", tone: "computed", source: null };
    case "reasoned":
      return { id: c.id, text: `(beyond the source, from ${c.basis.from.join(", ")})`, tone: "reasoned", source: null };
  }
}

/** The mark for every claim of a note, in the claims file's order. */
export function claimMarks(file: ClaimsFile, sources: Readonly<Record<string, SourceName>>): ClaimMark[] {
  const usable = usableClaimIds(file.claims);
  // A claim that rests on a disputed claim is as doubtful as that claim, and the Teacher leaves it out too.
  return file.claims.map((c): ClaimMark => (usable.has(c.id) ? basisMark(c, sources) : { id: c.id, text: "(disputed)", tone: "doubt", source: null }));
}

/**
 * Private-use characters that fence a claim's sentence in the text the reader gets. The
 * start fence carries the claim's id (`RUN_START id RUN_ID_END`), so the reader can set
 * the sentence apart from the writer's own words around it; Markdown leaves them alone.
 */
export const RUN_START = "";
export const RUN_ID_END = "";
export const RUN_END = "";

/** The marker text for a claim's start fence, such as "c3". */
const runStart = (id: string): string => `${RUN_START}${id}${RUN_ID_END}`;

/** The start of a list item or numbered item on a line: a claim's fence goes after it, so the list stays a list. */
const LIST_LEAD = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;

/** The marks that close bold, italic or struck text at a sentence's end, when a punctuation mark stands right before them. */
const CLOSING_AFTER_PUNCTUATION = /[^\s\p{L}\p{N}*_~]([*_~]+)$/u;

/**
 * The note's text for the reader: each claim's sentence fenced, with its anchor replaced
 * by a link whose text is the mark (the reader draws the link as a small superscript). An
 * anchor with no mark (a claims file that lost the claim) is dropped, and its sentence
 * counts as the writer's own.
 */
export function withClaimRuns(body: string, marks: readonly ClaimMark[]): string {
  const byId = new Map(marks.map((m) => [m.id, m]));
  const escape = (s: string): string => s.replace(/[\[\]]/g, "\$&");
  let out = "";
  let at = 0;
  for (const span of claimSpans(body)) {
    const mark = byId.get(span.id);
    // The claim's sentence, past a list marker when the sentence begins the line.
    let start = span.start;
    if (start === 0 || body[start - 1] === "\n") start += LIST_LEAD.exec(body.slice(start, span.anchorStart))?.[0].length ?? 0;
    if (mark === undefined) {
      out += body.slice(at, span.anchorStart);
    } else {
      // Markdown closes bold or italic text only where the closing marks stand against a word, a space or punctuation. Where
      // the sentence ends "word.**", the end fence after the marks would leave them as two plain asterisks, so there the
      // fence goes before them: the sentence then ends inside the bold text, which the reader handles (claim-runs.ts).
      const sentence = body.slice(start, span.anchorStart);
      const closing = CLOSING_AFTER_PUNCTUATION.exec(sentence)?.[1] ?? "";
      out += `${body.slice(at, start)}${runStart(span.id)}${sentence.slice(0, sentence.length - closing.length)}${RUN_END}${closing}[${escape(mark.text)}](#claim-${span.id})`;
    }
    at = span.end;
  }
  return out + body.slice(at);
}

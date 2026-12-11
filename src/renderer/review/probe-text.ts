// A conversation turn's explanation, made ready to draw. The Teacher writes plain text with citation marks such as [1]; once
// the turn is finished each mark that the Teacher listed becomes a link with the address "#cite-1", which the lesson's text
// component draws as the pop-up number (LessonMarkdown's `mark`). Marks inside code are left as they are.
import { MARK } from "../../shared/probe.ts";
import type { ProbeTurnView } from "../../shared/probe.ts";
import { buildCiteIndex, citesOf, type Cite } from "../learn/citations.ts";

/** Code that must not be touched: a fenced block, or a span between backticks. */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;

/** The text with each mark in `known` written as a link to "#cite-n"; a mark the Teacher did not list stays as plain text. */
export function linkMarks(text: string, known: ReadonlySet<number>): string {
  return text
    .split(CODE)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(MARK, (all, n: string) => (known.has(Number(n)) ? `[${n}](#cite-${n})` : all))))
    .join("");
}

/**
 * A list of names as a page's title: one name as it is, two joined by "and", and from three on the first name and how many more
 * ("Binary search and 2 more"), so the title stays one or two lines. The page's opening sentence lists every name.
 */
export function namesInShort(names: readonly string[]): string {
  const [first, second] = names;
  if (first === undefined) return "";
  if (second === undefined) return first;
  return names.length === 2 ? `${first} and ${second}` : `${first} and ${names.length - 1} more`;
}

/** What a finished turn needs to draw its explanation: the text with its links, and the pop-up marks by number. */
export function explanationOf(turn: ProbeTurnView): { text: string; cites: ReadonlyMap<number, Cite[]> } {
  const index = buildCiteIndex({
    blocks: turn.marks.map((m) => ({ kind: "text" as const, text: "", source: { type: "note" as const, refs: [m.ref] } })),
    citations: turn.citations,
    noteTitles: turn.noteTitles,
  });
  const cites = new Map(turn.marks.map((m) => [m.n, citesOf({ note: m.ref.note, claim: m.ref.claim }, index)] as const));
  return { text: linkMarks(turn.explanation, new Set(cites.keys())), cites };
}

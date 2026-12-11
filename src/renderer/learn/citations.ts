// How a lesson names where its lines come from, Wikipedia style: a small number after the
// text it backs ([1], [2]). The number belongs to a source, not to a claim, and goes by the
// order the sources first appear in the whole lesson, so a source keeps its number as the
// page grows block by block. These are plain functions; Cites.tsx draws them.
//
// What gets a number: a saved source (every claim quoted from it shares its number), and a
// note cited by its own words or by claims reasoned from its other claims ("Your note: ...").
// What does not: a computation shows [calc] and the Teacher's own knowledge shows [?].
import { citationKey, type Citation, type ClaimRef, type Lesson, type LessonBlock, type LessonSource } from "../../shared/lesson.ts";

type Citations = Record<string, Citation>;

/** One entry of the lesson's Sources list. */
export interface NumberedSource {
  n: number;
  /** What the source is called: a saved source's title, or "Your note: <title>". */
  title: string;
  /** For a note: how it is used, shown after the title in the list. */
  detail?: string;
}

/** Everything the blocks need to draw their numbers: the kept citations and the numbering. */
export interface CiteIndex {
  citations: Citations;
  noteTitles: Record<string, string>;
  /** The number of each source, by the key `sourceKey` gives. */
  numbers: ReadonlyMap<string, number>;
  /** The numbered sources, in number order. */
  sources: readonly NumberedSource[];
}

/** One mark after a line: what is printed, and what its pop-up shows. */
export interface Cite {
  /** Identifies the mark among the marks of one line. */
  key: string;
  /** What is printed inside the square brackets: a number, "calc" or "?". */
  label: string;
  /** The pop-up's heading, which names the source. */
  heading: string;
  /** The pop-up's body: saved passages and plain sentences, in order. */
  parts: CitePart[];
}

export type CitePart = { kind: "passage"; citation: Citation } | { kind: "text"; text: string };

/** The short name of a saved source, read from a claim's mark such as "(web: Khan Academy, p. 4)". */
function shortNameOf(citation: Citation): string {
  const short = citation.mark
    .replace(/^\(/, "")
    .replace(/\)$/, "")
    .replace(/^web: /, "")
    .replace(/, p\. \d+$/, "");
  return short === "" ? (citation.quote?.sourceId ?? citation.ref.note) : short;
}

/** The numbered source a claim rests on, or null when it has none (a claim the note itself worked out). */
function sourceKey(citation: Citation): string | null {
  if (citation.basis === "quote") return `source:${citation.quote?.sourceId ?? citationKey(citation.ref)}`;
  if (citation.basis === "reasoned") return `note:${citation.ref.note}`;
  return null;
}

const noteKey = (noteId: string): string => `note:${noteId}`;

function noteTitleOf(noteId: string, titles: Record<string, string>): string {
  return `Your note: ${titles[noteId] ?? noteId}`;
}

/** Every line's source in the lesson, in the order the lesson reads. */
function sourcesInOrder(blocks: readonly LessonBlock[]): (LessonSource | ClaimRef)[] {
  const out: (LessonSource | ClaimRef)[] = [];
  for (const b of blocks) {
    if (b.kind === "text") out.push(b.source);
    else if (b.kind === "example") b.steps.forEach((s) => out.push(s.source));
    else if (b.kind === "reveal") out.push(b.answer.source);
    else if (b.kind === "question") out.push(b.question.source);
    else if (b.kind === "excerpt") out.push(b.ref);
  }
  return out;
}

/** Numbers the lesson's sources by first appearance, over the whole lesson (not only the part shown so far). */
export function buildCiteIndex(lesson: Pick<Lesson, "blocks" | "citations" | "noteTitles">): CiteIndex {
  const citations = lesson.citations;
  const noteTitles = lesson.noteTitles ?? {};
  const numbers = new Map<string, number>();
  const sources: NumberedSource[] = [];
  const add = (key: string, title: string, detail?: string): void => {
    if (numbers.has(key)) return;
    numbers.set(key, sources.length + 1);
    sources.push({ n: sources.length + 1, title, ...(detail === undefined ? {} : { detail }) });
  };
  const addClaim = (ref: ClaimRef): void => {
    const citation = citations[citationKey(ref)];
    const key = citation === undefined ? null : sourceKey(citation);
    if (citation === undefined || key === null) return;
    if (citation.basis === "quote") add(key, citation.quote?.sourceTitle ?? shortNameOf(citation));
    else add(key, noteTitleOf(citation.ref.note, { ...noteTitles, [citation.ref.note]: citation.noteTitle }), "claims reasoned from the note's other claims");
  };
  for (const source of sourcesInOrder(lesson.blocks)) {
    if ("type" in source) {
      if (source.type === "note") source.refs.forEach(addClaim);
      else if (source.type === "note-text") add(noteKey(source.note), noteTitleOf(source.note, noteTitles), "the note's own words");
    } else addClaim(source);
  }
  return { citations, noteTitles, numbers, sources };
}

/** The marks after a line with this source, one for each source it rests on. */
export function citesOf(source: LessonSource | ClaimRef, index: CiteIndex): Cite[] {
  const cites: Cite[] = [];
  /** A mark that gathers every claim that shares it, so a line cites each source once. */
  const gather = (key: string, make: () => Omit<Cite, "key" | "parts">, part: CitePart): void => {
    const same = cites.find((c) => c.key === key);
    if (same === undefined) cites.push({ key, ...make(), parts: [part] });
    else same.parts.push(part);
  };
  const claim = (ref: ClaimRef): void => {
    const citation = index.citations[citationKey(ref)];
    if (citation === undefined) {
      gather(`lost:${citationKey(ref)}`, () => ({ label: `${ref.note} ${ref.claim}`, heading: "Source not kept" }), { kind: "text", text: `This lesson did not keep the passage for claim ${ref.claim} of note ${ref.note}.` });
      return;
    }
    const key = sourceKey(citation);
    if (key === null) {
      gather("calc:note", () => ({ label: "calc", heading: "Worked out in your note" }), { kind: "text", text: `Worked out in the note "${citation.noteTitle}": ${citation.detail ?? citation.claimText}` });
      return;
    }
    const n = index.numbers.get(key);
    const entry = n === undefined ? undefined : index.sources[n - 1];
    const label = n === undefined ? "•" : String(n);
    const heading = `[${label}] ${entry?.title ?? shortNameOf(citation)}`;
    if (citation.basis === "quote") gather(key, () => ({ label, heading }), { kind: "passage", citation });
    else gather(key, () => ({ label, heading }), { kind: "text", text: `Follows from claims ${(citation.from ?? []).join(", ")} of the note "${citation.noteTitle}".` });
  };

  if (!("type" in source)) {
    claim(source);
  } else if (source.type === "beyond") {
    cites.push({ key: "beyond", label: "?", heading: "Beyond your notes", parts: [{ kind: "text", text: "From the Teacher's own knowledge, not from your notes." }] });
  } else if (source.type === "computed") {
    // A working that a run of code confirmed says so; lines saved before the flag existed have none and read as before.
    cites.push({ key: "calc", label: "calc", heading: source.checked === true ? "Worked out · checked by running code" : "Worked out in this lesson", parts: [{ kind: "text", text: source.how }] });
  } else if (source.type === "note-text") {
    const n = index.numbers.get(noteKey(source.note));
    const label = n === undefined ? "•" : String(n);
    cites.push({
      key: noteKey(source.note),
      label,
      heading: `[${label}] ${noteTitleOf(source.note, index.noteTitles)}`,
      parts: [{ kind: "text", text: "The note's own words. No saved source stands behind them." }],
    });
  } else {
    source.refs.forEach(claim);
  }
  return cites;
}

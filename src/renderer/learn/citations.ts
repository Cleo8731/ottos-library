// How a lesson names where its lines come from, Wikipedia style: a small number after the
// text it backs ([1], [2]). The number belongs to a source, not to a claim, and goes by the
// order the sources first appear in the whole lesson, so a source keeps its number as the
// page grows block by block. These are plain functions; Cites.tsx draws the marks and the
// evidence panel (src/renderer/evidence/) draws what a mark opens.
//
// What gets a number: a saved source (every claim quoted from it shares its number), and a
// note cited by its own words or by claims reasoned from its other claims ("Your note: ...").
// What does not: a computation shows [calc] and the lesson writer's own knowledge shows [writer]. ("?" after a sentence is a note's mark
// for a statement that sources disagree about, library/NoteMarkdown.tsx.)
//
// A mark carries its evidence as data (the kept citations, the note's words, the working), never
// as words made up for it, so the panel draws each kind the way it should look.
import type { SourceKind } from "../../shared/notes.ts";
import { citationKey, exampleLines, type Citation, type ClaimRef, type Lesson, type LessonBlock, type LessonSource } from "../../shared/lesson.ts";

type Citations = Record<string, Citation>;

/**
 * Where a source opens: a saved source (its web page when it has one, else its row in Materials) or a note. A lesson written
 * before sources kept their address has none; the window asks the main process for it (source-facts.ts).
 */
export type SourceLink = { kind: "source"; sourceId: string; noteId: string; url?: string; sourceKind?: SourceKind } | { kind: "note"; noteId: string };

/** One entry of the lesson's Sources list. */
export interface NumberedSource {
  n: number;
  /** What the source is called: a saved source's title, or "Your note: <title>". */
  title: string;
  /** The site or short name the Library calls the source by, when it is not already the title ("Khan Academy"). */
  site?: string;
  link: SourceLink;
  /** The pages of a saved file that the lesson's claims name, in order. */
  pages: number[];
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

/** One mark after a line: what is printed, and the evidence it opens. */
export interface Cite {
  /** Identifies the mark among the marks of one line. */
  key: string;
  /** What is printed inside the square brackets: a number, "calc" or "writer". */
  label: string;
  /** What the mark names: a source's title, "Your note: …", "Worked out in this lesson" or "Beyond your notes". */
  title: string;
  /** For a numbered source, its entry in the Sources list. */
  source?: NumberedSource;
  /** What the panel shows, in order. */
  parts: CitePart[];
}

export type CitePart =
  /** A claim quoted from a saved source; the panel shows every quote of one mark as few passages as their text allows. */
  | { kind: "quote"; key: string; citation: Citation }
  /**
   * A claim the note reasoned from its other claims, with the sentences it follows from: as the lesson kept them, or for an older
   * lesson the sentences of the same claims kept elsewhere in it; null when neither is there.
   */
  | { kind: "reasoned"; citation: Citation; premises: string[] | null }
  /** A note's own unmarked words, as the lesson kept them; null for a lesson written before they were kept. */
  | { kind: "note-text"; noteId: string; noteTitle: string; words: string | null }
  /** Worked out: in the lesson (`how`), or in the note, which is then named. `checked` only when a run of code confirmed it. */
  | { kind: "calc"; how: string; checked: boolean; note?: { id: string; title: string } }
  | { kind: "beyond" }
  /** A claim whose citation the lesson did not keep. */
  | { kind: "lost" };

/** The short name of a saved source, read from a claim's mark such as "(web: Khan Academy, p. 4)". */
function shortNameOf(citation: Citation): string {
  const short = citation.mark
    .replace(/^\(/, "")
    .replace(/\)$/, "")
    .replace(/^web: /, "")
    .replace(/, p\. \d+$/, "");
  return short === "" ? (citation.quote?.sourceTitle ?? "A saved source") : short;
}

/** The numbered source a claim rests on, or null when it has none (a claim the note itself worked out). */
function sourceKey(citation: Citation): string | null {
  if (citation.basis === "quote") return `source:${citation.quote?.sourceId ?? citationKey(citation.ref)}`;
  if (citation.basis === "reasoned") return `note:${citation.ref.note}`;
  return null;
}

const noteKey = (noteId: string): string => `note:${noteId}`;

const noteTitleOf = (noteId: string, titles: Record<string, string>): string => `Your note: ${titles[noteId] ?? noteId}`;

/** Every line's source in the lesson, in the order the lesson reads. */
function sourcesInOrder(blocks: readonly LessonBlock[]): (LessonSource | ClaimRef)[] {
  const out: (LessonSource | ClaimRef)[] = [];
  for (const b of blocks) {
    if (b.kind === "text") out.push(b.source);
    else if (b.kind === "example") exampleLines(b).forEach((s) => out.push(s.source));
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
  const add = (key: string, entry: Omit<NumberedSource, "n" | "pages">, page?: number): void => {
    const known = numbers.get(key);
    const at = known === undefined ? undefined : sources[known - 1];
    if (at === undefined) {
      numbers.set(key, sources.length + 1);
      sources.push({ n: sources.length + 1, ...entry, pages: page === undefined ? [] : [page] });
    } else if (page !== undefined && !at.pages.includes(page)) at.pages = [...at.pages, page].sort((a, b) => a - b);
  };
  const addClaim = (ref: ClaimRef): void => {
    const citation = citations[citationKey(ref)];
    const key = citation === undefined ? null : sourceKey(citation);
    if (citation === undefined || key === null) return;
    const quote = citation.quote;
    if (citation.basis === "quote" && quote !== undefined) {
      const title = quote.sourceTitle ?? shortNameOf(citation);
      const short = shortNameOf(citation);
      const link: SourceLink = { kind: "source", sourceId: quote.sourceId, noteId: ref.note, ...(quote.url === undefined ? {} : { url: quote.url }), ...(quote.kind === undefined ? {} : { sourceKind: quote.kind }) };
      add(key, { title, ...(short === title ? {} : { site: short }), link }, quote.page);
    } else add(key, { title: noteTitleOf(citation.ref.note, { ...noteTitles, [citation.ref.note]: citation.noteTitle }), link: { kind: "note", noteId: citation.ref.note } });
  };
  for (const source of sourcesInOrder(lesson.blocks)) {
    if ("type" in source) {
      if (source.type === "note") source.refs.forEach(addClaim);
      else if (source.type === "note-text") add(noteKey(source.note), { title: noteTitleOf(source.note, noteTitles), link: { kind: "note", noteId: source.note } });
    } else addClaim(source);
  }
  return { citations, noteTitles, numbers, sources };
}

/** The sentences a reasoned claim follows from: as kept with it, or the same claims' sentences kept elsewhere in the lesson. */
function premisesOf(citation: Citation, citations: Citations): string[] | null {
  if (citation.premises !== undefined) return citation.premises.length > 0 ? citation.premises.map((p) => p.sentence) : null;
  const from = citation.from ?? [];
  const kept = from.map((id) => citations[citationKey({ note: citation.ref.note, claim: id })]?.claimText ?? "");
  return from.length > 0 && kept.every((s) => s !== "") ? kept : null;
}

/** The marks after a line with this source, one for each source it rests on. */
export function citesOf(source: LessonSource | ClaimRef, index: CiteIndex): Cite[] {
  const cites: Cite[] = [];
  const seen = new Set<string>();
  /** A mark that gathers every claim that shares it, so a line cites each source once. */
  const gather = (key: string, make: () => Omit<Cite, "key" | "parts">, part: CitePart): void => {
    const same = cites.find((c) => c.key === key);
    if (same === undefined) cites.push({ key, ...make(), parts: [part] });
    else same.parts.push(part);
  };
  const numbered = (key: string): Pick<Cite, "label" | "source"> => {
    const n = index.numbers.get(key);
    const entry = n === undefined ? undefined : index.sources[n - 1];
    return { label: n === undefined ? "•" : String(n), ...(entry === undefined ? {} : { source: entry }) };
  };
  const claim = (ref: ClaimRef): void => {
    const ck = citationKey(ref);
    if (seen.has(ck)) return;
    seen.add(ck);
    const citation = index.citations[ck];
    if (citation === undefined) {
      gather("lost", () => ({ label: "•", title: "Source not kept" }), { kind: "lost" });
      return;
    }
    const key = sourceKey(citation);
    if (key === null) {
      const how = citation.detail ?? citation.claimText;
      gather("calc:note", () => ({ label: "calc", title: "Worked out in your note" }), { kind: "calc", how, checked: false, note: { id: citation.ref.note, title: citation.noteTitle } });
      return;
    }
    const mark = numbered(key);
    const title = mark.source?.title ?? (citation.basis === "quote" ? shortNameOf(citation) : `Your note: ${citation.noteTitle}`);
    if (citation.basis === "quote") gather(key, () => ({ ...mark, title }), { kind: "quote", key: ck, citation });
    else gather(key, () => ({ ...mark, title }), { kind: "reasoned", citation, premises: premisesOf(citation, index.citations) });
  };

  if (!("type" in source)) {
    claim(source);
  } else if (source.type === "beyond") {
    cites.push({ key: "beyond", label: "writer", title: "Beyond your notes", parts: [{ kind: "beyond" }] });
  } else if (source.type === "computed") {
    // A working that a run of code confirmed says so; lines saved before the flag existed have none and read as worked out only.
    cites.push({ key: "calc", label: "calc", title: "Worked out in this lesson", parts: [{ kind: "calc", how: source.how, checked: source.checked === true }] });
  } else if (source.type === "note-text") {
    const key = noteKey(source.note);
    const mark = numbered(key);
    const noteTitle = index.noteTitles[source.note] ?? source.note;
    cites.push({ key, ...mark, title: mark.source?.title ?? `Your note: ${noteTitle}`, parts: [{ kind: "note-text", noteId: source.note, noteTitle, words: source.words ?? null }] });
  } else {
    source.refs.forEach(claim);
  }
  return cites;
}

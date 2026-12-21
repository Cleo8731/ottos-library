// Plain word search over the saved text of a subject's sources (M31.2), and reading a
// saved text on from a place. A place is a character offset in the saved text; it is the
// same number a search result gives. A source from a PDF has pages (pdf.ts), and a
// passage says which page it starts on.
import { cleanText, copyKey } from "../../shared/locate-quote.ts";
import type { SourceKind } from "../../shared/notes.ts";
import { PAGE_BREAK, pageAt } from "./pdf.ts";
import type { SourceRecord, SourceStore } from "./store.ts";

export interface Passage {
  source: string;
  short: string;
  /** Where the passage starts in the source's saved text. */
  at: number;
  /** The page it starts on, for a source that has pages; otherwise null. */
  page: number | null;
  text: string;
}

/** The most passages one search returns. */
export const SEARCH_LIMIT = 8;
/** The most passages from one source, so a long page cannot crowd out the others. */
const PER_SOURCE_LIMIT = 4;
const CHUNK_TARGET = 450;
const CHUNK_MAX = 1100;

const STOP_WORDS = new Set(["the", "a", "an", "of", "and", "or", "to", "in", "is", "are", "it", "for", "on", "with", "as", "by", "at", "be", "this", "that", "how", "what", "why", "does", "do"]);

// Search is for discovery. Unlike a quote, a query need not have the original case or accents.
const tokens = (text: string): string[] => copyKey(text).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}_]+/gu) ?? [];

/** A stretch of the text for searching: paragraphs grouped to a readable size, each with its start. */
function chunksOf(text: string): { at: number; text: string }[] {
  const chunks: { at: number; text: string }[] = [];
  let start = -1;
  let end = 0;
  const close = (): void => {
    if (start >= 0) chunks.push({ at: start, text: text.slice(start, end) });
    start = -1;
  };
  for (const m of text.matchAll(/\f|[^\n\f]+(?:\n(?!\s*\n)[^\n\f]*)*/g)) {
    // One paragraph (lines up to a blank line), cut at spaces if it is very long.
    let from = m.index;
    const stop = m.index + m[0].length;
    // A passage never runs over a page break, so it has one page.
    if (m[0] === PAGE_BREAK) {
      close();
      continue;
    }
    while (stop - from > CHUNK_MAX) {
      close();
      const cut = text.lastIndexOf(" ", from + CHUNK_MAX);
      const at = cut > from + CHUNK_MAX / 2 ? cut : from + CHUNK_MAX;
      chunks.push({ at: from, text: text.slice(from, at) });
      from = at;
    }
    if (start >= 0 && stop - start > CHUNK_MAX) close();
    if (start < 0) start = from;
    end = stop;
    if (end - start >= CHUNK_TARGET) close();
  }
  close();
  return chunks;
}

/** The best passages of the subject's saved sources for the words of a query, best first. `allowed` leaves out the sources the reader may not read (materials/uses.ts). */
export function searchSources(store: SourceStore, subject: string, query: string, limit: number = SEARCH_LIMIT, only?: SourceKind, allowed?: (record: SourceRecord) => boolean): Passage[] {
  const queryWords = tokens(query);
  const all = [...new Set(queryWords)];
  const words = all.filter((w) => !STOP_WORDS.has(w));
  const terms = words.length > 0 ? words : all;
  if (terms.length === 0) return [];
  const phrase = queryWords.join(" ");
  const needed = Math.max(1, Math.ceil(terms.length / 2));

  const scored: { score: number; passage: Passage }[] = [];
  for (const record of store.forSubject(subject)) {
    if (only !== undefined && record.kind !== only) continue;
    if (allowed !== undefined && !allowed(record)) continue;
    const text = store.text(record.id);
    if (text === null) continue;
    for (const chunk of chunksOf(text)) {
      const lower = tokens(chunk.text).join(" ");
      const present = terms.filter((t) => lower.includes(t)).length;
      if (present < needed) continue;
      const bonus = phrase.length > 3 && lower.includes(phrase) ? 0.5 : 0;
      scored.push({ score: present / terms.length + bonus, passage: { source: record.id, short: record.short, at: chunk.at, page: pageAt(text, chunk.at), text: cleanText(chunk.text) } });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.passage.source.localeCompare(b.passage.source) || a.passage.at - b.passage.at);
  const taken = new Map<string, number>();
  const out: Passage[] = [];
  for (const { passage } of scored) {
    const n = taken.get(passage.source) ?? 0;
    if (n >= PER_SOURCE_LIMIT) continue;
    taken.set(passage.source, n + 1);
    out.push(passage);
    if (out.length >= limit) break;
  }
  return out;
}

export const READ_DEFAULT = 6000;
export const READ_MAX = 12000;

export interface ReadResult {
  text: string;
  from: number;
  /** Where to continue reading; equals the text's length at the end. */
  next: number;
  total: number;
  /** The first and last page the text read covers, for a source that has pages; otherwise null. */
  pages: { from: number; to: number } | null;
}

/** Keep this slice raw until the tool has applied picture and page offsets. */
export function readSource(store: SourceStore, id: string, from: number = 0, length: number = READ_DEFAULT): ReadResult | null {
  const text = store.text(id);
  if (text === null) return null;
  const start = Math.min(Math.max(0, Math.floor(from)), text.length);
  const end = Math.min(text.length, start + Math.min(Math.max(1, Math.floor(length)), READ_MAX));
  const first = pageAt(text, start);
  return { text: text.slice(start, end), from: start, next: end, total: text.length, pages: first === null ? null : { from: first, to: pageAt(text, Math.max(start, end - 1)) ?? first } };
}

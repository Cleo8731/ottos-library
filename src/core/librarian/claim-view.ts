// What the Library's note reader shows of a note's claims (M33, M36): the marks that
// replace the anchors, and, on a click, the quoted passage with some text around it from
// the saved source. Read from the claims file beside the note and the saved sources.
import { existsSync, readFileSync } from "node:fs";
import { claimsPath } from "../notes/paths.ts";
import type { NoteStore } from "../notes/store.ts";
import { locateQuoteOn } from "../sources/quote.ts";
import type { SourceStore } from "../sources/store.ts";
import { basisMark, claimMarks, type SourceName } from "../../shared/claim-marks.ts";
import { claimSpans, type Claim, type ClaimsFile } from "../../shared/claims.ts";
import { plainClaimSentence } from "../../shared/claim-sentence.ts";
import type { ClaimDetail, NoteClaimsView, NoteSourceInfo } from "../../shared/courses.ts";
import { isNoteId } from "../../shared/notes.ts";

/** How much text the reader shows on each side of a quoted passage. */
const READER_CONTEXT = 350;

/** The claim's sentence as written in the note, with anchors and the leading bold label removed. */
export function sentenceOf(body: string, id: string): string {
  const span = claimSpans(body).find((s) => s.id === id);
  if (span === undefined) return "";
  return plainClaimSentence(body.slice(span.start, span.anchorStart));
}

/**
 * The quote in its saved source (on its own page, when a PDF repeats it), with some text on each side and whether the saved text goes
 * on past either side; null when the saved text does not hold the quote (the reader then shows the quote as given).
 */
export function quoteContext(
  sources: SourceStore,
  claim: Claim,
  context: number,
): { before: string; quote: string; after: string; cutBefore: boolean; cutAfter: boolean } | null {
  if (claim.basis.kind !== "quote") return null;
  const text = sources.text(claim.basis.source);
  if (text === null) return null;
  // Best effort: the quote is the writer's, and may not be in the saved text word for word.
  const found = locateQuoteOn(text, claim.basis.quote, claim.basis.page);
  if (found === null) return null;
  return {
    before: text.slice(Math.max(0, found.start - context), found.start),
    quote: text.slice(found.start, found.end),
    after: text.slice(found.end, found.end + context),
    cutBefore: found.start > context,
    cutAfter: found.end + context < text.length,
  };
}

/** A note's claims file, or null when it has none or it cannot be read. */
export function readClaimsFile(studyDir: string, id: string): ClaimsFile | null {
  if (!isNoteId(id)) return null;
  const path = claimsPath(studyDir, id);
  if (!existsSync(path)) return null;
  try {
    const file = JSON.parse(readFileSync(path, "utf8")) as ClaimsFile;
    return Array.isArray(file.claims) ? file : null;
  } catch {
    return null;
  }
}

function sourceNames(sources: SourceStore, file: ClaimsFile): Record<string, SourceName> {
  const names: Record<string, SourceName> = {};
  for (const c of file.claims) {
    if (c.basis.kind !== "quote" || names[c.basis.source] !== undefined) continue;
    const record = sources.record(c.basis.source);
    if (record !== null) names[record.id] = { short: record.short, kind: record.kind };
  }
  return names;
}

export function noteClaimsView(studyDir: string, sources: SourceStore, notes: NoteStore, id: string): NoteClaimsView | null {
  const file = readClaimsFile(studyDir, id);
  if (file === null) return null;
  // The note's sources by name, in the note's own order, which is the order the reader numbers them in.
  const listed = (notes.read(id)?.sources ?? []).map((s): NoteSourceInfo => {
    const record = sources.record(s.id);
    return { id: s.id, kind: record?.kind ?? null, courses: record?.subjects ?? [], name: record?.short ?? s.id, title: record?.title ?? "" };
  });
  return { marks: claimMarks(file, sourceNames(sources, file)), sources: listed };
}

export function claimDetail(studyDir: string, sources: SourceStore, notes: NoteStore, id: string, claimId: string): ClaimDetail | null {
  const file = readClaimsFile(studyDir, id);
  const note = notes.read(id);
  const claim = file?.claims.find((c) => c.id === claimId);
  if (file === null || note === null || claim === undefined) return null;
  const names = sourceNames(sources, file);
  const mark = claimMarks(file, names).find((m) => m.id === claimId)?.text ?? "";
  const base = { id: claimId, sentence: sentenceOf(note.body, claimId), mark, basisMark: basisMark(claim, names).text, disputed: claim.status === "disputed" };
  const basis = claim.basis;
  if (basis.kind === "computed") return { ...base, basis: { kind: "computed", detail: basis.detail } };
  if (basis.kind === "reasoned") return { ...base, basis: { kind: "reasoned", from: basis.from.map((f) => ({ id: f, sentence: sentenceOf(note.body, f) })) } };
  const record = sources.record(basis.source);
  const context = quoteContext(sources, claim, READER_CONTEXT);
  return {
    ...base,
    basis: {
      kind: "quote",
      sourceId: basis.source,
      sourceName: record?.short ?? basis.source,
      title: record?.title ?? "",
      url: record?.url ?? "",
      before: context?.before ?? "",
      quote: context?.quote ?? basis.quote,
      after: context?.after ?? "",
      cutBefore: context?.cutBefore ?? false,
      cutAfter: context?.cutAfter ?? false,
      found: context !== null,
      page: basis.page ?? null,
    },
  };
}

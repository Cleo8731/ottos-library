// A bank key is local to a course. The same exercise can also arrive under a different key, from a second
// copy of a file or through a direct link. Compare only originals here. A deliberate variant keeps its model.
import type { StudyDb } from "../db.ts";
import { normalizeUrl, type FileRef, type ItemSpec } from "../../shared/practice.ts";
import type { ItemRow } from "./items.ts";
import { bankRowOf, type EntryRow } from "./store.ts";

const plain = (text: string) => text.normalize().trim().replace(/\s+/gu, " ").toLowerCase();

interface Original {
  subject: string;
  bank: string | null;
  url: string | null;
  statement: string | null;
  file: string | null;
  sourceId: number | null;
  place: string | null;
}

function identities(db: StudyDb, p: Original): string[] {
  const keys: string[] = [];
  if (p.bank) keys.push(`bank:${p.subject}:${p.bank}`);
  if (p.url) keys.push(`url:${(normalizeUrl(p.url) ?? p.url).replace(/^https?:/, "")}`);
  if (p.statement?.trim()) keys.push(`text:${plain(p.statement)}`);
  if (p.file && p.place) {
    const ref = JSON.parse(p.place) as FileRef;
    // A page number alone locates an exercise only if there is just one on that page.
    const uniquePage = !ref.label?.trim() && ref.page !== null &&
      !db.prepare("SELECT 1 FROM practice_bank WHERE source_id = ? AND json_extract(file_ref, '$.page') = ? LIMIT 1 OFFSET 1").get(p.sourceId, ref.page);
    if (ref.label?.trim() || uniquePage) keys.push(`file:${plain(p.file)}:${ref.page ?? ""}:${plain(ref.label ?? "")}`);
  }
  return keys;
}

function problem(db: StudyDb, e: EntryRow, spec: ItemSpec): string[] {
  const subject = e.subject ?? "";
  const row = bankRowOf(db, subject, spec, null);
  const file = row?.origin === "file" ? db.prepare("SELECT COALESCE(file_name, file_id) AS name FROM practice_sources WHERE id = ?").get(row.sourceId) : null;
  return identities(db, {
    subject, bank: spec.bank, url: spec.url ?? row?.url ?? null, statement: row?.statement ?? null,
    file: file?.name == null ? null : String(file.name), sourceId: row?.sourceId ?? null, place: row?.fileRef ? JSON.stringify(row.fileRef) : null,
  });
}

export interface Reservation {
  entry: EntryRow;
  keys: string[];
}

// The main process runs several writers at once. Claim synchronously before the first await and release
// in finally. After insertion the saved item itself holds the claim, including while it waits to be opened.
const writing = new WeakMap<StudyDb, Set<Reservation>>();

function taken(db: StudyDb, e: EntryRow, keys: readonly string[], except?: Reservation, waitingId?: number): boolean {
  if (keys.length === 0) return false;
  for (const r of writing.get(db) ?? []) {
    if (r === except || (r.entry.subject !== e.subject && (e.noteId === null || r.entry.noteId !== e.noteId))) continue;
    if (r.keys.some((key) => keys.includes(key))) return true;
  }
  // A withdrawn item counts if it was actually shown. Unseen work withdrawn on a replan gives up its place.
  const existing = db.prepare(`
    SELECT e.subject_code AS subject, json_extract(i.spec, '$.bank') AS bank,
           COALESCE(json_extract(i.content, '$.url'), json_extract(i.spec, '$.url'), b.url) AS url,
           COALESCE(json_extract(i.content, '$.statement'), b.statement) AS statement,
           COALESCE(s.file_name, s.file_id) AS file, s.id AS sourceId, b.file_ref AS place
    FROM practice_entries e JOIN practice_items i ON i.entry_id = e.id
    LEFT JOIN practice_bank b ON b.subject_code = e.subject_code AND b.key = json_extract(i.spec, '$.bank')
    LEFT JOIN practice_sources s ON s.id = b.source_id
    WHERE (e.subject_code = ? OR e.note_id = ?) AND (i.state <> 'withdrawn' OR i.served_at IS NOT NULL)
      ${waitingId === undefined ? "" : "AND i.id <> ? AND (i.id < ? OR i.state <> 'written')"}
      AND json_extract(i.spec, '$.origin') IN ('bank', 'outside')`);
  for (const p of existing.iterate(e.subject, e.noteId, ...(waitingId === undefined ? [] : [waitingId, waitingId]))) {
    if (identities(db, p as unknown as Original).some((key) => keys.includes(key))) return true;
  }
  return false;
}

export function bankGivenElsewhere(db: StudyDb, entry: EntryRow, spec: ItemSpec, except?: Reservation): boolean {
  return spec.origin !== "written" && taken(db, entry, problem(db, entry, spec), except);
}

/** A waiting original may predate the match, or its twin's statement may have been pasted since it was written.
 * Keep the earlier of two unseen copies and always keep work the learner has already opened. */
export function waitingDuplicate(db: StudyDb, entry: EntryRow, item: ItemRow): boolean {
  if (item.state !== "written" || item.servedAt !== null || item.spec.origin === "written") return false;
  const keys = problem(db, entry, item.spec);
  if (item.content.statement) keys.push(`text:${plain(item.content.statement)}`);
  return taken(db, entry, keys, undefined, item.id);
}

export function reserveProblem(db: StudyDb, entry: EntryRow, spec: ItemSpec): Reservation | null {
  const keys = problem(db, entry, spec);
  if (taken(db, entry, keys)) return null;
  const reservations = writing.get(db) ?? new Set<Reservation>();
  const claim = { entry, keys };
  reservations.add(claim);
  writing.set(db, reservations);
  return claim;
}

export function stillReserved(db: StudyDb, claim: Reservation, spec: ItemSpec, statement: string | null): boolean {
  const keys = problem(db, claim.entry, spec);
  if (!writing.get(db)?.has(claim) || !claim.keys.every((key) => keys.includes(key))) return false;
  if (statement?.trim()) keys.push(`text:${plain(statement)}`);
  return !taken(db, claim.entry, keys, claim);
}

export function releaseProblem(db: StudyDb, claim: Reservation): void {
  writing.get(db)?.delete(claim);
}

// What each file of a course may be used for (the `materials` table, migration 41; the uses are in src/shared/materials.ts).
//
// A file is a saved source (sources/<id>/). One file can serve several courses, with other uses in each, so a row is for one
// course and one file. A file of a course with no row, or with a row nobody has sorted, is read as course material, as every
// file was before uses existed. Nothing here calls a model or reads a file.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { SourceStore } from "../sources/store.ts";
import { isMaterialRole, isMaterialUse, MATERIAL_USES, mayRead, UNSORTED_USES, type MaterialReader, type MaterialRole, type MaterialUse, type SortedBy } from "../../shared/materials.ts";

export interface MaterialRow {
  subject: string;
  /** The saved source's id, for example yours-02. */
  sourceId: string;
  /** In the order of MATERIAL_USES; empty for "not used". */
  uses: MaterialUse[];
  /** What the file is, in free words a model wrote ("Lecture slides, week 3"); empty when nobody has said. */
  kind: string;
  /** Who chose the uses; null while the file is not sorted yet. */
  sortedBy: SortedBy | null;
  /** The learner's word on whether the file sets what the course covers (teach) or only fills gaps (gaps); null while they have not said. No sorting changes it. */
  role: MaterialRole | null;
  /** The file this one looks like a changed copy of, while the user has not said whether it is a new version; else null. */
  copyOf: string | null;
  /** The newer version of this file, when the user said a later file replaces it; else null. */
  replacedBy: string | null;
  setAt: string;
}

interface Raw {
  subject_code: string;
  source_id: string;
  uses: string;
  kind: string;
  sorted_by: SortedBy | null;
  role: string | null;
  copy_of: string | null;
  replaced_by: string | null;
  set_at: string;
}

/** The uses in one fixed order, each once, with anything that is not a use left out. */
export function tidyUses(uses: readonly unknown[]): MaterialUse[] {
  const given = new Set(uses.filter(isMaterialUse));
  return MATERIAL_USES.filter((use) => given.has(use));
}

function fromRaw(r: Raw): MaterialRow {
  let uses: MaterialUse[] = [];
  try {
    const parsed: unknown = JSON.parse(r.uses);
    if (Array.isArray(parsed)) uses = tidyUses(parsed);
  } catch {
    // A row whose uses cannot be read is "not used": nothing reads the file until the user sets its uses again.
  }
  return { subject: r.subject_code, sourceId: r.source_id, uses, kind: r.kind, sortedBy: r.sorted_by, role: isMaterialRole(r.role) ? r.role : null, copyOf: r.copy_of, replacedBy: r.replaced_by, setAt: r.set_at };
}

/** Every row of a course, by source id. */
export function materialRows(db: StudyDb, subject: string): Map<string, MaterialRow> {
  const rows = db.prepare("SELECT * FROM materials WHERE subject_code = ? ORDER BY source_id").all(subject) as unknown as Raw[];
  return new Map(rows.map((r) => [r.source_id, fromRaw(r)]));
}

export function materialRow(db: StudyDb, subject: string, sourceId: string): MaterialRow | null {
  const r = db.prepare("SELECT * FROM materials WHERE subject_code = ? AND source_id = ?").get(subject, sourceId) as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

/**
 * The uses that planners, writers and readers go by for a file of a course. A file nobody has sorted is course material. A file
 * that a later version replaced is used for no new work.
 */
export function usesInForce(row: MaterialRow | null): readonly MaterialUse[] {
  if (row === null) return UNSORTED_USES;
  return row.replacedBy !== null ? [] : row.uses;
}

/** True when nobody, the app or the user, has chosen the file's uses yet. */
export function isUnsorted(row: MaterialRow | null): boolean {
  return row === null || row.sortedBy === null;
}

export interface UsesPatch {
  uses: readonly MaterialUse[];
  sortedBy: SortedBy | null;
  /** Left as it is when not given. */
  kind?: string;
  /** The learner's word on teach or gaps (MaterialRow.role); left as it is when not given. */
  role?: MaterialRole | null;
}

/** Sets a file's uses for a course, making its row when it has none. */
export function setMaterial(db: StudyDb, subject: string, sourceId: string, patch: UsesPatch, clock: Clock = systemClock): void {
  const uses = JSON.stringify(tidyUses(patch.uses));
  db.prepare(
    `INSERT INTO materials (subject_code, source_id, uses, kind, sorted_by, role, set_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (subject_code, source_id) DO UPDATE SET uses = excluded.uses, kind = CASE WHEN ? THEN excluded.kind ELSE kind END,
       sorted_by = excluded.sorted_by, role = CASE WHEN ? THEN excluded.role ELSE role END, set_at = excluded.set_at`,
  ).run(subject, sourceId, uses, patch.kind ?? "", patch.sortedBy, patch.role ?? null, timestamp(clock()), patch.kind === undefined ? 0 : 1, patch.role === undefined ? 0 : 1);
}

/**
 * Gives a file its row when it has none: what a file given to a course starts with, before anyone sorts it. A file that has a row
 * keeps it, so a file given again changes nothing.
 */
export function ensureMaterial(db: StudyDb, subject: string, sourceId: string, uses: readonly MaterialUse[] = UNSORTED_USES, sortedBy: SortedBy | null = null, clock: Clock = systemClock): void {
  db.prepare("INSERT OR IGNORE INTO materials (subject_code, source_id, uses, sorted_by, set_at) VALUES (?, ?, ?, ?, ?)").run(subject, sourceId, JSON.stringify(tidyUses(uses)), sortedBy, timestamp(clock()));
}

/** Adds uses to the ones a file has for a course (a file read as course material keeps that use). */
export function addUses(db: StudyDb, subject: string, sourceId: string, uses: readonly MaterialUse[], sortedBy: SortedBy | null, clock: Clock = systemClock): void {
  const row = materialRow(db, subject, sourceId);
  setMaterial(db, subject, sourceId, { uses: [...usesInForce(row), ...uses], sortedBy: row?.sortedBy ?? sortedBy }, clock);
}

/** Forgets a file's row for a course, when the file is taken out of the course. */
export function forgetMaterial(db: StudyDb, subject: string, sourceId: string): void {
  db.prepare("DELETE FROM materials WHERE subject_code = ? AND source_id = ?").run(subject, sourceId);
  db.prepare("UPDATE materials SET copy_of = NULL WHERE subject_code = ? AND copy_of = ?").run(subject, sourceId);
}

/**
 * A book that is a course's only file is the course, so the form that makes a course does not ask what it is for. When taking files
 * out leaves a course with one file whose role the learner said and that nobody has sorted yet, its row goes: the file is read as
 * course material again, so a course with only that file still has a file to teach from.
 */
export function forgetLoneRole(db: StudyDb, store: Pick<SourceStore, "forSubject">, subject: string): void {
  const [only, ...more] = store.forSubject(subject).filter((r) => r.kind === "yours");
  if (only === undefined || more.length > 0) return;
  const row = materialRow(db, subject, only.id);
  if (row !== null && row.role !== null && row.sortedBy === null) forgetMaterial(db, subject, only.id);
}

/** Notes that a file looks like a changed copy of another, until the user says which it is; null clears the question. */
export function setCopyOf(db: StudyDb, subject: string, sourceId: string, copyOf: string | null): void {
  db.prepare("UPDATE materials SET copy_of = ? WHERE subject_code = ? AND source_id = ?").run(copyOf, subject, sourceId);
}

/** Records that `newer` replaces `older` for a course; null takes the mark off again. */
export function setReplacedBy(db: StudyDb, subject: string, older: string, newer: string | null): void {
  db.prepare("UPDATE materials SET replaced_by = ? WHERE subject_code = ? AND source_id = ?").run(newer, subject, older);
}

/**
 * Says, for one course and one reader, whether a saved source may be read. A web page the app saved has no uses of its own: it
 * may always be read by a writer or a planner, and never holds problems. The rows are read once, when this is made, so make it at
 * the start of each call that hands a model its reading tools.
 */
export function readableBy(db: StudyDb, subject: string, reader: MaterialReader, rows = materialRows(db, subject)): (source: { id: string; kind: string }) => boolean {
  return (source) => {
    const row = rows.get(source.id) ?? null;
    if (source.kind !== "yours" && row === null) return reader !== "problems";
    // The sorter reads a file whatever its uses are, a replaced one too: its job is to propose them.
    return mayRead(reader === "sorter" ? (row?.uses ?? []) : usesInForce(row), reader);
  };
}

/** The ids of a course's files that only hold facts about the course itself (a syllabus, a schedule): a planner reads them for what the course covers and in what order, and nothing is written from them. */
export function factsOnlyIds(db: StudyDb, subject: string): Set<string> {
  const ids = new Set<string>();
  for (const [id, row] of materialRows(db, subject)) {
    const uses = usesInForce(row);
    if (uses.includes("facts") && !uses.includes("teach") && !uses.includes("gaps")) ids.add(id);
  }
  return ids;
}

/** The course's files whose role (teach or gaps) the learner has said, by source id: a planner that sorts them keeps it (sortingLines, sort.ts). */
export function settledRoles(db: StudyDb, subject: string, rows = materialRows(db, subject)): Map<string, MaterialRole> {
  const roles = new Map<string, MaterialRole>();
  for (const [id, row] of rows) if (row.role !== null) roles.set(id, row.role);
  return roles;
}

/** The ids of a course's files that only fill gaps: they are read to find what a plan lacks, and never guide it. */
export function gapOnlyIds(db: StudyDb, subject: string): Set<string> {
  const ids = new Set<string>();
  for (const [id, row] of materialRows(db, subject)) {
    const uses = usesInForce(row);
    if (uses.includes("gaps") && !uses.includes("teach")) ids.add(id);
  }
  return ids;
}

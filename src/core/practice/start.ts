// Where a Practice entry starts on its ladder (the user, 2026-12-12). The ladders are built from the skill alone, rung 1 always being
// the skill shown plainly; the ladder planner then suggests the rung each entry starts on, from About you and the sections studied before,
// with a reason. The user can choose another rung until the entry is touched (a result, a word such as Too easy, or an item begun).
//
// A skill studied before starts at least on its middle rung unless the user chose otherwise (M27), and it is under way, so it is in In
// progress, not New. Any other entry stays in New until it joins, on its starting rung. An entry planned before starts were suggested has
// no suggestion, and starts as it did: on rung 1, or on the middle rung when studied before.
import type { StudyDb } from "../db.ts";
import { studiedTimes } from "../librarian/marks.ts";
import { withdrawUnstarted } from "./items.ts";
import { topRung } from "./ladder.ts";
import { entryById, patchEntry, rungsOf, skillOpening, type EntryRow } from "./store.ts";

/** The rung a skill studied before starts on at the least: the middle rung, so the plain first rungs are skipped. */
export const studiedStartRung = (top: number): number => Math.max(1, Math.ceil(top / 2));

type StartFields = Pick<EntryRow, "startPlanned" | "startChosen">;

const within = (rung: number, top: number): number => Math.min(Math.max(rung, 1), top);

/** The rung the entry starts on while the user keeps the suggestion: the planner's rung, raised to the middle rung for a skill studied before. */
export function suggestedStart(entry: StartFields, top: number, studied: boolean): number {
  if (top <= 0) return 1;
  const planned = within(entry.startPlanned ?? 1, top);
  return studied ? Math.max(planned, studiedStartRung(top)) : planned;
}

/** The rung the entry starts on: the user's choice where they made one, else the suggestion. */
export function effectiveStart(entry: StartFields, top: number, studied: boolean): number {
  if (top <= 0) return 1;
  return entry.startChosen === null ? suggestedStart(entry, top, studied) : within(entry.startChosen, top);
}

/** A tick counts for the skill held by its course. A replay counts it only if it predates the first result. */
export function isStudied(db: StudyDb, entry: Pick<EntryRow, "id" | "kind" | "noteId" | "subject">, by?: string): boolean {
  if (entry.kind !== "skill" || entry.noteId === null || entry.subject === null) return false;
  const at = db.prepare("SELECT subject_code FROM practice_holds WHERE entry_id = ?").all(entry.id)
    .flatMap((h) => studiedTimes(db, String(h.subject_code), entry.noteId!).get(entry.noteId!) ?? []).sort()[0];
  if (at === undefined || (by !== undefined && at > by)) return false;
  return db.prepare("SELECT 1 FROM concept_starts WHERE note_id = ?").get(entry.noteId) !== undefined;
}

/**
 * True while only its start has placed the entry: it is not mastered, and it has no result, no word of the user's that stands (Too easy,
 * I know this, Back to rung N) and no item the user has begun.
 */
export function untouched(db: StudyDb, entry: Pick<EntryRow, "id" | "phase">): boolean {
  if (entry.phase === "mastered") return false;
  if (db.prepare("SELECT 1 FROM practice_attempts WHERE entry_id = ? LIMIT 1").get(entry.id) !== undefined) return false;
  if (db.prepare("SELECT 1 FROM practice_word WHERE entry_id = ? AND undone_at IS NULL LIMIT 1").get(entry.id) !== undefined) return false;
  return db.prepare("SELECT 1 FROM practice_items WHERE entry_id = ? AND state = 'started' LIMIT 1").get(entry.id) === undefined;
}

/** For a whole course list, collect the same work and study marks as untouched and isStudied once. */
export function ladderStarts(db: StudyDb) {
  const touched = new Set(db.prepare(`SELECT entry_id FROM practice_attempts
    UNION SELECT entry_id FROM practice_word WHERE undone_at IS NULL
    UNION SELECT entry_id FROM practice_items WHERE state = 'started'`).all().map((r) => Number(r.entry_id)));
  const holders = db.prepare(`SELECT h.entry_id, h.subject_code, e.note_id FROM practice_holds h
    JOIN practice_entries e ON e.id = h.entry_id JOIN concept_starts s ON s.note_id = e.note_id`).all() as { entry_id: number; subject_code: string; note_id: string }[];
  const studied = new Set<number>();
  const marks = new Map<string, Map<string, string>>();
  for (const h of holders) {
    const times = marks.get(h.subject_code) ?? studiedTimes(db, h.subject_code);
    marks.set(h.subject_code, times);
    if (times.has(h.note_id)) studied.add(h.entry_id);
  }
  return { touched, studied };
}

/**
 * Puts an untouched entry on its starting rung, in New, or in In progress for a skill studied before. Its waiting item, written for the
 * rung it was on, is withdrawn so the writer writes it again. Returns true when the entry moved. An entry with no ladder, or one the user
 * has touched, stays where it is.
 */
export function placeEntry(db: StudyDb, entryId: number): boolean {
  const entry = entryById(db, entryId);
  if (entry === null || entry.kind === "rehearsal" || !untouched(db, entry)) return false;
  const top = topRung(rungsOf(db, entryId));
  if (top === 0) return false;
  const studied = isStudied(db, entry);
  const rung = effectiveStart(entry, top, studied);
  const phase: EntryRow["phase"] = studied && rung > 1 ? "climbing" : "new";
  if (rung === entry.rung && phase === entry.phase) return false;
  patchEntry(db, entryId, { rung, phase });
  // A skill that leaves In progress for New joins New again on its own (syncNew), as one does after a mark is taken back.
  if (phase === "new" && entry.phase !== "new") db.prepare("UPDATE practice_entries SET joined_new_day = NULL WHERE id = ?").run(entryId);
  if (rung !== entry.rung) withdrawUnstarted(db, entryId, "its starting rung changed");
  return true;
}

/** Recheck untouched skills after a mark or class changes. A shared note may still be
 * started, even though the record no longer covers Apply. Keep real work and choices. */
export function checkSkillStarts(db: StudyDb, noteId?: string): EntryRow[] {
  const rows = db.prepare(
    `SELECT id FROM practice_entries WHERE kind = 'skill' AND phase <> 'mastered' AND
     ${noteId === undefined ? "note_id IN (SELECT note_id FROM plan_concepts WHERE status <> 'dropped' GROUP BY note_id HAVING COUNT(*) > 1)" : "note_id = ?"}`,
  ).all(...(noteId === undefined ? [] : [noteId])) as { id: number }[];
  const opened: EntryRow[] = [];
  if (rows.length === 0) return opened;
  const opening = skillOpening(db, noteId);
  for (const { id } of rows) {
    const entry = entryById(db, id);
    if (entry === null || entry.noteId === null || entry.subject === null || !untouched(db, entry)) continue;
    placeEntry(db, id);
    if (entry.active && entry.joinedNewDay === null && entry.startChosen === null && opening(entry.subject, entry.noteId) !== null && rungsOf(db, id).length > 1) opened.push(entry);
    if (entry.joinedNewDay !== null && opening(entry.subject, entry.noteId) === null) {
      db.prepare("UPDATE practice_entries SET joined_new_day = NULL WHERE id = ?").run(id);
    }
  }
  return opened;
}

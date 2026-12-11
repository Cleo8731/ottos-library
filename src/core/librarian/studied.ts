// Sections studied before (M27, the user, 2026-12-06). The course planner marks each section of a plan the user has
// already studied (for example the parts of a course an earlier exam covered), with a reason; the user can change each mark on the
// course's page. A concept in a marked section counts as known, with no quiz: it is started on the day of the mark with no lesson
// (concept_starts.how = 'studied'), so Review treats it like a concept whose lesson went well (its first review comes about 16 days on,
// sooner when a goal raises its target) and Practice lists its skill at once, starting partway up the ladder instead of on its first rung:
// such a skill is under way, so it is in In progress, not New.
//
// A single concept can have a tick of its own (the user, 2026-12-09), which stands over its section's mark: one concept of a marked
// section can be left out, and one concept of an unmarked section can be marked. When the user ticks the section itself, the ticks of
// its concepts are cleared, so all of them follow the section again.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import { courseSections } from "./sections.ts";
import { conceptRows, type ConceptRow } from "./state.ts";

export interface StudiedMark {
  studied: boolean;
  /** The planner's reason, or empty for a mark the user set. */
  why: string;
  setBy: "planner" | "user";
}

/** A course's marks, by section title. A section with no mark is not studied before. */
export function studiedMarks(db: StudyDb, subject: string): Map<string, StudiedMark> {
  const rows = db.prepare("SELECT section, studied, why, set_by FROM studied_sections WHERE subject_code = ?").all(subject) as { section: string; studied: number; why: string; set_by: "planner" | "user" }[];
  return new Map(rows.map((r) => [r.section, { studied: r.studied === 1, why: r.why, setBy: r.set_by }]));
}

/** The titles of a course's sections marked studied before. */
export function studiedSectionTitles(db: StudyDb, subject: string): Set<string> {
  return new Set([...studiedMarks(db, subject)].filter(([, m]) => m.studied).map(([title]) => title));
}

/** A course's ticks on single concepts, by concept key. A concept with none follows its section. */
export function conceptMarks(db: StudyDb, subject: string): Map<string, boolean> {
  const rows = db.prepare("SELECT key, studied FROM studied_concepts WHERE subject_code = ?").all(subject) as { key: string; studied: number }[];
  return new Map(rows.map((r) => [r.key, r.studied === 1]));
}

/** The keys of a course's concepts that count as studied before: a concept's own tick where it has one, else its section's mark. */
export function studiedConceptKeys(db: StudyDb, subject: string): Set<string> {
  const sections = studiedSectionTitles(db, subject);
  const own = conceptMarks(db, subject);
  const keys = new Set<string>();
  for (const s of courseSections(db, subject)) for (const c of s.concepts) if (own.get(c.key) ?? sections.has(s.title)) keys.add(c.key);
  return keys;
}

/** The rung a skill studied before starts its ladder on: the middle rung, so the plain first rungs are skipped. */
export const studiedStartRung = (top: number): number => Math.max(1, Math.ceil(top / 2));

/** The note ids of the concepts started by a mark (no lesson). */
export function studiedStarts(db: StudyDb): Set<string> {
  return new Set((db.prepare("SELECT note_id FROM concept_starts WHERE how = 'studied'").all() as { note_id: string }[]).map((r) => r.note_id));
}

/** A section's concepts that are not dropped. */
function sectionRows(db: StudyDb, subject: string, section: string): ConceptRow[] {
  const keys = new Set(courseSections(db, subject).find((s) => s.title === section)?.concepts.map((c) => c.key) ?? []);
  return conceptRows(db, subject).filter((c) => keys.has(c.key) && c.status !== "dropped");
}

/** A concept's note is there to study: written by this course, or an existing note it reuses. */
const isWritten = (row: ConceptRow): boolean => row.status === "done" || row.status === "existing";

/** Starts a concept with no lesson, and moves its untouched skills partway up their ladders; true when it was not started before. */
function startStudied(db: StudyDb, subject: string, noteId: string, at: Date): boolean {
  const fresh = Number(db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'studied', NULL)").run(noteId, timestamp(at), studyDayOf(at)).changes) > 0;
  for (const r of db.prepare("SELECT id FROM practice_entries WHERE subject_code = ? AND note_id = ?").all(subject, noteId) as { id: number }[]) startStudiedEntry(db, r.id);
  return fresh;
}

/**
 * Starts a concept whose note has just been written, when it counts as studied before; returns its note id, or null when it was not
 * started now (it is not studied before, or it was started already).
 */
export function startIfStudied(db: StudyDb, subject: string, key: string, clock: Clock = systemClock): string | null {
  const row = conceptRows(db, subject).find((c) => c.key === key);
  if (row === undefined || !isWritten(row)) return null;
  if (!studiedConceptKeys(db, subject).has(key)) return null;
  return startStudied(db, subject, row.noteId, clock()) ? row.noteId : null;
}

/** True when the user has worked on the concept since it was started: a Review answer, or a Practice result on one of its entries. */
export function workedOn(db: StudyDb, noteId: string): boolean {
  const answer = db.prepare("SELECT 1 FROM review_answers WHERE note_id = ? LIMIT 1").get(noteId);
  if (answer !== undefined) return true;
  return db.prepare("SELECT 1 FROM practice_attempts a JOIN practice_entries e ON e.id = a.entry_id WHERE e.note_id = ? LIMIT 1").get(noteId) !== undefined;
}

/**
 * Takes back a start made with no lesson (`how` 'studied' or 'class'), unless the user has worked on the concept since; true when it was
 * taken back. Its skills go back to the first rung and off the lists; one the user moved by a word (Too easy, I know this) stays where it is.
 */
export function takeBackStart(db: StudyDb, noteId: string, how: "studied" | "class"): boolean {
  if (workedOn(db, noteId)) return false;
  db.prepare("DELETE FROM concept_starts WHERE note_id = ? AND how = ?").run(noteId, how);
  db.prepare(
    "UPDATE practice_entries SET phase = 'new', rung = 1, joined_new_day = NULL WHERE note_id = ? AND phase <> 'mastered' AND NOT EXISTS (SELECT 1 FROM practice_word w WHERE w.entry_id = practice_entries.id AND w.undone_at IS NULL)",
  ).run(noteId);
  return true;
}

/**
 * Moves a skill studied before partway up its ladder, into In progress: only an entry that has a ladder and no result yet, that is not
 * mastered, and only up. The Practice planner calls this when it lays a ladder, so a skill whose ladder comes after the mark starts partway
 * up too. A ladder of one rung has no rung to skip: its skill stays in New.
 */
export function startStudiedEntry(db: StudyDb, entryId: number): void {
  const e = db.prepare("SELECT e.id, e.phase, e.rung, e.note_id FROM practice_entries e JOIN concept_starts s ON s.note_id = e.note_id AND s.how = 'studied' WHERE e.id = ? AND e.kind = 'skill'").get(entryId) as
    | { id: number; phase: string; rung: number; note_id: string }
    | undefined;
  if (e === undefined || e.phase === "mastered") return;
  if (db.prepare("SELECT 1 FROM practice_attempts WHERE entry_id = ? LIMIT 1").get(entryId) !== undefined) return;
  const top = (db.prepare("SELECT MAX(number) AS top FROM practice_rungs WHERE entry_id = ?").get(entryId) as { top: number | null }).top ?? 0;
  if (top === 0) return;
  const rung = studiedStartRung(top);
  if (rung > e.rung) db.prepare("UPDATE practice_entries SET rung = ?, phase = 'climbing' WHERE id = ?").run(rung, entryId);
}

export interface MarkEffect {
  /** The note ids started by the mark now, for Practice to list their skills and plan their ladders. */
  started: string[];
  /** For an unmark: how many concepts stay started, because the user has already worked on them. */
  kept: number;
}

/**
 * Saves a section's mark and applies it. Marking starts each concept of the section whose note is written and that is not started yet, with
 * no lesson, and moves its untouched skills partway up their ladders; a note written later starts then (startIfStudied). Unmarking takes
 * back the starts the mark made on concepts the user has not worked on since; a
 * concept they have answered or practised stays as it is. The user's mark is for every concept of the section, so it clears the ticks on
 * single concepts; the planner's mark leaves a concept the user ticked by itself as it is.
 */
export function markStudied(db: StudyDb, subject: string, section: string, studied: boolean, setBy: "planner" | "user", why: string, clock: Clock = systemClock): MarkEffect {
  const at = clock();
  const started: string[] = [];
  let kept = 0;
  db.exec("BEGIN");
  try {
    db.prepare(
      "INSERT INTO studied_sections (subject_code, section, studied, why, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (subject_code, section) DO UPDATE SET studied = excluded.studied, why = excluded.why, set_by = excluded.set_by, set_at = excluded.set_at",
    ).run(subject, section, studied ? 1 : 0, why, setBy, timestamp(at));
    const all = sectionRows(db, subject, section);
    if (setBy === "user") for (const row of all) db.prepare("DELETE FROM studied_concepts WHERE subject_code = ? AND key = ?").run(subject, row.key);
    const own = conceptMarks(db, subject);
    const rows = all.filter((row) => !own.has(row.key));
    if (studied) {
      for (const row of rows) if (isWritten(row) && startStudied(db, subject, row.noteId, at)) started.push(row.noteId);
    } else {
      const mine = studiedStarts(db);
      for (const { noteId } of rows) if (mine.has(noteId) && !takeBackStart(db, noteId, "studied")) kept += 1;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { started, kept };
}

/**
 * Saves a tick on one concept and applies it, the way a section's mark is applied: ticked, the concept starts with no lesson once its
 * note is written; unticked, the start a mark made is taken back unless the user has worked on the concept since.
 */
export function markConceptStudied(db: StudyDb, subject: string, key: string, studied: boolean, clock: Clock = systemClock): MarkEffect {
  const at = clock();
  const started: string[] = [];
  let kept = 0;
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO studied_concepts (subject_code, key, studied, set_at) VALUES (?, ?, ?, ?) ON CONFLICT (subject_code, key) DO UPDATE SET studied = excluded.studied, set_at = excluded.set_at").run(
      subject,
      key,
      studied ? 1 : 0,
      timestamp(at),
    );
    const row = conceptRows(db, subject).find((c) => c.key === key && c.status !== "dropped");
    if (row !== undefined) {
      if (studied) {
        if (isWritten(row) && startStudied(db, subject, row.noteId, at)) started.push(row.noteId);
      } else if (studiedStarts(db).has(row.noteId) && !takeBackStart(db, row.noteId, "studied")) kept += 1;
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { started, kept };
}

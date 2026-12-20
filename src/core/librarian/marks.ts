// The effective Studied before tick and its date. A concept's own yes or no takes precedence over
// the section's. Learn and Practice both need the date, even when another course started the note.
import type { StudyDb } from "../db.ts";
import { OTHER_SECTION, sectionOfConcepts } from "./sections.ts";

/** When each ticked concept of a course was marked, by note id. */
export function studiedTimes(db: StudyDb, subject: string, noteId?: string): Map<string, string> {
  const sections = db.prepare("SELECT section, set_at FROM studied_sections WHERE subject_code = ? AND studied = 1").all(subject) as { section: string; set_at: string }[];
  const marks = new Map(sections.map((s) => [s.section, s.set_at]));
  const sectionOf = marks.size > 0 ? sectionOfConcepts(db, subject) : new Map<string, string>();
  const rows = db.prepare(
    `SELECT pc.note_id, pc.key, m.studied, m.set_at FROM plan_concepts pc
     LEFT JOIN studied_concepts m ON m.subject_code = pc.subject_code AND m.key = pc.key
     WHERE pc.subject_code = ? AND pc.status <> 'dropped'${noteId === undefined ? "" : " AND pc.note_id = ?"}`,
  ).all(subject, ...(noteId === undefined ? [] : [noteId])) as { note_id: string; key: string; studied: number | null; set_at: string | null }[];
  const times = new Map<string, string>();
  for (const row of rows) {
    const at = row.studied === null ? marks.get(sectionOf.get(row.key) ?? OTHER_SECTION) : row.studied === 1 ? row.set_at : null;
    if (at != null) times.set(row.note_id, at);
  }
  return times;
}

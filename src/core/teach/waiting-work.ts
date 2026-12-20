// A note edit follows its id across courses, including into work on other concepts.
// No model runs here. Each mode uses its usual writer when the work is next needed.
import type { Lesson } from "../../shared/lesson.ts";
import type { Note } from "../../shared/notes.ts";
import type { StudyDb } from "../db.ts";
import { withdrawForNote } from "../practice/items.ts";
import { noteHash } from "./claims-io.ts";
import { citedUses, noteVersions, refreshUses, type NoteUses } from "./claim-uses.ts";

const waiting = {
  lessons: "state = 'written'",
  review_questions: "state IN ('ready', 'served')",
};
type Table = keyof typeof waiting;

// A missing or unreadable note remains visible to the notes store's scan. Leave its
// older work on the original note_hash check until the file can be read again.
function existingVersions(studyDir: string, ids: string[]) {
  try {
    const versions = noteVersions(studyDir, ids);
    return ids.every((id) => versions.has(id)) ? versions : null;
  } catch {
    return null;
  }
}

/** Index the citations in existing waiting lessons and keys before the first edit. */
export function indexWaiting(db: StudyDb, studyDir: string): void {
  for (const table of ["lessons", "review_questions"] as const) {
    const rows = db.prepare(`SELECT id, note_id, note_hash, ${table === "lessons" ? "lesson" : "question"} AS work
      FROM ${table} WHERE ${waiting[table]} AND note_uses IS NULL`).all();
    for (const row of rows) {
      const target = String(row.note_id);
      const work = JSON.parse(String(row.work)) as Lesson;
      const ids = [target, ...Object.values(work.citations ?? {}).map((c) => c.ref.note), ...Object.keys(work.noteTitles ?? {})];
      const versions = existingVersions(studyDir, ids);
      if (!versions || versions.get(target)?.hash !== row.note_hash) continue;
      const uses = citedUses(versions, target, work);
      db.prepare(`UPDATE ${table} SET note_uses = ? WHERE id = ?`).run(JSON.stringify(uses), Number(row.id));
    }
  }
}

/** Also checked at use time for edits made directly to the note files. A stale row keeps
 * its original fingerprints. In particular, Review can still report why it needs a new key. */
export function currentWork(db: StudyDb, studyDir: string, table: Table, id: number): boolean {
  const row = db.prepare(`SELECT note_uses, note_id, note_hash FROM ${table} WHERE id = ? AND ${waiting[table]}`).get(id);
  if (!row) return false;
  if (row.note_uses === null) return row.note_hash === noteHash(studyDir, String(row.note_id));
  const uses = JSON.parse(String(row.note_uses)) as NoteUses;
  if (!refreshUses(studyDir, uses)) return false;
  const updated = JSON.stringify(uses);
  if (updated !== row.note_uses) {
    db.prepare(`UPDATE ${table} SET note_uses = ?, note_hash = ? WHERE id = ?`).run(updated, uses[String(row.note_id)]!.hash, id);
  }
  return true;
}

/** Refresh citations and return the Practice entries that need a replacement problem. */
export function noteEdited(db: StudyDb, studyDir: string, note: Note): number[] {
  for (const table of ["lessons", "review_questions"] as const) {
    const rows = db.prepare(`SELECT id FROM ${table} WHERE ${waiting[table]} AND json_type(note_uses, '$.' || ?) IS NOT NULL`).all(note.id);
    for (const row of rows) currentWork(db, studyDir, table, Number(row.id));
  }
  return note.revised.at(-1)?.meaningChanged ? withdrawForNote(db, note.id) : [];
}

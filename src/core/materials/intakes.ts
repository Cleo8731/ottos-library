// What became of each thing given to a course that the list of its files cannot show by itself (the `material_intakes` table,
// migration 41): a zip or folder keeps its counts of files taken, already here, left out and failed; a file given alone that could
// not be read keeps its reason. Each keeps where it was on the computer, so the user can have it tried again.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { EntryOutcome } from "../sources/inbox.ts";
import type { LeftOutFile } from "../../shared/materials.ts";

export interface IntakeRow {
  id: number;
  subject: string;
  name: string;
  what: "file" | "zip" | "folder";
  /** Where it was on the computer; null when the app does not know. */
  path: string | null;
  taken: number;
  already: number;
  refused: { name: string; reason: string }[];
  skipped: LeftOutFile[];
  notes: string[];
  /** The ids of the saved sources taken from it. */
  sources: string[];
  at: string;
}

interface Raw {
  id: number;
  subject_code: string;
  name: string;
  what: "file" | "zip" | "folder";
  path: string | null;
  taken: number;
  already: number;
  refused: string;
  skipped: string;
  notes: string;
  sources: string;
  at: string;
}

function list<T>(json: string): T[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const fromRaw = (r: Raw): IntakeRow => ({
  id: r.id,
  subject: r.subject_code,
  name: r.name,
  what: r.what,
  path: r.path,
  taken: r.taken,
  already: r.already,
  refused: list(r.refused),
  skipped: list(r.skipped),
  notes: list(r.notes),
  sources: list(r.sources),
  at: r.at,
});

/**
 * Keeps what became of one thing of a drop. A file given alone that was taken leaves no row: the list of the course's files shows
 * it. Returns the row's id, or null when none was made.
 */
export function recordIntake(db: StudyDb, subject: string, entry: EntryOutcome, clock: Clock = systemClock): number | null {
  if (entry.what === "file" && entry.refused.length === 0) return null;
  const r = db
    .prepare("INSERT INTO material_intakes (subject_code, name, what, path, taken, already, refused, skipped, notes, sources, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(
      subject,
      entry.name,
      entry.what,
      entry.from,
      entry.taken.filter((t) => !t.had).length,
      entry.taken.filter((t) => t.had).length,
      JSON.stringify(entry.refused),
      JSON.stringify(entry.skipped),
      JSON.stringify(entry.notes),
      JSON.stringify(entry.taken.map((t) => t.source.id)),
      timestamp(clock()),
    );
  return Number(r.lastInsertRowid);
}

/** A course's intakes, oldest first. */
export function intakesOf(db: StudyDb, subject: string): IntakeRow[] {
  return (db.prepare("SELECT * FROM material_intakes WHERE subject_code = ? ORDER BY id").all(subject) as unknown as Raw[]).map(fromRaw);
}

export function intakeById(db: StudyDb, subject: string, id: number): IntakeRow | null {
  const r = db.prepare("SELECT * FROM material_intakes WHERE id = ? AND subject_code = ?").get(id, subject) as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

export function deleteIntake(db: StudyDb, subject: string, id: number): void {
  db.prepare("DELETE FROM material_intakes WHERE id = ? AND subject_code = ?").run(id, subject);
}

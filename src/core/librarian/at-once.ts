// How many notes are written at the same time. By itself the app writes four at once, shared by every course. "Write more now" on a
// course's page carries a number of the user's own, with no upper bound (the user, 2026-12-12), for that course alone (the user,
// 2026-12-20): while a note the user asked for that way in a course waits or is being written, that course's notes are written that
// many at a time, beside the notes of every other course. The number is kept in the study record, so it holds when the app is closed
// and opened again with such notes left.
import type { StudyDb } from "../db.ts";

/** How many notes are written at the same time when the user has given no number of their own (the user, 2026-12-12). */
export const WRITE_CONCURRENCY = 4;

/** The name a course's number is kept under (app_options). */
const courseKey = (subject: string): string => `notes_at_once:${subject}`;

/** The name one number for every course was kept under before each course had its own; it is read as every course's number. */
const SHARED_KEY = "notes_at_once";

/** True for a whole number from 1 up: what the "at a time" box accepts. It has no upper bound. */
export function isAtOnce(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
}

/** Keeps the number the user gave with "Write more now" for a course; the caller has checked it with `isAtOnce`. */
export function setAskedAtOnce(db: StudyDb, subject: string, n: number): void {
  db.prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(courseKey(subject), String(n));
}

/** The courses with a note the user asked for, other than one asked for with Write now, that waits or is being written. */
function coursesAsking(db: StudyDb): Set<string> {
  const rows = db.prepare("SELECT DISTINCT subject_code FROM plan_concepts WHERE status IN ('queued', 'writing') AND asked = 1 AND urgent = 0 ORDER BY subject_code").all();
  return new Set(rows.map((r) => String(r.subject_code)));
}

function savedNumber(db: StudyDb, name: string): number | null {
  const saved = (db.prepare("SELECT value FROM app_options WHERE name = ?").get(name) as { value: string } | undefined)?.value;
  const n = saved === undefined ? Number.NaN : Number(saved);
  return isAtOnce(n) ? n : null;
}

/**
 * Each course's own number, for the courses that have one now: the courses with notes the user asked for left. A course whose notes
 * have no number of their own shares the app's pool.
 */
export function courseNumbers(db: StudyDb): Map<string, number> {
  const asking = coursesAsking(db);
  const shared = savedNumber(db, SHARED_KEY);
  const out = new Map<string, number>();
  for (const subject of asking) {
    const n = savedNumber(db, courseKey(subject)) ?? shared;
    if (n !== null) out.set(subject, n);
  }
  return out;
}

/** How many of a course's notes are written at the same time now: its own number while notes it asked for are left, else `byItself`. */
export function notesAtOnce(db: StudyDb, subject: string, byItself: number = WRITE_CONCURRENCY): number {
  return courseNumbers(db).get(subject) ?? byItself;
}

/** Forgets a course's number once no note it asked for is left, so an ask of another kind later does not bring it back. */
export function forgetAtOnceWhenDone(db: StudyDb): void {
  const asking = coursesAsking(db);
  const saved = db.prepare("SELECT name FROM app_options WHERE name LIKE 'notes_at_once:%'").all() as { name: string }[];
  for (const { name } of saved) if (!asking.has(name.slice(courseKey("").length))) db.prepare("DELETE FROM app_options WHERE name = ?").run(name);
  if (asking.size === 0) db.prepare("DELETE FROM app_options WHERE name = ?").run(SHARED_KEY);
}

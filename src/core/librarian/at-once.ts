// How many notes are written at the same time. By itself the app writes four at once. "Write more now" on a course's page carries a
// number of the user's own, with no upper bound (the user, 2026-12-12): it holds for every note the writer starts while a note
// the user asked for that way waits or is being written. It is kept in the study record, so it holds when the app is closed and
// opened again with such notes left.
import type { StudyDb } from "../db.ts";
import { conceptRows } from "./state.ts";

/** How many notes are written at the same time when the user has given no number of their own (the user, 2026-12-12). */
export const WRITE_CONCURRENCY = 4;

/** The name the user's number is kept under (app_options). */
const ASKED_AT_ONCE = "notes_at_once";

/** True for a whole number from 1 up: what the "at a time" box accepts. It has no upper bound. */
export function isAtOnce(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
}

/** Keeps the number the user gave with "Write more now"; the caller has checked it with `isAtOnce`. */
export function setAskedAtOnce(db: StudyDb, n: number): void {
  db.prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(ASKED_AT_ONCE, String(n));
}

/** True while a note the user asked for, other than one asked for with Write now, waits or is being written. */
function askedLeft(db: StudyDb): boolean {
  return conceptRows(db).some((r) => (r.status === "queued" || r.status === "writing") && r.asked && r.urgent === 0);
}

/** How many notes are written at the same time now: the user's number while notes they asked for are left, else `byItself`. */
export function notesAtOnce(db: StudyDb, byItself: number = WRITE_CONCURRENCY): number {
  const saved = (db.prepare("SELECT value FROM app_options WHERE name = ?").get(ASKED_AT_ONCE) as { value: string } | undefined)?.value;
  const n = saved === undefined ? Number.NaN : Number(saved);
  return isAtOnce(n) && askedLeft(db) ? n : byItself;
}

/** Forgets the user's number once no note they asked for is left, so an ask of another kind later does not bring it back. */
export function forgetAtOnceWhenDone(db: StudyDb): void {
  if (!askedLeft(db)) db.prepare("DELETE FROM app_options WHERE name = ?").run(ASKED_AT_ONCE);
}

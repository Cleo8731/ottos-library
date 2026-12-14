// The events log: one row for each user action or app event (R43), with its real time
// and its study day (R20). A feature's own failure is an event of its own kind ("lesson_failed"). What goes wrong
// outside any feature's handling is an event of the kind "app_error" (logError).
import type { StudyDb } from "./db.ts";
import { systemClock, timestamp, type Clock } from "./clock.ts";
import { studyDayOf } from "./study-day.ts";

/** Saves one event and returns its row id. `data` must be JSON-friendly. */
export function logEvent(db: StudyDb, kind: string, data: Record<string, unknown> = {}, clock: Clock = systemClock): number {
  const at = clock();
  const result = db
    .prepare("INSERT INTO events (at, study_day, kind, data) VALUES (?, ?, ?, ?)")
    .run(timestamp(at), studyDayOf(at), kind, JSON.stringify(data));
  return Number(result.lastInsertRowid);
}

/** What the log keeps of something thrown: its message, and its stack when it has one. */
export function errorFacts(error: unknown): { message: string; detail: string | null } {
  if (error instanceof Error) return { message: error.message, detail: error.stack ?? null };
  return { message: typeof error === "string" ? error : JSON.stringify(error) ?? String(error), detail: null };
}

/**
 * Saves one error no feature handles as its own: `place` says where it happened ("backup", "main", "page",
 * "handler otto:get-note"). The app goes on as it would have; the row is there to find out later what went wrong.
 */
export function logError(db: StudyDb, place: string, error: unknown, clock: Clock = systemClock): number {
  return logEvent(db, "app_error", { place, ...errorFacts(error) }, clock);
}

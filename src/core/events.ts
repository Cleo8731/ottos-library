// The events log: one row for each user action or app event (R43), with its real time
// and its study day (R20).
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

// Open difficulties (RD-42), worked out from the record each time and never stored. A quiz miss ("I don't know"
// included) opens a difficulty, and so does a pass the user ticked as unclear on a review screen. It closes with:
//   - a later unaided pass on the concept (a pass in a later quiz);
//   - a finished re-teach that covers it (a later build);
//   - Continue with its row unticked (`closeRows`);
//   - "The key is wrong", which takes the answer out of the record.
// Each quiz miss also comes back as a relearning review the next day, re-taught or not (RD-10): that is the
// schedule's business, not this file's.
import { timestamp, systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";

export interface OpenDifficulty {
  answerId: number;
  noteId: string;
  /** "pass" only for a pass the user ticked as unclear. */
  outcome: "pass" | "miss" | "idk";
  /** The study day of the sitting that asked it. */
  day: string;
  sessionId: number | null;
}

/**
 * Every open difficulty, oldest first. An answer taken out by "The key is wrong" is never one. A concept's later
 * pass closes the earlier ones, whatever they were; a later miss does not (both stay open, in one row on the screen).
 */
export function openDifficulties(db: StudyDb, noteId?: string): OpenDifficulty[] {
  const rows = db
    .prepare(
      `SELECT a.id, a.note_id, a.outcome, a.study_day, a.session_id
       FROM review_answers a LEFT JOIN review_rows r ON r.answer_id = a.id
       WHERE a.key_wrong = 0 AND a.outcome IN ('pass', 'miss', 'idk')
         AND (a.outcome <> 'pass' OR r.ticked = 1)
         AND r.resolved_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM review_answers b WHERE b.note_id = a.note_id AND b.id > a.id AND b.outcome = 'pass' AND b.key_wrong = 0)
         ${noteId === undefined ? "" : "AND a.note_id = ?"}
       ORDER BY a.id`,
    )
    .all(...(noteId === undefined ? [] : [noteId])) as { id: number; note_id: string; outcome: OpenDifficulty["outcome"]; study_day: string; session_id: number | null }[];
  return rows.map((r) => ({ answerId: r.id, noteId: r.note_id, outcome: r.outcome, day: r.study_day, sessionId: r.session_id }));
}

/**
 * Closes these answers' rows (Continue with the row unticked, a finished re-teach, "The key is wrong"). An answer a
 * screen never showed gets its row here, so the closing is on the record.
 */
export function closeRows(db: StudyDb, answerIds: readonly number[], how: "continue" | "key_wrong" | "reteach", sessionId: number | null, clock: Clock = systemClock): void {
  const at = timestamp(clock());
  for (const id of answerIds) {
    const a = db.prepare("SELECT note_id, session_id FROM review_answers WHERE id = ?").get(id) as { note_id: string; session_id: number | null } | undefined;
    if (a === undefined) continue;
    db.prepare(
      `INSERT INTO review_rows (answer_id, note_id, session_id, seen_at, ticked, note, updated_at, resolved_at, resolved_how)
       VALUES (?, ?, ?, ?, 0, '', ?, ?, ?)
       ON CONFLICT (answer_id) DO UPDATE SET resolved_at = excluded.resolved_at, resolved_how = excluded.resolved_how, updated_at = excluded.updated_at
       WHERE review_rows.resolved_at IS NULL`,
    ).run(id, a.note_id, sessionId ?? a.session_id ?? 0, at, at, at, how);
  }
}

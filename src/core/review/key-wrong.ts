// "The key is wrong" (RD-36): the user says a question's answer key was wrong, so the answer is taken out of the
// evidence everywhere. The answer row stays, marked, with the user's line; everything the app works out from the
// record (the concept's memory state, θ, the due day, the open difficulties) is rebuilt without it:
//   - the concept's state is rebuilt from the answers that remain (history.ts reads only key_wrong = 0);
//   - θ is replayed from the saved θ of the morning of that answer's day, so the later mornings' saved fits go
//     (`dropFitsAfter`, fit.ts);
//   - its open miss closes, the question is dropped for good, and the concept gets a fresh question, written
//     with the mistake told to the writer (queue.ts, `pendingKeyMistake`);
//   - the plan is made again at the next opening (its stamp counts the taken-out answers, plan.ts).
// It is logged, so the rate shows (R43).
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { studyDayOf } from "../study-day.ts";
import type { KeyMistake } from "../../shared/review.ts";
import { closeRows } from "./difficulties.ts";
import { dropFitsAfter } from "./fit.ts";
import { keyInWords } from "../../shared/question-words.ts";
import { reviewQuestionRow, setReviewQuestionState } from "./question-store.ts";
import { loadScheduleContext, schedulesOf } from "./schedule.ts";
import { withoutFigures } from "../../shared/figures.ts";

export interface KeyWrongResult {
  noteId: string;
  /** The user's line, trimmed. */
  line: string;
}

/**
 * Takes one answer out. Returns null when it cannot be: it was not a pass, miss or "I don't know", or it was taken
 * out already. The caller then writes the concept's fresh question (`QuestionQueue.rewriteAfterKeyWrong`).
 */
export function markKeyWrong(db: StudyDb, answerId: number, userLine: string, sessionId: number | null, clock: Clock = systemClock): KeyWrongResult | null {
  const row = db.prepare("SELECT note_id, question_id, study_day, outcome, key_wrong FROM review_answers WHERE id = ?").get(answerId) as
    | { note_id: string; question_id: number | null; study_day: string; outcome: string; key_wrong: number }
    | undefined;
  if (row === undefined || row.key_wrong === 1 || !["pass", "miss", "idk"].includes(row.outcome)) return null;
  const line = userLine.trim();
  const at = clock();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE review_answers SET key_wrong = 1, key_wrong_note = ?, key_wrong_at = ? WHERE id = ?").run(line === "" ? null : line, timestamp(at), answerId);
    closeRows(db, [answerId], "key_wrong", sessionId, clock);
    if (row.question_id !== null) setReviewQuestionState(db, row.question_id, "dropped");
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  // The morning fits after the answer's own morning included it; they are worked out again when next read.
  dropFitsAfter(db, row.study_day);
  // The concept's due day goes back to the one set by its earlier answer (or its lesson), and is kept again if its basis changed.
  schedulesOf(loadScheduleContext(db, studyDayOf(at), clock));
  logEvent(db, "review_key_wrong", { answerId, noteId: row.note_id, outcome: row.outcome, line }, clock);
  return { noteId: row.note_id, line };
}

/**
 * The mistake the concept's next question must be told about: the newest answer taken out by "The key is wrong"
 * after which no question has been written yet. Once a question is written after it, the mistake is told.
 */
export function pendingKeyMistake(db: StudyDb, noteId: string): KeyMistake | undefined {
  const dropped = db
    .prepare("SELECT question_id, key_wrong_note, key_wrong_at FROM review_answers WHERE note_id = ? AND key_wrong = 1 AND question_id IS NOT NULL ORDER BY key_wrong_at DESC, id DESC LIMIT 1")
    .get(noteId) as { question_id: number; key_wrong_note: string | null; key_wrong_at: string } | undefined;
  if (dropped === undefined) return undefined;
  const written = db.prepare("SELECT 1 AS found FROM review_questions WHERE note_id = ? AND written_at > ? AND state <> 'dropped' LIMIT 1").get(noteId, dropped.key_wrong_at) as { found: number } | undefined;
  if (written !== undefined) return undefined;
  const q = reviewQuestionRow(db, dropped.question_id);
  if (q === undefined) return undefined;
  return { stem: withoutFigures(q.written.question.stem), key: keyInWords(q.written.question), userLine: dropped.key_wrong_note ?? "" };
}

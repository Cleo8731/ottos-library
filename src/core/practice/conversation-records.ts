// What Practice keeps about its probing conversations (migration 27, PD-30, PD-31): which attempt a conversation reads, which entry's ladder its
// assessment may move, the ladder step the assessment picked, and whether it is over. The turns, the assessment and the re-teach are in
// Review's tables (probe_turns, probe_assessments, reteaches) under a session of mode 'practice'. Nothing here calls a model.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import type { LadderNext } from "../review/practice-seam.ts";

export interface ConversationRow {
  id: number;
  /** The review_sessions row (mode 'practice') the turns, the assessment and the re-teach hang on. */
  sessionId: number;
  /** The attempt whose work the conversation reads. */
  attemptId: number;
  /** The entry whose ladder the assessment may move: the attempt's own, or a skill a capstone's result named weak. */
  entryId: number;
  findingId: number | null;
  /** The button that started it: "Find what went wrong" (find) or, after Give up, "Teach me" (teach). */
  label: "find" | "teach";
  studyDay: string;
  startedAt: string;
  /** The ladder step the assessment picked; null until it ends. */
  step: LadderNext | null;
  appliedAt: string | null;
  /** A mastered entry's assessment found more than a slip: the rung Back to rung N offers. */
  backRung: number | null;
  backTakenAt: string | null;
  endedAt: string | null;
  endedHow: "finished" | "left" | null;
}

interface Raw {
  id: number;
  session_id: number;
  attempt_id: number;
  entry_id: number;
  finding_id: number | null;
  label: "find" | "teach";
  study_day: string;
  started_at: string;
  step: string | null;
  applied_at: string | null;
  back_rung: number | null;
  back_taken_at: string | null;
  ended_at: string | null;
  ended_how: "finished" | "left" | null;
}

const fromRaw = (r: Raw): ConversationRow => ({
  id: r.id,
  sessionId: r.session_id,
  attemptId: r.attempt_id,
  entryId: r.entry_id,
  findingId: r.finding_id,
  label: r.label,
  studyDay: r.study_day,
  startedAt: r.started_at,
  step: r.step === null ? null : (JSON.parse(r.step) as LadderNext),
  appliedAt: r.applied_at,
  backRung: r.back_rung,
  backTakenAt: r.back_taken_at,
  endedAt: r.ended_at,
  endedHow: r.ended_how,
});

export function conversationBySession(db: StudyDb, sessionId: number): ConversationRow | null {
  const r = db.prepare("SELECT * FROM practice_conversations WHERE session_id = ?").get(sessionId) as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

export function conversationById(db: StudyDb, id: number): ConversationRow | null {
  const r = db.prepare("SELECT * FROM practice_conversations WHERE id = ?").get(id) as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

/** Every conversation about one entry's ladder, oldest first. */
export function conversationsOfEntry(db: StudyDb, entryId: number): ConversationRow[] {
  return (db.prepare("SELECT * FROM practice_conversations WHERE entry_id = ? ORDER BY id").all(entryId) as unknown as Raw[]).map(fromRaw);
}

/** The conversation about one attempt and entry, if one was started (a conversation is started once for each). */
export function conversationFor(db: StudyDb, attemptId: number, entryId: number): ConversationRow | null {
  const r = db.prepare("SELECT * FROM practice_conversations WHERE attempt_id = ? AND entry_id = ?").get(attemptId, entryId) as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

/** The newest Practice conversation that is not over, whatever step it is at; null when none is. Its mode is named: Review's never shows here (PD-31). */
export function openConversation(db: StudyDb): ConversationRow | null {
  const r = db
    .prepare(
      `SELECT c.* FROM practice_conversations c JOIN review_sessions s ON s.id = c.session_id
       WHERE s.mode = 'practice' AND s.step <> 'ended' AND c.ended_at IS NULL ORDER BY c.id DESC LIMIT 1`,
    )
    .get() as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

/** The open conversation about one entry's ladder, which holds the entry's next item until it ends (PD-17, PD-19). */
export function openConversationOfEntry(db: StudyDb, entryId: number): ConversationRow | null {
  const r = db
    .prepare(
      `SELECT c.* FROM practice_conversations c JOIN review_sessions s ON s.id = c.session_id
       WHERE c.entry_id = ? AND s.mode = 'practice' AND s.step <> 'ended' AND c.ended_at IS NULL ORDER BY c.id DESC LIMIT 1`,
    )
    .get(entryId) as Raw | undefined;
  return r === undefined ? null : fromRaw(r);
}

/** Starts a conversation: a session of mode 'practice' (no questions, no ticked rows) and the record of what it is about. */
export function insertConversation(db: StudyDb, c: { attemptId: number; entryId: number; findingId: number | null; label: "find" | "teach" }, clock: Clock = systemClock): ConversationRow {
  const at = clock();
  const session = db
    .prepare("INSERT INTO review_sessions (study_day, began_at, step, queue, mode) VALUES (?, ?, 'conversation', '[]', 'practice')")
    .run(studyDayOf(at), timestamp(at));
  const sessionId = Number(session.lastInsertRowid);
  const saved = db
    .prepare("INSERT INTO practice_conversations (session_id, attempt_id, entry_id, finding_id, label, study_day, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(sessionId, c.attemptId, c.entryId, c.findingId, c.label, studyDayOf(at), timestamp(at));
  return conversationById(db, Number(saved.lastInsertRowid)) as ConversationRow;
}

/** The assessment's ladder step, kept with the conversation. It runs inside the transaction that saves the assessment. */
export function keepStepOf(db: StudyDb, sessionId: number, step: LadderNext): void {
  db.prepare("UPDATE practice_conversations SET step = ? WHERE session_id = ?").run(JSON.stringify(step), sessionId);
}

/** The step was applied to the entry, once. `backRung` is what a mastered entry's assessment offers. */
export function markApplied(db: StudyDb, id: number, backRung: number | null, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_conversations SET applied_at = ?, back_rung = ? WHERE id = ? AND applied_at IS NULL").run(timestamp(clock()), backRung, id);
}

export function markBackTaken(db: StudyDb, id: number, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_conversations SET back_taken_at = ? WHERE id = ? AND back_taken_at IS NULL").run(timestamp(clock()), id);
}

/** The conversation and its session are over: the re-teach was finished, or the user left. */
export function markEnded(db: StudyDb, id: number, how: "finished" | "left", clock: Clock = systemClock): void {
  const row = conversationById(db, id);
  if (row === null) return;
  const at = timestamp(clock());
  db.prepare("UPDATE practice_conversations SET ended_at = ?, ended_how = ? WHERE id = ? AND ended_at IS NULL").run(at, how, id);
  db.prepare("UPDATE review_sessions SET step = 'ended', ended_at = ?, ended_how = ? WHERE id = ? AND step <> 'ended'").run(at, how === "finished" ? "continued" : "conversation_skipped", row.sessionId);
}

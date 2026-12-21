// The Review answers as the schedule keeps them (RD-3, RD-6, RD-12, RD-14, RD-15). The quiz (session.ts)
// shows a question, then the user answers or skips it; each step is one change to the question's row in
// `review_answers`.
//
//   showQuestion    the question is shown: its planned minutes are held against the day's limit (RD-14);
//   answerQuestion  the answer is given: the row keeps the recall the model predicted just before it and the
//                   recall the day's plan used (RD-6), and the due day it set, spread included (RD-12);
//   skipQuestion    the question is skipped: no answer, nothing for the model (RD-4); unskipQuestion is Undo.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import type { Response } from "../../shared/lesson.ts";
import type { DayPlan } from "../../shared/review.ts";
import { dayNumber } from "./days.ts";
import { dropFitsAfter } from "./fit.ts";
import { memoryOf } from "./history.ts";
import { recallOn } from "./memory.ts";
import { loadScheduleContext, schedulesOf } from "./schedule.ts";
import type { TimeFactors } from "./timing.ts";

export interface ShowQuestionArgs {
  extra?: boolean;
  noteId: string;
  /** The `review_questions` row shown. */
  questionId: number;
  /** The sitting it is shown in. */
  sessionId?: number;
  /** The study day its sitting began, which the answer counts on (RD-31). */
  studyDay: string;
  /** The minutes it holds against the day's limit, and the factors they came from (RD-15). */
  minutes: number;
  factors: TimeFactors;
}

/** Records that a question is shown, holding its minutes; returns the answer row's id. */
export function showQuestion(db: StudyDb, args: ShowQuestionArgs, clock: Clock = systemClock): number {
  const saved = db
    .prepare("INSERT INTO review_answers (note_id, question_id, session_id, study_day, shown_at, planned_minutes, time_factors, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(args.noteId, args.questionId, args.sessionId ?? null, args.studyDay, timestamp(clock()), args.minutes, JSON.stringify(args.factors), args.extra ? 1 : 0);
  return Number(saved.lastInsertRowid);
}

export type GivenOutcome = "pass" | "miss" | "idk";

export interface AnswerArgs {
  outcome: GivenOutcome;
  /** What the user gave, kept as shown. */
  response?: Response;
  /** The wrong option or arrangement the response matched, when the question can tell. */
  wrongChoice?: string;
}

export interface AnswerRecorded {
  /** The recall the model predicted just before the answer. */
  predictedRecall: number;
  /** The due day the answer set, or null when it moved nothing (a second answer of the day, RD-3) or the concept is not scheduled. */
  dueDay: string | null;
}

interface ShownRow {
  note_id: string;
  study_day: string;
  outcome: string;
}

/** The recall the day's plan used for a concept, from the day's current plan's trace; null when there is none. */
function plannedRecall(db: StudyDb, day: string, noteId: string): number | null {
  const row = db.prepare("SELECT plan FROM review_plans WHERE study_day = ? AND state = 'current' ORDER BY id DESC LIMIT 1").get(day) as { plan: string } | undefined;
  if (row === undefined) return null;
  return (JSON.parse(row.plan) as DayPlan).trace.find((t) => t.noteId === noteId && t.cut === undefined)?.recall ?? null;
}

/**
 * Records an answer to a question that was shown. The row keeps the predicted recall and the plan's, and, when
 * the answer moved the concept (the first of its day, RD-3), the next due day. An answer on a concept that has
 * no lesson start is refused.
 */
export function answerQuestion(db: StudyDb, answerId: number, args: AnswerArgs, clock: Clock = systemClock): AnswerRecorded {
  const row = db.prepare("SELECT note_id, study_day, outcome FROM review_answers WHERE id = ?").get(answerId) as ShownRow | undefined;
  if (row === undefined) throw new Error(`There is no shown question ${answerId}.`);
  if (row.outcome !== "shown") throw new Error(`Question ${answerId} was already ${row.outcome}.`);

  const before = loadScheduleContext(db, row.study_day, clock);
  const history = before.histories.get(row.note_id);
  if (history === undefined) throw new Error(`${row.note_id} has no lesson start, so it cannot be answered.`);
  const predicted = recallOn(memoryOf(history), dayNumber(row.study_day), before.fit.theta);

  db.prepare("UPDATE review_answers SET outcome = ?, response = ?, wrong_choice = ?, submitted_at = ?, predicted_recall = ?, planned_recall = ? WHERE id = ?").run(
    args.outcome,
    args.response === undefined ? null : JSON.stringify(args.response),
    args.wrongChoice ?? null,
    timestamp(clock()),
    predicted,
    plannedRecall(db, row.study_day, row.note_id),
    answerId,
  );

  // A later morning's θ saved before this answer (one given after 4 a.m. in a sitting that began the day before)
  // left it out, so those mornings are worked out again when next read.
  dropFitsAfter(db, row.study_day);
  // With the answer in the record, the schedule works out the due day it sets and keeps it on this row.
  schedulesOf(loadScheduleContext(db, row.study_day, clock));
  const due = db.prepare("SELECT due_day FROM review_answers WHERE id = ?").get(answerId) as { due_day: string | null };
  logEvent(db, "review_answered", { answerId, noteId: row.note_id, outcome: args.outcome, predictedRecall: predicted, dueDay: due.due_day }, clock);
  return { predictedRecall: predicted, dueDay: due.due_day };
}

/** The question was skipped: it is out for the rest of the day and moves nothing (RD-4, RD-30). */
export function skipQuestion(db: StudyDb, answerId: number, clock: Clock = systemClock): void {
  const changed = db.prepare("UPDATE review_answers SET outcome = 'skipped', submitted_at = ? WHERE id = ? AND outcome = 'shown'").run(timestamp(clock()), answerId);
  if (changed.changes === 0) throw new Error(`Question ${answerId} is not waiting to be answered.`);
}

/** The minutes the questions shown on a study day hold against its limit: every question shown, answered or not (RD-14). */
export function heldMinutes(db: StudyDb, day: string, extra = false): number {
  return (db.prepare("SELECT COALESCE(SUM(planned_minutes), 0) AS minutes FROM review_answers WHERE study_day = ? AND extra = ?").get(day, extra ? 1 : 0) as { minutes: number }).minutes;
}

/** Undo after a Skip (RD-30): the question is shown again and unanswered, holding the minutes it already held. False when it was not skipped. */
export function unskipQuestion(db: StudyDb, answerId: number): boolean {
  return db.prepare("UPDATE review_answers SET outcome = 'shown', submitted_at = NULL WHERE id = ? AND outcome = 'skipped'").run(answerId).changes > 0;
}

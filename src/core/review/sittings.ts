// The sittings in SQLite (RD-29, RD-31): one row for each run of Review, with its step and the questions it holds.
// Nothing is kept for a pause: leaving only stops the window, and the row and the answers say where the user was.
import type { ReviewKind } from "../../shared/review-session.ts";
import { questionFailures, taughtToday } from "./plan.ts";
import { reviewMembership } from "./schedule.ts";
import type { StudyDb } from "../db.ts";

// The step "conversation" holds the probing conversation, "Write my re-teach" and reading the re-teach: which of the three it
// is comes from `conversationEndedAt` and the re-teach's record (probe.ts, reteach.ts). "continued" is also how a sitting ends
// after its re-teach is finished.
export type SittingStep = "quiz" | "review" | "conversation" | "ended";
export type SittingEnd = "continued" | "closed_unfinished" | "nothing_asked" | "conversation_skipped";

export interface SittingRow {
  id: number;
  studyDay: string;
  courseCode: string | null;
  kind: ReviewKind;
  /** The earlier answers on this screen, including passes that cease to be unseen as soon as it opens. */
  earlierAnswers: number[] | null;
  endedHow: SittingEnd | null;
  step: SittingStep;
  /** The note ids the sitting asks, in the order they are served, fixed when it began. */
  queue: string[];
  screenOpenedAt: string | null;
  screenSeconds: number;
  /** When the conversation ended (the Teacher's assessment, or "Teach me now"); null while it goes on. */
  conversationEndedAt: string | null;
  /** Whose conversation this is: Review's sitting, or a Practice conversation (PD-31). */
  mode: "review" | "practice";
}

interface Raw {
  id: number;
  study_day: string;
  course_code: string | null;
  kind: ReviewKind;
  earlier_answers: string | null;
  ended_how: SittingEnd | null;
  step: SittingStep;
  queue: string;
  screen_opened_at: string | null;
  screen_seconds: number;
  conversation_ended_at: string | null;
  mode: "review" | "practice";
}

const fromRaw = (r: Raw): SittingRow => ({
  id: r.id,
  studyDay: r.study_day,
  courseCode: r.course_code,
  kind: r.kind,
  earlierAnswers: r.earlier_answers === null ? null : JSON.parse(r.earlier_answers) as number[],
  endedHow: r.ended_how,
  step: r.step,
  queue: JSON.parse(r.queue) as string[],
  screenOpenedAt: r.screen_opened_at,
  screenSeconds: r.screen_seconds,
  conversationEndedAt: r.conversation_ended_at,
  mode: r.mode,
});

const COLUMNS = "id, study_day, course_code, kind, earlier_answers, ended_how, step, queue, screen_opened_at, screen_seconds, conversation_ended_at, mode";

/**
 * The Review sitting that is not over: the newest one at the quiz, the review screen or the conversation's place. At most one is open.
 * A conversation or a re-teach left open in Practice is a session of mode 'practice' and is never found here (PD-31), so it can never
 * open before Review's quiz.
 */
export function openSitting(db: StudyDb): SittingRow | undefined {
  const raw = db.prepare(`SELECT ${COLUMNS} FROM review_sessions WHERE step <> 'ended' AND mode = 'review' ORDER BY id DESC LIMIT 1`).get() as Raw | undefined;
  return raw === undefined ? undefined : fromRaw(raw);
}

export function sittingById(db: StudyDb, id: number): SittingRow | undefined {
  const raw = db.prepare(`SELECT ${COLUMNS} FROM review_sessions WHERE id = ?`).get(id) as Raw | undefined;
  return raw === undefined ? undefined : fromRaw(raw);
}

/** Only this queue can supply a question, including one left on screen in another sitting of the day. */
export function waitingIn(db: StudyDb, sitting: SittingRow, membership = reviewMembership(db)) {
  const failed = questionFailures(db, sitting.studyDay);
  const taught = taughtToday(db, sitting.studyDay);
  const rows = db.prepare(`SELECT id, note_id, question_id, outcome, extra FROM review_answers
    WHERE study_day = ? AND key_wrong = 0 ORDER BY id`).all(sitting.studyDay) as
    { id: number; note_id: string; question_id: number | null; outcome: string; extra: number }[];
  const touched = new Set(rows.map((r) => r.note_id));
  const queue = new Set(sitting.queue.filter((id) =>
    !failed.has(id) && !taught.has(id) && (sitting.courseCode === null ? membership.has(id) : membership.get(id)?.includes(sitting.courseCode))));
  const shown = rows.filter((r) => r.outcome === "shown" && !!r.extra === (sitting.kind === "extra") && queue.has(r.note_id));
  const unshown = [...queue].filter((id) => !touched.has(id));
  return { shown, unshown, count: shown.length + unshown.length };
}

export function resultOf(db: StudyDb, sessionId: number) {
  const rows = db.prepare("SELECT outcome FROM review_answers WHERE session_id = ? AND key_wrong = 0 AND outcome <> 'shown'").all(sessionId);
  const skipped = rows.filter((r) => r["outcome"] === "skipped").length;
  return { answered: rows.length - skipped, skipped, right: rows.filter((r) => r["outcome"] === "pass").length };
}

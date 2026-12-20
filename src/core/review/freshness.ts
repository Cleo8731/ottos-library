// The out-of-date check at Review's opening (RD-27): a stored question remembers the note's fingerprint and
// the concept's last answer it was written from. Compared with what is there now, for the concepts in today's
// plan only, with no model call. A conversation that found something new about the concept counts too (RD-24,
// RD-38: the writer reads the latest assessment), and so does a change in the level the concept is asked at: a
// course that asks more or less of it, or a lesson that goes deeper (`reviewDepthOf`). A change to About me or a
// goal does not count (the next question written uses the new text).
import type { StudyDb } from "../db.ts";
import { currentWork } from "../teach/waiting-work.ts";
import { lastAnswerId } from "./history.ts";
import { latestAssessment } from "./probe.ts";
import { currentReviewQuestion } from "./question-store.ts";
import { kindMenu } from "./writer-brief.ts";
import { reviewDepthOf } from "./writer-input.ts";

export type OutOfDateReason = "note_changed" | "newer_answer" | "new_assessment" | "depth_changed";

export interface OutOfDate {
  noteId: string;
  questionId: number;
  reason: OutOfDateReason;
}

/**
 * The concepts whose waiting question was written from an older note, before the concept's latest answer or its latest assessment, or at
 * another level than the concept is asked at now.
 * A question already shown to the user (served) stays as it is: they have seen it.
 */
export function outOfDateQuestions(db: StudyDb, studyDir: string, noteIds: readonly string[]): OutOfDate[] {
  const found: OutOfDate[] = [];
  for (const noteId of noteIds) {
    const q = currentReviewQuestion(db, noteId);
    if (q === undefined || q.state !== "ready") continue;
    if (!currentWork(db, studyDir, "review_questions", q.id)) found.push({ noteId, questionId: q.id, reason: "note_changed" });
    else if (q.lastAnswerId !== lastAnswerId(db, noteId)) found.push({ noteId, questionId: q.id, reason: "newer_answer" });
    else if (JSON.stringify(q.input.assessment ?? null) !== JSON.stringify(latestAssessment(db, noteId) ?? null)) found.push({ noteId, questionId: q.id, reason: "new_assessment" });
    // The same kinds of question serve both depths of a pair (an Apply concept is asked at Understand), so a move inside one needs none.
    else if (kindMenu(q.input.depth) !== kindMenu(reviewDepthOf(db, noteId))) found.push({ noteId, questionId: q.id, reason: "depth_changed" });
  }
  return found;
}

/** The concepts with no waiting question, leaving out those whose question could not be written today (they wait for tomorrow, RD-28). */
export function missingQuestions(db: StudyDb, noteIds: readonly string[], failedToday: ReadonlySet<string>): string[] {
  return noteIds.filter((id) => currentReviewQuestion(db, id) === undefined && !failedToday.has(id));
}

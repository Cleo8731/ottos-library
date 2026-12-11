// The out-of-date check at Review's opening (RD-27): a stored question remembers the note's fingerprint and
// the concept's last answer it was written from. Compared with what is there now, for the concepts in today's
// plan only, with no model call. A conversation that found something new about the concept counts too (RD-24,
// RD-38: the writer reads the latest assessment). A change to About me or a goal does not count (the next question
// written uses the new text).
import type { StudyDb } from "../db.ts";
import { noteHash } from "../teach/claims-io.ts";
import { lastAnswerId } from "./history.ts";
import { latestAssessment } from "./probe.ts";
import { currentReviewQuestion } from "./question-store.ts";

export type OutOfDateReason = "note_changed" | "newer_answer" | "new_assessment";

export interface OutOfDate {
  noteId: string;
  questionId: number;
  reason: OutOfDateReason;
}

/**
 * The concepts whose waiting question was written from an older note or before the concept's latest answer.
 * A question already shown to the user (served) stays as it is: they have seen it.
 */
export function outOfDateQuestions(db: StudyDb, studyDir: string, noteIds: readonly string[]): OutOfDate[] {
  const found: OutOfDate[] = [];
  for (const noteId of noteIds) {
    const q = currentReviewQuestion(db, noteId);
    if (q === undefined || q.state !== "ready") continue;
    if (q.noteHash !== noteHash(studyDir, noteId)) found.push({ noteId, questionId: q.id, reason: "note_changed" });
    else if (q.lastAnswerId !== lastAnswerId(db, noteId)) found.push({ noteId, questionId: q.id, reason: "newer_answer" });
    else if (JSON.stringify(q.input.assessment ?? null) !== JSON.stringify(latestAssessment(db, noteId) ?? null)) found.push({ noteId, questionId: q.id, reason: "new_assessment" });
  }
  return found;
}

/** The concepts with no waiting question, leaving out those whose question could not be written today (they wait for tomorrow, RD-28). */
export function missingQuestions(db: StudyDb, noteIds: readonly string[], failedToday: ReadonlySet<string>): string[] {
  return noteIds.filter((id) => currentReviewQuestion(db, id) === undefined && !failedToday.has(id));
}

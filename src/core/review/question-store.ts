// The written Review questions in SQLite (RD-49): a question is kept as shown, with the fingerprint
// of the note it was written from, the answer it was written after, who wrote it, which call, and
// the input it was given. The queue that writes questions ahead and the checks at Review's opening
// (RD-23, RD-27, RD-28) come with the plan, in a later build.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { NoteUses } from "../teach/claim-uses.ts";
import { cleanText } from "../../shared/locate-quote.ts";
import { studyDayOf } from "../study-day.ts";
import type { AuthorTag } from "../calls/author.ts";
import type { ReviewQuestionState, ReviewWriterInput, WrittenReviewQuestion } from "../../shared/review.ts";

export interface StoredReviewQuestion {
  id: number;
  noteId: string;
  noteHash: string;
  lastAnswerId: number | null;
  writtenAt: string;
  studyDay: string;
  callId: number | null;
  author: AuthorTag;
  input: ReviewWriterInput;
  written: WrittenReviewQuestion;
  state: ReviewQuestionState;
}

interface Row {
  id: number;
  note_id: string;
  note_hash: string;
  last_answer_id: number | null;
  written_at: string;
  study_day: string;
  call_id: number | null;
  author: string;
  input: string;
  question: string;
  state: ReviewQuestionState;
}

/** Clean the question on read as well. Evidence cleans its own context after measuring the two sides. */
export function readWrittenQuestion(json: string): WrittenReviewQuestion {
  return JSON.parse(json, (name, value) => typeof value === "string" && name !== "before" && name !== "after" && name !== "url" ? cleanText(value) : value) as WrittenReviewQuestion;
}

const fromRow = (r: Row): StoredReviewQuestion => ({
  id: r.id,
  noteId: r.note_id,
  noteHash: r.note_hash,
  lastAnswerId: r.last_answer_id,
  writtenAt: r.written_at,
  studyDay: r.study_day,
  callId: r.call_id,
  author: JSON.parse(r.author) as AuthorTag,
  input: JSON.parse(r.input) as ReviewWriterInput,
  written: readWrittenQuestion(r.question),
  state: r.state,
});

export interface NewReviewQuestion {
  noteId: string;
  uses: NoteUses;
  /** The note's fingerprint, taken before the call (`noteHash` in src/core/teach/claims-io.ts). */
  noteHash: string;
  /** The concept's last answer when the question was written; null before its first answer. */
  lastAnswerId: number | null;
  callId: number;
  author: AuthorTag;
  input: ReviewWriterInput;
  written: WrittenReviewQuestion;
}

/**
 * Keeps a written question as `ready` and returns its row id. Any earlier question of the same note
 * that was still waiting (ready or served, not answered) is marked replaced: a concept has one
 * current question.
 */
export function saveReviewQuestion(db: StudyDb, q: NewReviewQuestion, clock: Clock = systemClock): number {
  const at = clock();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE review_questions SET state = 'replaced' WHERE note_id = ? AND state IN ('ready', 'served')").run(q.noteId);
    const saved = db
      .prepare(
        `INSERT INTO review_questions (note_id, note_hash, note_uses, last_answer_id, written_at, study_day, call_id, author, input, question, state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready')`,
      )
      .run(q.noteId, q.noteHash, JSON.stringify(q.uses), q.lastAnswerId, timestamp(at), studyDayOf(at), q.callId, JSON.stringify(q.author), JSON.stringify(q.input), JSON.stringify(q.written));
    db.exec("COMMIT");
    return Number(saved.lastInsertRowid);
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function reviewQuestionRow(db: StudyDb, id: number): StoredReviewQuestion | undefined {
  const row = db.prepare("SELECT * FROM review_questions WHERE id = ?").get(id) as Row | undefined;
  return row === undefined ? undefined : fromRow(row);
}

/** The concept's question that is waiting to be asked (ready, or served and not answered), the newest. */
export function currentReviewQuestion(db: StudyDb, noteId: string): StoredReviewQuestion | undefined {
  const row = db.prepare("SELECT * FROM review_questions WHERE note_id = ? AND state IN ('ready', 'served') ORDER BY id DESC LIMIT 1").get(noteId) as Row | undefined;
  return row === undefined ? undefined : fromRow(row);
}

export function setReviewQuestionState(db: StudyDb, id: number, state: ReviewQuestionState): void {
  db.prepare("UPDATE review_questions SET state = ? WHERE id = ?").run(state, id);
}

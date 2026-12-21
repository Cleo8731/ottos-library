// Small pieces for the Review scheduling tests: subjects with a priority, goals, minutes for each weekday,
// started concepts, stored questions and answers, all written straight into a temporary study database.
import type { StudyDb } from "../../src/core/db.ts";
import type { GoalLevel, Priority, WrittenReviewQuestion } from "../../src/shared/review.ts";
import type { Question } from "../../src/shared/lesson.ts";
import { answerQuestion, showQuestion, type GivenOutcome } from "../../src/core/review/answers.ts";
import { rightResponse } from "../../src/shared/lesson.ts";
import { factorsOf, plannedMinutes, DEFAULT_TIMING } from "../../src/core/review/timing.ts";

const CREATED = "2026-11-01T00:00:00Z";

export function addSubject(db: StudyDb, code: string, priority: Priority = "medium", rank?: number): void {
  const position = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS n FROM subjects").get() as { n: number }).n;
  db.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, created_at) VALUES (?, ?, 'taught', ?, ?, ?, ?)").run(code, code.toUpperCase(), position, rank ?? position, priority, CREATED);
  db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) SELECT id, ? FROM goals").run(code);
}

export function setPriority(db: StudyDb, code: string, priority: Priority, rank?: number): void {
  db.prepare("UPDATE subjects SET priority = ? WHERE code = ?").run(priority, code);
  if (rank !== undefined) db.prepare("UPDATE subjects SET rank = ? WHERE code = ?").run(rank, code);
}

export function addGoal(db: StudyDb, goal: { text?: string; dueDate: string | null; level?: GoalLevel; putFirst?: boolean; subjects?: string[]; done?: boolean }): number {
  const position = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS n FROM goals").get() as { n: number }).n;
  const saved = db
    .prepare("INSERT INTO goals (position, name, due_date, created_at, level, put_first, done_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(position, goal.text ?? `Goal ${position}`, goal.dueDate, CREATED, goal.level ?? "strong", goal.putFirst === true ? 1 : 0, goal.done === true ? CREATED : null);
  const id = Number(saved.lastInsertRowid);
  const subjects = goal.subjects ?? (db.prepare("SELECT code FROM subjects").all() as { code: string }[]).map((s) => s.code);
  for (const code of subjects) db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, ?)").run(id, code);
  return id;
}

/** Sets the minutes for each weekday, 0 = Sunday. */
export function setMinutes(db: StudyDb, minutes: readonly number[]): void {
  minutes.forEach((m, weekday) => db.prepare("INSERT INTO study_time (weekday, minutes) VALUES (?, ?) ON CONFLICT (weekday) DO UPDATE SET minutes = excluded.minutes").run(weekday, m));
}

export const sameMinutes = (m: number): number[] => [m, m, m, m, m, m, m];

/** A concept the user started with a lesson on `day`; with a plan entry when `plan` is given. */
export function startConcept(db: StudyDb, noteId: string, day: string, plan?: { subject: string; position: number; depth?: "Reference" | "Recognize" | "Understand" | "Apply"; title?: string }): void {
  db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, ?, ?, 'lesson')").run(noteId, `${day}T10:00:00Z`, day);
  if (plan !== undefined) {
    const key = `k-${noteId}`;
    db.prepare(
      `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'r', '{}', 'done', ?)`,
    ).run(plan.subject, key, noteId, plan.position, plan.title ?? noteId, plan.depth ?? "Understand", CREATED);
  }
}

/** A pick question as the writer would have made it, ready to ask. */
export function pickQuestion(noteId: string, over: { stem?: string; kind?: Question["kind"] } = {}): WrittenReviewQuestion {
  return {
    question: {
      id: `rq-${noteId}`,
      stem: over.stem ?? `What is true of ${noteId}?`,
      kind: over.kind ?? "say what it is",
      source: { type: "computed", how: "x" },
      explanation: "e",
      body: {
        format: "pick",
        options: [
          { id: "o1", text: "The right one", right: true, feedback: "f" },
          { id: "o2", text: "A wrong one", right: false, feedback: "f", lure: "misconception", error: "e" },
          { id: "o3", text: "Another wrong one", right: false, feedback: "f", lure: "other" },
        ],
      },
    },
    citations: {},
  };
}

/** Keeps a ready question for a note, as the writer's store would. Returns its row id. */
export function addQuestion(db: StudyDb, noteId: string, over: { hash?: string; lastAnswerId?: number | null; state?: "ready" | "served"; stem?: string } = {}): number {
  const saved = db
    .prepare("INSERT INTO review_questions (note_id, note_hash, last_answer_id, written_at, study_day, author, input, question, state) VALUES (?, ?, ?, ?, '2026-11-29', '{}', '{}', ?, ?)")
    .run(noteId, over.hash ?? "h", over.lastAnswerId ?? null, CREATED, JSON.stringify(pickQuestion(noteId, over.stem === undefined ? {} : { stem: over.stem })), over.state ?? "ready");
  return Number(saved.lastInsertRowid);
}

/**
 * Shows a question on a day, and answers it ("pass" gives the right response, "miss" the first wrong option, "idk" an "I don't know"); null
 * leaves it shown and not answered. Returns the answer row's id.
 */
export function ask(db: StudyDb, noteId: string, day: string, outcome: GivenOutcome | null, over: { minutes?: number; questionId?: number; stem?: string } = {}): number {
  const questionId = over.questionId ?? addQuestion(db, noteId, over.stem === undefined ? {} : { stem: over.stem });
  const q = pickQuestion(noteId).question;
  const id = showQuestion(db, { noteId, questionId, studyDay: day, minutes: over.minutes ?? plannedMinutes(DEFAULT_TIMING, factorsOf(q, "cd", "Understand")), factors: factorsOf(q, "cd", "Understand") }, () => new Date(`${day}T10:00:00Z`));
  if (outcome !== null) {
    const response = outcome === "pass" ? rightResponse(q) : outcome === "idk" ? ({ kind: "idk" } as const) : ({ kind: "pick", choice: "o2" } as const);
    answerQuestion(db, id, { outcome, response }, () => new Date(`${day}T10:00:30Z`));
  }
  return id;
}

/** Take the leading choice explicitly in tests that exercise the steps inside a sitting. */
export function enterReview(sessions: import("../../src/core/review/session.ts").ReviewSessions, courseCode: string | null = null, keepGoing?: number | "all"): import("../../src/shared/review-session.ts").ReviewView {
  const { active, studyDay } = sessions.overview();
  const id = active?.sessionId ?? sessions.start({ studyDay, courseCode, ...(keepGoing === undefined ? { kind: "planned" } : { kind: "extra", keepGoing }) });
  if (id === null) return { kind: "overview" };
  return sessions.resume(id);
}

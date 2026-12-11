// Each started concept's record as the memory model reads it (RD-1, RD-2, RD-3): the day its lesson
// started it, and its Review answers in the order they were given. A state is rebuilt from this whenever
// it is needed; nothing here is a saved state.
//
// What counts as an answer for the model: a pass, a miss, or "I don't know" (a miss to the model). A
// skipped question, a question shown and not answered, and an answer that "The key is wrong" took out
// (RD-36) are not answers, so they never move anything (RD-4).
import type { StudyDb } from "../db.ts";
import { afterAnswer, startMemory, type AnswerResult, type ConceptMemory } from "./memory.ts";
import { dayNumber } from "./days.ts";

/** A due day kept on the lesson's start or on an answer (RD-12). */
export interface StoredDue {
  /** "YYYY-MM-DD". */
  day: string;
  /** How many days the spread moved it from the model's own day. */
  spread: number;
  /** The target and goal days it was worked out for; a different basis now means it must be worked out again. */
  basis: string;
}

export interface AnswerRecord {
  id: number;
  /** The study day the answer counts on. */
  day: string;
  result: AnswerResult;
  due: StoredDue | null;
}

export interface ConceptHistory {
  noteId: string;
  /** The study day of the lesson that started the concept. */
  startDay: string;
  startDue: StoredDue | null;
  /** The concept's answers in the order they were given. */
  answers: AnswerRecord[];
}

/** An answer that moved a concept: its state before and after, in the order of the day's answers. */
export interface Move {
  noteId: string;
  answerId: number;
  /** The study day, "YYYY-MM-DD", and its day number. */
  day: string;
  dayNumber: number;
  result: AnswerResult;
  before: ConceptMemory;
  after: ConceptMemory;
}

interface StartRow {
  note_id: string;
  study_day: string;
  due_day: string | null;
  due_spread: number | null;
  due_basis: string | null;
}

interface AnswerRow {
  id: number;
  note_id: string;
  study_day: string;
  outcome: "pass" | "miss" | "idk";
  due_day: string | null;
  due_spread: number | null;
  due_basis: string | null;
}

const dueOf = (day: string | null, spread: number | null, basis: string | null): StoredDue | null =>
  day === null ? null : { day, spread: spread ?? 0, basis: basis ?? "" };

/** The record of every started concept, or of the ones named. A concept's answers are ordered by their day, then by when they were given. */
export function loadHistories(db: StudyDb, only?: ReadonlySet<string>): Map<string, ConceptHistory> {
  const histories = new Map<string, ConceptHistory>();
  const starts = db.prepare("SELECT note_id, study_day, due_day, due_spread, due_basis FROM concept_starts").all() as unknown as StartRow[];
  for (const s of starts) {
    if (only !== undefined && !only.has(s.note_id)) continue;
    histories.set(s.note_id, { noteId: s.note_id, startDay: s.study_day, startDue: dueOf(s.due_day, s.due_spread, s.due_basis), answers: [] });
  }
  const answers = db
    .prepare("SELECT id, note_id, study_day, outcome, due_day, due_spread, due_basis FROM review_answers WHERE outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0 ORDER BY study_day, id")
    .all() as unknown as AnswerRow[];
  for (const a of answers) {
    // An answer on a concept with no lesson start is refused by the quiz and ignored here.
    histories.get(a.note_id)?.answers.push({ id: a.id, day: a.study_day, result: a.outcome === "pass" ? "pass" : "miss", due: dueOf(a.due_day, a.due_spread, a.due_basis) });
  }
  return histories;
}

/** The answers of a concept that moved it, with its state before and after each (RD-3: the first answer after each move). */
export function movesOf(history: ConceptHistory): Move[] {
  const moves: Move[] = [];
  let memory = startMemory(dayNumber(history.startDay));
  for (const a of history.answers) {
    const n = dayNumber(a.day);
    const next = afterAnswer(memory, n, a.result);
    if (next === memory) continue;
    moves.push({ noteId: history.noteId, answerId: a.id, day: a.day, dayNumber: n, result: a.result, before: memory, after: next });
    memory = next;
  }
  return moves;
}

/** The concept's state now: its lesson's start moved by every answer that moved it. */
export function memoryOf(history: ConceptHistory): ConceptMemory {
  const last = movesOf(history).at(-1);
  return last === undefined ? startMemory(dayNumber(history.startDay)) : last.after;
}

/** The record row that set the concept's current due day: its last answer that moved it, or its lesson's start. */
export type Mover = { kind: "start"; noteId: string } | { kind: "answer"; id: number };

export function moverOf(history: ConceptHistory): { mover: Mover; due: StoredDue | null } {
  const last = movesOf(history).at(-1);
  if (last === undefined) return { mover: { kind: "start", noteId: history.noteId }, due: history.startDue };
  const row = history.answers.find((a) => a.id === last.answerId);
  return { mover: { kind: "answer", id: last.answerId }, due: row?.due ?? null };
}

/** Keeps a due day on the row that set it. */
export function saveDue(db: StudyDb, mover: Mover, due: StoredDue): void {
  if (mover.kind === "start") {
    db.prepare("UPDATE concept_starts SET due_day = ?, due_spread = ?, due_basis = ? WHERE note_id = ?").run(due.day, due.spread, due.basis, mover.noteId);
  } else {
    db.prepare("UPDATE review_answers SET due_day = ?, due_spread = ?, due_basis = ? WHERE id = ?").run(due.day, due.spread, due.basis, mover.id);
  }
}

/** The concept's last answer that counts (a pass, miss or "I don't know" that was not taken out), or null. Questions are written after it (RD-27). */
export function lastAnswerId(db: StudyDb, noteId: string): number | null {
  const row = db.prepare("SELECT MAX(id) AS id FROM review_answers WHERE note_id = ? AND outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0").get(noteId) as { id: number | null };
  return row.id;
}

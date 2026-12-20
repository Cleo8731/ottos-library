// Weak findings (PD-39, migration 26): when the judge reads a capstone's work and names a skill it used badly, the skill gets a finding.
// A finding counts in the skill's Recent trouble (PD-22), makes the skill's waiting item be written again to aim at it (PD-17), and for a
// mastered skill makes it due for upkeep on the next study day, with "Back to rung N" the user's choice (PD-21). It never moves the
// skill's rung or its FSRS state. Nothing here calls a model.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { NoteStore } from "../notes/store.ts";
import { linkedNotes } from "./overlap.ts";
import { allEntries, entriesOf, rungsOf, type EntryRow, entryById, entryByKey } from "./store.ts";
import type { StudyDb } from "../db.ts";
import { addDays } from "../review/days.ts";
import { studyDayOf } from "../study-day.ts";

export type SettledHow = "back_to_rung" | "know_this";

/** A capstone can expose any course skill. For other courses follow the
 * prerequisite notes of the problem, including those of a capstone's skills. */
export function weakCandidates(db: StudyDb, subject: string, problem?: EntryRow, notes?: NoteStore, earlier = false) {
  const local = entriesOf(db, subject).filter((e) => e.kind === "skill" && e.active);
  const candidates = new Map<number, EntryRow>();
  for (const skill of local) {
    if (problem?.kind !== "skill" || (earlier && skill.position < problem.position)) candidates.set(skill.id, skill);
  }
  if (problem) {
    const notesUsed = problem.noteId ? [problem.noteId] : local.flatMap((e) => problem.needs.includes(e.key) && e.noteId ? [e.noteId] : []);
    const linked = new Set(notesUsed.flatMap((id) => [...linkedNotes(db, id, notes)]));
    for (const skill of allEntries(db)) {
      if (skill.id === problem.id || !skill.noteId || !linked.has(skill.noteId) || candidates.has(skill.id)) continue;
      candidates.set(skill.id, local.find((e) => e.id === skill.id) ?? { ...skill, key: "@" + skill.id });
    }
  }
  return [...candidates.values()].map((e) => ({ key: e.key, title: e.title, rungs: rungsOf(db, e.id).map((r) => r.kind) }));
}

/** A course key names a local skill. A linked skill uses its Library id to
 * avoid collisions between keys in different courses. */
export function namedSkill(db: StudyDb, subject: string, key: string) {
  return /^@\d+$/.test(key) ? entryById(db, Number(key.slice(1))) : entryByKey(db, subject, key);
}

export interface NamedWeak {
  key: string;
  title: string;
  /** The rung the judge says the work went wrong at, kept inside the skill's ladder. */
  rung: number;
  why: string;
  /** The skill's entry when it is on the Practice lists; null when it is named on the result screen only (it is not started yet). */
  entryId: number | null;
  /** Its finding, when it has one. */
  findingId: number | null;
}

export interface WeakRow {
  id: number;
  entryId: number;
  /** The capstone attempt that named the skill. */
  attemptId: number;
  /** The rung the judge says the work went wrong at. */
  rung: number;
  why: string;
  studyDay: string;
  foundAt: string;
  /** The item written to aim at it; null until one is. */
  answeredBy: number | null;
  settledAt: string | null;
  settledHow: SettledHow | null;
}

interface RawWeak {
  id: number;
  entry_id: number;
  attempt_id: number;
  rung: number;
  why: string;
  study_day: string;
  found_at: string;
  answered_by: number | null;
  settled_at: string | null;
  settled_how: SettledHow | null;
}

const fromRaw = (r: RawWeak): WeakRow => ({
  id: r.id,
  entryId: r.entry_id,
  attemptId: r.attempt_id,
  rung: r.rung,
  why: r.why,
  studyDay: r.study_day,
  foundAt: r.found_at,
  answeredBy: r.answered_by,
  settledAt: r.settled_at,
  settledHow: r.settled_how,
});

export function insertWeak(db: StudyDb, w: { entryId: number; attemptId: number; rung: number; why: string }, clock: Clock = systemClock): number {
  const at = clock();
  const r = db.prepare("INSERT INTO practice_weak (entry_id, attempt_id, rung, why, study_day, found_at) VALUES (?, ?, ?, ?, ?, ?)").run(w.entryId, w.attemptId, w.rung, w.why, studyDayOf(at), timestamp(at));
  return Number(r.lastInsertRowid);
}

export function weakById(db: StudyDb, id: number): WeakRow | null {
  const r = db.prepare("SELECT * FROM practice_weak WHERE id = ?").get(id) as RawWeak | undefined;
  return r === undefined ? null : fromRaw(r);
}

/** The findings one capstone attempt made, in the order they were found. */
export function weakOfAttempt(db: StudyDb, attemptId: number): WeakRow[] {
  return (db.prepare("SELECT * FROM practice_weak WHERE attempt_id = ? ORDER BY id").all(attemptId) as unknown as RawWeak[]).map(fromRaw);
}

/** What the item writer is told about a skill's unanswered findings: which capstone found it, and what it found. */
export interface WeakForWriter {
  id: number;
  from: string;
  why: string;
  /** The study day it was found. */
  day: string;
}

export function weakForWriter(db: StudyDb, entryId: number): WeakForWriter[] {
  return (
    db
      .prepare(
        `SELECT w.id AS id, c.title AS title, w.why AS why, w.study_day AS day FROM practice_weak w
         JOIN practice_attempts a ON a.id = w.attempt_id JOIN practice_entries c ON c.id = a.entry_id
         WHERE w.entry_id = ? AND w.answered_by IS NULL AND w.settled_at IS NULL ORDER BY w.id`,
      )
      .all(entryId) as { id: number; title: string; why: string; day: string }[]
  ).map((r) => ({ id: r.id, from: r.title, why: r.why, day: r.day }));
}

/** An item was written with these findings in hand (`weakForWriter`): they are answered. */
export function markWeakAnswered(db: StudyDb, ids: readonly number[], itemId: number): void {
  const mark = db.prepare("UPDATE practice_weak SET answered_by = ? WHERE id = ? AND answered_by IS NULL");
  for (const id of ids) mark.run(itemId, id);
}

export function settleWeak(db: StudyDb, id: number, how: SettledHow, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_weak SET settled_at = ?, settled_how = ? WHERE id = ? AND settled_at IS NULL").run(timestamp(clock()), how, id);
}

/** Undo for I know this: the findings it settled since `since` are open again. */
export function unsettleKnowThis(db: StudyDb, entryId: number, since: string): void {
  db.prepare("UPDATE practice_weak SET settled_at = NULL, settled_how = NULL WHERE entry_id = ? AND settled_how = 'know_this' AND settled_at >= ?").run(entryId, since);
}

/** The user's word on the skill as a whole (I know this): every finding it has is settled. */
export function settleAllWeak(db: StudyDb, entryId: number, how: SettledHow, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_weak SET settled_at = ?, settled_how = ? WHERE entry_id = ? AND settled_at IS NULL").run(timestamp(clock()), how, entryId);
}

/**
 * The first study day a mastered skill is due for upkeep because a capstone found it weak: the day after the oldest finding that the user
 * has not answered (by sending the skill back down, by I know this, or by practising it since). Null when none is waiting.
 */
export function weakDueDay(db: StudyDb, entryId: number): string | null {
  const r = db
    .prepare(
      `SELECT MIN(w.study_day) AS day FROM practice_weak w
       WHERE w.entry_id = ? AND w.settled_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM practice_attempts a WHERE a.entry_id = w.entry_id AND a.finished_at > w.found_at AND a.counted_as <> 'nothing')`,
    )
    .get(entryId) as { day: string | null };
  return r.day === null ? null : addDays(r.day, 1);
}

/** Every entry's weak-due day in one read, for the lists. */
export function weakDueDays(db: StudyDb): Map<number, string> {
  const rows = db
    .prepare(
      `SELECT w.entry_id AS entry_id, MIN(w.study_day) AS day FROM practice_weak w
       WHERE w.settled_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM practice_attempts a WHERE a.entry_id = w.entry_id AND a.finished_at > w.found_at AND a.counted_as <> 'nothing')
       GROUP BY w.entry_id`,
    )
    .all() as { entry_id: number; day: string }[];
  return new Map(rows.map((r) => [r.entry_id, addDays(r.day, 1)]));
}

/** When each entry's findings were made, for Recent trouble: the last attempts and findings together are what it counts. */
export function weakTimes(db: StudyDb): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const r of db.prepare("SELECT entry_id, found_at FROM practice_weak ORDER BY id").all() as { entry_id: number; found_at: string }[]) {
    const list = map.get(r.entry_id) ?? [];
    list.push(r.found_at);
    map.set(r.entry_id, list);
  }
  return map;
}

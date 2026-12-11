// Contests and regrades (PD-28, migration 27): the user may contest a verdict; one live call reads their argument and either keeps the verdict
// with its reason or changes it. The attempt is never edited: a changed verdict is recorded beside the original, and the attempt counts as
// its latest changed regrade says (`attemptsOf` reads it so). A kept verdict is recorded too, so a declined contest may be contested again
// with the earlier one shown (M24.6). Nothing here calls a model.
import type { AuthorTag } from "../calls/author.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import type { PointView } from "../../shared/practice-item.ts";

export type RegradeCount = "pass" | "assisted" | "study" | "miss";

export interface RegradeRow {
  id: number;
  attemptId: number;
  /** What the user argued. */
  argument: string;
  outcome: "kept" | "changed";
  /** The judge's reason, to the user. */
  reason: string;
  /** Changed: the new verdict line, share of key points (null when the result has none) and key points with the new verdict on each. */
  verdict: string | null;
  score: number | null;
  points: PointView[] | null;
  slower: boolean;
  /** Changed: how the attempt counts now. */
  countedAs: RegradeCount | null;
  /** Where the entry stood after this attempt once the regrade was worked in. */
  rungAfter: number | null;
  phaseAfter: string | null;
  callId: number | null;
  author: AuthorTag | null;
  studyDay: string;
  createdAt: string;
}

interface Raw {
  id: number;
  attempt_id: number;
  argument: string;
  outcome: "kept" | "changed";
  reason: string;
  verdict: string | null;
  score: number | null;
  points: string | null;
  slower: number;
  counted_as: RegradeCount | null;
  rung_after: number | null;
  phase_after: string | null;
  call_id: number | null;
  author: string | null;
  study_day: string;
  created_at: string;
}

const fromRaw = (r: Raw): RegradeRow => ({
  id: r.id,
  attemptId: r.attempt_id,
  argument: r.argument,
  outcome: r.outcome,
  reason: r.reason,
  verdict: r.verdict,
  score: r.score,
  points: r.points === null ? null : (JSON.parse(r.points) as PointView[]),
  slower: r.slower === 1,
  countedAs: r.counted_as,
  rungAfter: r.rung_after,
  phaseAfter: r.phase_after,
  callId: r.call_id,
  author: r.author === null ? null : (JSON.parse(r.author) as AuthorTag),
  studyDay: r.study_day,
  createdAt: r.created_at,
});

export interface NewRegrade {
  attemptId: number;
  argument: string;
  outcome: "kept" | "changed";
  reason: string;
  verdict?: string | null;
  score?: number | null;
  points?: PointView[] | null;
  slower?: boolean;
  countedAs?: RegradeCount | null;
  callId?: number | null;
  author?: AuthorTag | null;
}

export function insertRegrade(db: StudyDb, r: NewRegrade, clock: Clock = systemClock): number {
  const at = clock();
  const saved = db
    .prepare(
      `INSERT INTO practice_regrades (attempt_id, argument, outcome, reason, verdict, score, points, slower, counted_as, call_id, author, study_day, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      r.attemptId,
      r.argument,
      r.outcome,
      r.reason,
      r.verdict ?? null,
      r.score ?? null,
      r.points === undefined || r.points === null ? null : JSON.stringify(r.points),
      r.slower === true ? 1 : 0,
      r.countedAs ?? null,
      r.callId ?? null,
      r.author === undefined || r.author === null ? null : JSON.stringify(r.author),
      studyDayOf(at),
      timestamp(at),
    );
  return Number(saved.lastInsertRowid);
}

/** An attempt's contests, oldest first. */
export function regradesOf(db: StudyDb, attemptId: number): RegradeRow[] {
  return (db.prepare("SELECT * FROM practice_regrades WHERE attempt_id = ? ORDER BY id").all(attemptId) as unknown as Raw[]).map(fromRaw);
}

/** Every contest of the attempts of one entry, oldest first, for the entry to be worked out again. */
export function regradesOfEntry(db: StudyDb, entryId: number): RegradeRow[] {
  return (db.prepare("SELECT g.* FROM practice_regrades g JOIN practice_attempts a ON a.id = g.attempt_id WHERE a.entry_id = ? ORDER BY g.id").all(entryId) as unknown as Raw[]).map(fromRaw);
}

/** The regrade an attempt counts as now: its latest changed one, or none when every contest was kept. */
export const latestChange = (regrades: readonly RegradeRow[]): RegradeRow | null => [...regrades].reverse().find((g) => g.outcome === "changed") ?? null;

export function setRegradeAfter(db: StudyDb, id: number, rung: number, phase: string): void {
  db.prepare("UPDATE practice_regrades SET rung_after = ?, phase_after = ? WHERE id = ?").run(rung, phase, id);
}

/**
 * How an attempt counts, as SQL: the latest changed regrade's count, else the attempt's own. A query over attempts that reads `counted_as`
 * for a rule (Recent trouble) reads this instead, so a contest that won changes it too.
 */
export const EFFECTIVE_COUNTED_AS = "COALESCE((SELECT g.counted_as FROM practice_regrades g WHERE g.attempt_id = a.id AND g.outcome = 'changed' ORDER BY g.id DESC LIMIT 1), a.counted_as)";

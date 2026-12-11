// Retention targets, skips and the spread of due days (RD-8 to RD-12).
//
// A concept's target is the recall it may fall to before it is reviewed. Its subject's priority sets it
// (RD-8); a dated goal lifts it until the goal's day (RD-11); each Skip lowers it by an offset that stays when
// the priority changes (RD-9). The offsets are kept in `concept_targets`, one row for each change.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import { GOAL_LEVEL_INFO, PRIORITY_INFO, SKIP_STEP, TARGET_FLOOR, type Priority } from "../../shared/review.ts";
import type { GoalSetting } from "./inputs.ts";

/** Targets and offsets are kept to 4 decimals, so 0.85 less two skips reads 0.79 and not 0.7899999999999999. */
const round = (x: number): number => Math.round(x * 10_000) / 10_000;

/** A subject's own target from its priority; null for Off, which schedules nothing (RD-8). */
export function subjectTarget(priority: Priority): number | null {
  return PRIORITY_INFO[priority].target;
}

/**
 * The target before any skip: the highest of the subject's own and the levels of the dated goals given (the
 * ones covering the subject whose day has not passed, `activeGoals`), RD-11. Null when the subject is Off.
 */
export function baseTarget(priority: Priority, goals: readonly GoalSetting[]): number | null {
  const own = subjectTarget(priority);
  if (own === null) return null;
  return round(Math.max(own, ...goals.map((g) => GOAL_LEVEL_INFO[g.level].target)));
}

/** The target a concept is held to: its base less its skip offset, never below the floor (RD-9, RD-11). */
export function effectiveTarget(base: number, skipOffset: number): number {
  return round(Math.max(TARGET_FLOOR, base - skipOffset));
}

// ---- Skips (RD-9) -----------------------------------------------------------------

/** What made a change to a concept's offset. */
export type OffsetChange = "skip" | "undo" | "back_to_normal" | "see_more_often";

/** The offset of every concept that has one. */
export function skipOffsets(db: StudyDb): Map<string, number> {
  const rows = db.prepare("SELECT note_id, skip_offset FROM concept_targets WHERE id IN (SELECT MAX(id) FROM concept_targets GROUP BY note_id)").all() as { note_id: string; skip_offset: number }[];
  return new Map(rows.map((r) => [r.note_id, r.skip_offset]));
}

/** The concept's current skip offset: 0 until it is skipped. */
export function skipOffset(db: StudyDb, noteId: string): number {
  const row = db.prepare("SELECT skip_offset FROM concept_targets WHERE note_id = ? ORDER BY id DESC LIMIT 1").get(noteId) as { skip_offset: number } | undefined;
  return row?.skip_offset ?? 0;
}

function record(db: StudyDb, noteId: string, kind: OffsetChange, offset: number, clock: Clock): number {
  const at = clock();
  db.prepare("INSERT INTO concept_targets (note_id, changed_at, study_day, kind, skip_offset) VALUES (?, ?, ?, ?, ?)").run(noteId, timestamp(at), studyDayOf(at), kind, offset);
  return offset;
}

/**
 * Skip: lowers the concept's target by 0.03, but never below 0.70, so the offset grows by less when the base
 * target (`base`, as `baseTarget` gives it) is already near the floor. Returns the new offset.
 */
export function skipConcept(db: StudyDb, noteId: string, base: number, clock: Clock = systemClock): number {
  const offset = skipOffset(db, noteId);
  const room = Math.max(0, round(base - TARGET_FLOOR - offset));
  return record(db, noteId, "skip", round(offset + Math.min(SKIP_STEP, room)), clock);
}

/** Undo, right after a Skip: puts the offset back to what it was before that Skip. Does nothing when the last change was not a Skip. */
export function undoSkip(db: StudyDb, noteId: string, clock: Clock = systemClock): number {
  const rows = db.prepare("SELECT kind, skip_offset FROM concept_targets WHERE note_id = ? ORDER BY id DESC LIMIT 2").all(noteId) as { kind: OffsetChange; skip_offset: number }[];
  if (rows[0]?.kind !== "skip") return rows[0]?.skip_offset ?? 0;
  return record(db, noteId, "undo", rows[1]?.skip_offset ?? 0, clock);
}

/** Back to normal: the concept's target is its subject's again. */
export function backToNormal(db: StudyDb, noteId: string, clock: Clock = systemClock): number {
  return record(db, noteId, "back_to_normal", 0, clock);
}

/**
 * See it more often again: raises the target by half the gap to the base target, but by at least one skip's
 * step, and never past the base, so one press undoes a single skip (RD-9). Returns the new offset.
 */
export function seeMoreOften(db: StudyDb, noteId: string, clock: Clock = systemClock): number {
  const offset = skipOffset(db, noteId);
  const raise = Math.min(offset, Math.max(offset / 2, SKIP_STEP));
  return record(db, noteId, "see_more_often", round(offset - raise), clock);
}

// ---- The spread of due days (RD-12) -------------------------------------------------

/**
 * How far a due day may move to even out the load: none for intervals under 4 days, 1 day for 4 to 14 days, and
 * for longer ones up to 5% of the interval, at least 1 and at most 7 days.
 */
export function spreadRadius(intervalDays: number): number {
  if (intervalDays < 4) return 0;
  if (intervalDays <= 14) return 1;
  return Math.min(7, Math.max(1, Math.floor(intervalDays * 0.05)));
}

/** The minutes already held on a day by the reviews due then, and the day's limit (null while no minutes are set). Days are day numbers. */
export interface DayLoad {
  held(day: number): number;
  limit(day: number): number | null;
}

export interface DueChoice {
  /** The due day chosen, as a day number. */
  day: number;
  /** How many days the spread moved it from the model's day (negative: earlier). */
  spread: number;
}

/**
 * Chooses the due day near the model's own (`due`) that keeps days even: the day within the spread radius whose
 * held minutes, with this concept's, are the smallest share of the day's limit (the held minutes themselves
 * while no limit is set). Never a day with 0 minutes, never earlier than the day after the concept last moved,
 * and never later than `ceiling` (the day before a goal's day), and never onto one of `goalDays` (the days of
 * the dated goals covering the concept, RD-11: a due day just after a goal's day may not move back onto it);
 * the nearest day wins a tie, then the earlier. If every day within reach has 0 minutes, the model's own day stays.
 */
export function chooseDueDay(args: { due: number; moved: number; minutes: number; ceiling: number | null; goalDays?: readonly number[]; load: DayLoad }): DueChoice {
  const { due, moved, minutes, ceiling, load } = args;
  const goalDays = new Set(args.goalDays ?? []);
  const radius = spreadRadius(due - moved);
  const earliest = moved + 1;
  const latest = ceiling === null ? Number.POSITIVE_INFINITY : Math.max(earliest, ceiling);
  const candidates: { day: number; use: number }[] = [];
  for (let day = due - radius; day <= due + radius; day++) {
    if (day < earliest || day > latest || (goalDays.has(day) && day !== due)) continue;
    const limit = load.limit(day);
    if (limit === 0) continue;
    candidates.push({ day, use: limit === null ? load.held(day) : (load.held(day) + minutes) / limit });
  }
  if (candidates.length === 0) return { day: due, spread: 0 };
  candidates.sort((a, b) => a.use - b.use || Math.abs(a.day - due) - Math.abs(b.day - due) || a.day - b.day);
  const best = candidates[0] as { day: number };
  return { day: best.day, spread: best.day - due };
}

/**
 * A due day worked out from the model, moved to the day before a dated goal's day when it would fall on it
 * (RD-11), with the latest day the spread may use. `goalDays` are the day numbers of the active goals covering
 * the concept's subject; the one that matters is the first on or after the due day. The review never moves
 * earlier than the day after the concept last moved.
 */
export function beforeGoalDay(due: number, moved: number, goalDays: readonly number[]): { due: number; ceiling: number | null } {
  const next = goalDays.filter((g) => g >= due).sort((a, b) => a - b)[0];
  if (next === undefined) return { due, ceiling: null };
  return { due: due === next ? Math.max(moved + 1, next - 1) : due, ceiling: next - 1 };
}

// ---- A first review before a goal's day ------------------------------------------------

/** The days, as day numbers from `from` to `to`, a concept's first review must fall in. */
export interface FirstReviewWindow {
  from: number;
  to: number;
}

/**
 * Every concept a dated goal covers is reviewed at least once before the goal's day (the user, 2026-12-07). A concept with no review
 * yet whose due day (`due`, after `beforeGoalDay`) falls on or after the first of `goalDays` that comes after its last move gets a
 * window: from the day after it last moved (today at the earliest) to the day before that goal's day. The memory model alone can put
 * the first review after the goal: a concept just started holds its recall above the target for a few days. Null when the concept has
 * had a review, its due day comes before the goal's day anyway, or no day is left before the goal's day.
 */
export function firstReviewWindow(args: { due: number; moved: number; today: number; goalDays: readonly number[]; reviewed: boolean }): FirstReviewWindow | null {
  const { due, moved, today, goalDays, reviewed } = args;
  if (reviewed) return null;
  const goal = goalDays.filter((g) => g > moved).sort((a, b) => a - b)[0];
  if (goal === undefined || due < goal) return null;
  const from = Math.max(moved + 1, today);
  const to = goal - 1;
  return from <= to ? { from, to } : null;
}

/**
 * The day in a first-review window (`firstReviewWindow`) for a concept whose review takes `minutes`: the earliest day whose limit still
 * holds it, so these reviews come as early as the minutes allow and leave the last days before the goal lighter. With no day that
 * holds it, the day whose held minutes are the smallest share of its limit (the earlier on a tie); while no minutes are set, the
 * least held day. A day with 0 minutes is never chosen; when every day in the window has 0 minutes, the window's last day is used.
 * `spread` is measured from `due`, the day the model and RD-11 gave.
 */
export function chooseFirstReviewDay(args: { window: FirstReviewWindow; due: number; minutes: number; load: DayLoad }): DueChoice {
  const { window, due, minutes, load } = args;
  const open: { day: number; use: number }[] = [];
  for (let day = window.from; day <= window.to; day++) {
    const limit = load.limit(day);
    if (limit === 0) continue;
    if (limit !== null && load.held(day) + minutes <= limit + 1e-9) return { day, spread: day - due };
    open.push({ day, use: limit === null ? load.held(day) : (load.held(day) + minutes) / limit });
  }
  open.sort((a, b) => a.use - b.use || a.day - b.day);
  const day = open[0]?.day ?? window.to;
  return { day, spread: day - due };
}

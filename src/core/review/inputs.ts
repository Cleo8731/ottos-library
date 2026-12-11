// What the plan reads that the user sets: each subject's priority and rank, the goals with the subjects they
// serve, and the minutes for each weekday (RD-8, RD-11, RD-13, RD-46). The Goals page edits
// these; this reads them with the design's defaults (Medium priority, no goals, no
// minutes), so the plan works from the start.
import type { StudyDb } from "../db.ts";
import { PRIORITIES, type GoalLevel, type Priority } from "../../shared/review.ts";
import type { SubjectScope } from "../../shared/goal-scope.ts";
import type { GoalKind } from "../../shared/goals.ts";
import { weekdayOf } from "./days.ts";
import { coveredByPart, readScopes } from "./scope.ts";

export interface SubjectSetting {
  code: string;
  name: string;
  priority: Priority;
  /** Place in the one ranked list of subjects; a lower number is ranked higher (RD-22). */
  rank: number;
}

export function readSubjects(db: StudyDb): SubjectSetting[] {
  const rows = db.prepare("SELECT code, name, priority, rank FROM subjects ORDER BY rank, position").all() as { code: string; name: string; priority: string; rank: number }[];
  return rows.map((r) => ({ code: r.code, name: r.name, priority: (PRIORITIES as readonly string[]).includes(r.priority) ? (r.priority as Priority) : "medium", rank: r.rank }));
}

export interface GoalSetting {
  id: number;
  name: string;
  /** What the goal is for or covers, in the user's words; empty when they wrote none. */
  description: string;
  /** The goal's day, "YYYY-MM-DD"; null for an undated goal, which has no level and lifts nothing. */
  dueDate: string | null;
  level: GoalLevel;
  putFirst: boolean;
  /** The goal was marked Done: it stops shaping plans. */
  done: boolean;
  /** The codes of the subjects the goal serves. */
  subjects: string[];
  /** Exam, Interview or Other (PD-40). */
  kind: GoalKind;
  /** What the goal covers in each subject it serves, as the user ticked it (PD-41). */
  scopes: ReadonlyMap<string, SubjectScope>;
  /**
   * For each subject the goal covers only part of: the keys of the plan's concepts it covers now, worked out from the plan as it stands.
   * A subject the goal covers whole has no entry.
   */
  partOf: ReadonlyMap<string, ReadonlySet<string>>;
}

export function readGoals(db: StudyDb): GoalSetting[] {
  const rows = db.prepare("SELECT id, name, description, due_date, level, put_first, kind, done_at FROM goals ORDER BY position").all() as {
    id: number;
    name: string;
    description: string;
    due_date: string | null;
    level: GoalLevel;
    put_first: number;
    kind: GoalKind;
    done_at: string | null;
  }[];
  const links = db.prepare("SELECT goal_id, subject_code FROM goal_subjects").all() as { goal_id: number; subject_code: string }[];
  const scopes = readScopes(db);
  return rows.map((g) => {
    const own = scopes.get(g.id) ?? new Map<string, SubjectScope>();
    return {
      id: g.id,
      name: g.name,
      description: g.description,
      dueDate: g.due_date,
      level: g.level,
      putFirst: g.put_first === 1,
      done: g.done_at !== null,
      subjects: links.filter((l) => l.goal_id === g.id).map((l) => l.subject_code),
      kind: g.kind,
      scopes: own,
      partOf: coveredByPart(db, own),
    };
  });
}

/**
 * The dated goals that still shape plans on `today` for a subject: dated, not Done, with a day that has not
 * passed (the lift stops from the day after the goal's date, RD-11) and serving the subject. Scope is not read here:
 * `goalsCovering` is the question about one concept.
 */
export function activeGoals(goals: readonly GoalSetting[], subject: string, today: string): GoalSetting[] {
  return goals.filter((g) => g.dueDate !== null && !g.done && g.dueDate >= today && g.subjects.includes(subject));
}

/** True when the goal covers the concept: it serves the subject, and either covers all of it or ticks the concept (PD-41). `keys` are the plan's keys for the concept in that subject; null when the concept is in no plan. */
export function goalCovers(goal: GoalSetting, subject: string, keys: readonly string[] | null): boolean {
  if (!goal.subjects.includes(subject)) return false;
  const part = goal.partOf.get(subject);
  return part === undefined || (keys !== null && keys.some((k) => part.has(k)));
}

/**
 * The one question both Review and Practice ask (PD-41, PD-37 item 7): which dated goals still shape plans on `today` and cover this
 * concept of `subject`? A goal that covers all of the subject covers every concept; a goal that covers only part covers the concepts
 * it ticks. `keys` are the plan's keys for the concept in that subject (a capstone, which is no one concept, gives the keys of the
 * skills it needs and is covered when any of them is); null for a concept no plan holds, which only a goal covering all of the subject reaches.
 */
export function goalsCovering(goals: readonly GoalSetting[], subject: string, keys: readonly string[] | null, today: string): GoalSetting[] {
  return activeGoals(goals, subject, today).filter((g) => goalCovers(g, subject, keys));
}

/** The minutes the user gave each weekday (0 = Sunday), or null before they have set any (RD-13). */
export function readStudyTime(db: StudyDb): number[] | null {
  const rows = db.prepare("SELECT weekday, minutes FROM study_time").all() as { weekday: number; minutes: number }[];
  if (rows.length === 0) return null;
  const minutes = [0, 0, 0, 0, 0, 0, 0];
  for (const r of rows) minutes[r.weekday] = r.minutes;
  return minutes;
}

/** The day's limit in minutes, or null while the user has set no minutes. A weekday with no row is 0. */
export function limitFor(studyTime: readonly number[] | null, day: string): number | null {
  return studyTime === null ? null : (studyTime[weekdayOf(day)] ?? 0);
}

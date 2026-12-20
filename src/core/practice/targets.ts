// Upkeep uses the highest active course or goal target for the skill.
// Review's Skip applies only to Review (the user, 2026-12-19).
import type { StudyDb } from "../db.ts";
import { goalsCovering, readGoals, readSubjects, type GoalSetting, type SubjectSetting } from "../review/inputs.ts";
import { baseTarget } from "../review/targets.ts";
import { entryConceptKeys } from "./goal-scope.ts";
import { allEntries, type EntryRow } from "./store.ts";

/** What the targets read, loaded once for a pass over many entries. */
export interface TargetContext {
  today: string;
  subjects: ReadonlyMap<string, SubjectSetting>;
  goals: readonly GoalSetting[];
  holders: ReadonlyMap<number, EntryRow[]>;
}

export function loadTargetContext(db: StudyDb, today: string, entries = allEntries(db)): TargetContext {
  return { today, subjects: new Map(readSubjects(db).map((s) => [s.code, s])), goals: readGoals(db), holders: new Map(entries.map((e) => [e.id, e.courses])) };
}

/** Each course contributes its own priority and only goals that cover its own key. Off contributes nothing. */
export function entryTarget(ctx: TargetContext, entry: Pick<EntryRow, "subject" | "conceptKey" | "needs" | "noteId"> & { id?: number }): number | null {
  const holders = entry.id === undefined ? [entry] : ctx.holders.get(entry.id) ?? [];
  let base: number | null = null;
  for (const course of holders) {
    const subject = course.subject === null ? undefined : ctx.subjects.get(course.subject);
    if (subject === undefined) continue;
    const target = baseTarget(subject.priority, goalsCovering(ctx.goals, subject.code, entryConceptKeys(course), ctx.today));
    if (target !== null && (base === null || target > base)) base = target;
  }
  return base;
}

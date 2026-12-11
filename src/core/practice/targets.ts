// The retention target an entry is held to (PD-21): the concept's effective target as Review works it out (RD-8 to RD-11): the subject's
// priority figure, raised by a dated goal that covers the concept (PD-41), less the concept's skip offset. A capstone has no concept of its
// own and takes its subject's skip (none); a goal covers it when it covers any skill it needs. The covering goals come from the one question
// Review asks too (`goalsCovering`, review/inputs.ts).
import type { StudyDb } from "../db.ts";
import { goalsCovering, readGoals, readSubjects, type GoalSetting, type SubjectSetting } from "../review/inputs.ts";
import { baseTarget, effectiveTarget, skipOffsets } from "../review/targets.ts";
import { entryConceptKeys } from "./goal-scope.ts";
import type { EntryRow } from "./store.ts";

/** What the targets read, loaded once for a pass over many entries. */
export interface TargetContext {
  today: string;
  subjects: ReadonlyMap<string, SubjectSetting>;
  goals: readonly GoalSetting[];
  /** Each concept's skip offset, by note id. */
  offsets: ReadonlyMap<string, number>;
}

export function loadTargetContext(db: StudyDb, today: string): TargetContext {
  return { today, subjects: new Map(readSubjects(db).map((s) => [s.code, s])), goals: readGoals(db), offsets: skipOffsets(db) };
}

/** The entry's effective target, or null when its subject is Off (nothing is scheduled for it). */
export function entryTarget(ctx: TargetContext, entry: Pick<EntryRow, "subject" | "conceptKey" | "needs" | "noteId">): number | null {
  const subject = entry.subject === null ? undefined : ctx.subjects.get(entry.subject);
  if (subject === undefined) return null;
  const base = baseTarget(subject.priority, goalsCovering(ctx.goals, subject.code, entryConceptKeys(entry), ctx.today));
  if (base === null) return null;
  return effectiveTarget(base, entry.noteId === null ? 0 : (ctx.offsets.get(entry.noteId) ?? 0));
}

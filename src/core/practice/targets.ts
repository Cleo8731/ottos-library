// The retention target an entry is held to (PD-21): the concept's effective target as Review works it out (RD-8 to RD-11): the subject's
// priority figure, raised by a dated goal that covers the concept (PD-41). A capstone has no concept of its
// own and takes its subject's skip (none); a goal covers it when it covers any skill it needs. The covering goals come from the one question
// Review asks too (`goalsCovering`, review/inputs.ts).
import type { StudyDb } from "../db.ts";
import { goalsCovering, readGoals, readSubjects, type GoalSetting, type SubjectSetting } from "../review/inputs.ts";
import { baseTarget, effectiveTarget, skipOffsets } from "../review/targets.ts";
import { entryConceptKeys } from "./goal-scope.ts";
import { allEntries, sharedNotes, workByKey, type EntryRow } from "./store.ts";

/** What the targets read, loaded once for a pass over many entries. */
export interface TargetContext {
  today: string;
  subjects: ReadonlyMap<string, SubjectSetting>;
  goals: readonly GoalSetting[];
  /** Each concept's skip offset, by note id. */
  offsets: ReadonlyMap<string, number>;
  work: ReturnType<typeof workByKey>;
}

export function loadTargetContext(db: StudyDb, today: string, entries = allEntries(db)): TargetContext {
  const offsets = skipOffsets(db);
  // On a note held by several courses, Skip changes only Review (the user, 2026-12-19). Even a course without a skill counts here.
  for (const note of sharedNotes(db)) offsets.delete(note);
  return { today, subjects: new Map(readSubjects(db).map((s) => [s.code, s])), goals: readGoals(db), offsets, work: workByKey(entries) };
}

/** Each course contributes its own priority and only goals that cover its own key. Off contributes nothing. */
export function entryTarget(ctx: TargetContext, entry: Pick<EntryRow, "subject" | "conceptKey" | "needs" | "noteId">): number | null {
  const work = entry.conceptKey === null ? undefined : ctx.work(entry.subject, entry.conceptKey);
  let base: number | null = null;
  for (const course of work?.courses ?? [entry]) {
    const subject = course.subject === null ? undefined : ctx.subjects.get(course.subject);
    if (subject === undefined) continue;
    const target = baseTarget(subject.priority, goalsCovering(ctx.goals, subject.code, entryConceptKeys(course), ctx.today));
    if (target !== null && (base === null || target > base)) base = target;
  }
  if (base === null) return null;
  return effectiveTarget(base, entry.noteId === null ? 0 : (ctx.offsets.get(entry.noteId) ?? 0));
}

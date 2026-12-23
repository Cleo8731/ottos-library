// Practice's side of "which schedules cover this concept?" (PD-41). The question itself is answered once, in `review/inputs.ts`
// (`goalsCovering`), for Review and Practice alike. Here is what Practice adds: which concepts an entry stands for, which of the covering
// schedules an entry sits under in a list's first tier, and what a problem's writer is told of them.
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import { goalCovers, readGoals, type GoalSetting } from "../review/inputs.ts";
import { allEntries, type EntryRow } from "./store.ts";

/**
 * The plan's keys of the concepts an entry stands for: a skill's own concept; a capstone's is the skills it needs, since it is no one
 * concept (it is covered when any skill it needs is). Null when the entry has no concept.
 */
export function entryConceptKeys(entry: Pick<EntryRow, "conceptKey" | "needs">): string[] | null {
  if (entry.conceptKey !== null) return [entry.conceptKey];
  return entry.needs.length > 0 ? entry.needs : null;
}

/** What the user prepares for with an entry, in their words: each open schedule that covers it, by its name, its kind and its description. */
export function preparingWith(db: StudyDb, entry: EntryRow): string[] {
  const today = studyDayOf(new Date());
  // Each course that shares the skill knows it by a key of its own.
  const courses = allEntries(db, true).find((e) => e.id === entry.id)?.courses ?? [entry];
  return readGoals(db)
    .filter((g) => !g.done && (g.dueDate === null || g.dueDate >= today) && courses.some((c) => c.subject !== null && goalCovers(g, c.subject, entryConceptKeys(c))))
    .map((g) => `${g.name}${g.kind === "other" ? "" : ` (${g.kind})`}${g.description.trim() === "" ? "" : `: ${g.description.trim()}`}`);
}

/** The schedule an entry sits under in a list's first tier: of those that cover it, the one with the nearer date (PD-22). Null when none covers it. */
export function nearestGoal(covering: readonly GoalSetting[]): GoalSetting | null {
  let best: GoalSetting | null = null;
  for (const g of covering) {
    if (g.dueDate === null) continue;
    if (best === null || (best.dueDate as string) > g.dueDate || ((best.dueDate as string) === g.dueDate && best.id > g.id)) best = g;
  }
  return best;
}

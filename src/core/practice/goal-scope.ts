// Practice's side of "which goals cover this concept?" (PD-41). The question itself is answered once, in `review/inputs.ts`
// (`goalsCovering`), for Review and Practice alike. Here is what Practice adds: which concepts an entry stands for, and which of the
// covering goals an entry sits under in a list's first tier.
import type { GoalSetting } from "../review/inputs.ts";
import type { EntryRow } from "./store.ts";

/**
 * The plan's keys of the concepts an entry stands for: a skill's own concept; a capstone's is the skills it needs, since it is no one
 * concept (it is covered when any skill it needs is). Null when the entry has no concept.
 */
export function entryConceptKeys(entry: Pick<EntryRow, "conceptKey" | "needs">): string[] | null {
  if (entry.conceptKey !== null) return [entry.conceptKey];
  return entry.needs.length > 0 ? entry.needs : null;
}

/** The goal an entry sits under in a list's first tier: of the goals that cover it, the one with the nearer date (PD-22). Null when none covers it. */
export function nearestGoal(covering: readonly GoalSetting[]): GoalSetting | null {
  let best: GoalSetting | null = null;
  for (const g of covering) {
    if (g.dueDate === null) continue;
    if (best === null || (best.dueDate as string) > g.dueDate || ((best.dueDate as string) === g.dueDate && best.id > g.id)) best = g;
  }
  return best;
}

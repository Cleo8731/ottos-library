// The progress line for each goal (RD-45), worked out from today's memory state with no more reviews and no
// simulation:
//   - one figure for every goal, dated or not: the average of today's recall over the goal's concepts (the ones its scope covers,
//     PD-41), each concept counted once across the goal's subjects, a concept not started counting 0, dropped and Reference concepts left
//     out ("Interviews · Ready today: 24%");
//   - for a dated goal, three counts at its day: how many concepts are ready (known well enough on the day for the
//     goal's level even with no more reviews), how many need reviews before then, and how many are not started;
//   - for an undated goal: how many concepts are started and how many are not.
// There is never a count of overdue reviews and no "on track" verdict. A goal marked Done has no line, and a dated
// goal whose day has passed has its card on Home instead.
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { GOAL_LEVEL_INFO } from "../../shared/review.ts";
import type { GoalProgress } from "../../shared/review-session.ts";
import type { Depth } from "../../shared/courses.ts";
import { highestDepth } from "../librarian/lenses.ts";
import { dayNumber } from "./days.ts";
import { memoryOf } from "./history.ts";
import { recallOn } from "./memory.ts";
import { goalCovers } from "./inputs.ts";
import { loadScheduleContext } from "./schedule.ts";

/** Recall is a probability worked out in floating point; a concept exactly at its level counts as ready. */
const EPS = 1e-9;

/** The goals' progress lines, in the goals list's order. */
export function goalProgress(db: StudyDb, today: string, clock: Clock = systemClock): GoalProgress[] {
  const ctx = loadScheduleContext(db, today, clock);
  // A note several courses hold is one concept (SN-9): it counts for every goal that covers any of its courses, and it is left out
  // only when no course gives it more than Reference.
  const rows = db.prepare("SELECT note_id, subject_code, key, depth FROM plan_concepts WHERE status <> 'dropped'").all() as { note_id: string; subject_code: string; key: string; depth: Depth }[];
  const depths = new Map<string, Depth[]>();
  for (const r of rows) depths.set(r.note_id, [...(depths.get(r.note_id) ?? []), r.depth]);
  const concepts = rows.filter((r) => highestDepth(depths.get(r.note_id) ?? []) !== "Reference");
  const lines: GoalProgress[] = [];
  for (const goal of ctx.goals) {
    if (goal.done || (goal.dueDate !== null && goal.dueDate < today)) continue;
    const notes = [...new Set(concepts.filter((c) => goalCovers(goal, c.subject_code, [c.key])).map((c) => c.note_id))];
    if (notes.length === 0) continue;
    const memories = notes.map((id) => {
      const history = ctx.histories.get(id);
      return history === undefined ? null : memoryOf(history);
    });
    const recalls = memories.map((m) => (m === null ? 0 : recallOn(m, ctx.todayNumber, ctx.fit.theta)));
    const started = memories.filter((m) => m !== null).length;
    const line: GoalProgress = {
      goalId: goal.id,
      name: goal.name,
      readyToday: recalls.reduce((sum, r) => sum + r, 0) / notes.length,
      dated: null,
      undated: null,
    };
    if (goal.dueDate === null) {
      line.undated = { started, notStarted: notes.length - started };
    } else {
      const target = GOAL_LEVEL_INFO[goal.level].target;
      const onTheDay = dayNumber(goal.dueDate);
      const ready = memories.filter((m) => m !== null && recallOn(m, onTheDay, ctx.fit.theta) >= target - EPS).length;
      line.dated = { date: goal.dueDate, level: goal.level, target, ready, needReviews: started - ready, notStarted: notes.length - started };
    }
    lines.push(line);
  }
  return lines;
}

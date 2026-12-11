// How well the user remembers each note today, for the graph's colours (M36.1): the memory model's recall for a
// note the user has started (RD-45), and "due" when its review is due today or earlier. A note never started is
// "never studied".
import type { StudyDb } from "../db.ts";
import type { RecallState } from "../../shared/notes.ts";
import { memoryOf } from "../review/history.ts";
import { recallOn } from "../review/memory.ts";
import { loadScheduleContext, schedulesOf } from "../review/schedule.ts";
import { studyDayOf } from "../study-day.ts";

/** The recall state of each note id today. */
export function recallStates(db: StudyDb, ids: readonly string[], now: Date): Record<string, RecallState> {
  const today = studyDayOf(now);
  const ctx = loadScheduleContext(db, today, () => now);
  const schedules = schedulesOf(ctx);
  return Object.fromEntries(
    ids.map((id): [string, RecallState] => {
      const history = ctx.histories.get(id);
      if (history === undefined) return [id, { kind: "never" }];
      const due = schedules.get(id)?.dueDay;
      return [id, { kind: "studied", recall: recallOn(memoryOf(history), ctx.todayNumber, ctx.fit.theta), due: due !== undefined && due <= today }];
    }),
  );
}

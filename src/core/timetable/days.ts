// Which day a row of a timetable shows, and the order the rows are listed in. The page (view.ts) and the class's pace (pace.ts)
// both go by these, so they never disagree.
//
// Which day a row shows:
//   - an exam linked to a goal shows the goal's day, so the timetable and the Goals page never disagree;
//   - a day the user typed always shows;
//   - a day read from a file shows unless the user said the files are not their own class's for this term;
//   - a row with a week number and no day shows the day its week starts. The app works that day out from a row of the files that
//     has both a week number and a day; when no row has both, the user is asked which day week 1 starts.
import type { GoalSetting } from "../review/inputs.ts";
import { addDays } from "../../shared/timetable.ts";
import type { Entry, TimetableRecord } from "./store.ts";

/** What decides the days a timetable shows: the user's word on the files' dates, and the day week 1 starts. */
export type DayRules = Pick<TimetableRecord, "own" | "weekOne">;

/**
 * The rules for a timetable's days. The day week 1 starts is the one the user gave; without one it is worked out from the first
 * row the files give both a week number and a day for, so a file that dates most of its weeks is not asked about.
 */
export function dayRules(record: DayRules, entries: readonly Entry[]): DayRules {
  if (record.weekOne !== null) return { own: record.own, weekOne: record.weekOne };
  const anchor = entries.find((e) => e.week !== null && e.readDate !== null);
  return { own: record.own, weekOne: anchor === undefined ? null : addDays(anchor.readDate as string, -7 * ((anchor.week as number) - 1)) };
}

/** The day a row shows, and whether it was worked out from the row's week number. `record` is the timetable's rules (`dayRules`). */
export function shownDay(entry: Entry, record: DayRules, goal: GoalSetting | null): { date: string | null; dateEnd: string | null; fromWeek: boolean } {
  if (goal !== null) return { date: goal.dueDate, dateEnd: null, fromWeek: false };
  if (entry.date !== null && (entry.byUser || record.own !== false)) return { date: entry.date, dateEnd: entry.dateEnd, fromWeek: false };
  if (entry.week !== null && record.weekOne !== null && record.own === true) return { date: addDays(record.weekOne, 7 * (entry.week - 1)), dateEnd: null, fromWeek: true };
  return { date: null, dateEnd: null, fromWeek: false };
}

/**
 * The rows in the order the page lists them: by day, and a row with no day stays right after the row before it in the file's
 * order, so a week with no date keeps its place between its neighbours.
 */
export function inOrder<T extends { date: string | null }>(rows: readonly T[]): T[] {
  let last = "";
  return rows
    .map((row, at) => {
      if (row.date !== null) last = row.date;
      return { row, key: last, at };
    })
    .sort((a, b) => a.key.localeCompare(b.key) || a.at - b.at)
    .map((x) => x.row);
}

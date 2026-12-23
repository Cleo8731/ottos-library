// The pace of a class on its timetable (milestone 5b, step 6, part two): which topics the class has covered by today. In a
// course learned in class the notes of a topic start once the class has covered it (librarian/in-class.ts), so a textbook given on
// the first day is studied at the class's pace and not all at once. Nothing here changes the study record.
//
// A topic counts as covered from the day after its last day. Its last day is the end of its span of days; for a row that stands
// for a whole week (it has a week number and is the only topic of that week, or its day was worked out from the week number) it is
// the week's seventh day; otherwise it is the row's one day. A topic with no day follows the dated topic before it, and one with
// none before it counts as covered: a timetable never holds back what it gives no day for.
//
// "Start now" starts a topic's notes and says nothing about the class: the topic stays one the class has not covered (the user,
// 2026-12-22). "Covered through here" says where the class really is and moves every later day by one shift: a class that is a week
// behind stays a week behind, so the user says it once.
import type { StudyDb } from "../db.ts";
import { addDays, daysBetween } from "../../shared/timetable.ts";
import { dayRules, inOrder, shownDay } from "./days.ts";
import { entriesOf, timetableOf, type Entry } from "./store.ts";

/** One topic of a timetable with where the class stands on it. */
export interface PacedTopic {
  id: number;
  title: string;
  /** The topic's first day; null when it has none. */
  firstDay: string | null;
  /** The day it counts as covered when the class runs on the timetable's days; null when no dated topic comes before it. */
  baseDay: string | null;
  /** The day it counts as covered, with the class's shift; null when `baseDay` is. */
  coverDay: string | null;
  /** True when the class has covered the topic. */
  covered: boolean;
  /** True when the user started the topic's notes by "Start now", whether or not the class has covered it since. */
  started: boolean;
  /** The keys of the plan's concepts the topic teaches. */
  concepts: string[];
}

export interface Pace {
  /** How many days the class runs behind the timetable's days (ahead, when negative). */
  shift: number;
  /** The topics in the order the page lists them. */
  topics: PacedTopic[];
  /**
   * The concepts that wait for the class, by key, each with the topic it waits for. A concept waits when the timetable places it
   * on at least one topic, the class has covered none of them and the user started none of them; of several, it waits for the one
   * covered first.
   */
  waits: Map<string, PacedTopic>;
}

/** A topic's last day; null when it has no day. `sameWeek` counts the topics of each numbered week. */
function lastDay(entry: Entry, shown: { date: string | null; dateEnd: string | null; fromWeek: boolean }, sameWeek: ReadonlyMap<number, number>): string | null {
  if (shown.date === null) return null;
  if (shown.dateEnd !== null) return shown.dateEnd;
  const wholeWeek = entry.week !== null && (shown.fromWeek || sameWeek.get(entry.week) === 1);
  return wholeWeek ? addDays(shown.date, 6) : shown.date;
}

/**
 * The pace a course's timetable gives on a day; null when it gives none: the user has not said the files' dates are their own
 * class's, or no topic has a day. Whether the course is learned in class is the caller's to check (`classPace`, in-class.ts).
 */
export function timetablePace(db: StudyDb, subject: string, today: string): Pace | null {
  const record = timetableOf(db, subject);
  if (record === null || record.own !== true) return null;
  const entries = entriesOf(db, subject);
  const rules = dayRules(record, entries);
  const topics = entries.filter((e) => e.kind === "topic");
  const sameWeek = new Map<number, number>();
  for (const e of topics) if (e.week !== null) sameWeek.set(e.week, (sameWeek.get(e.week) ?? 0) + 1);
  const rows = inOrder(
    topics.map((entry) => {
      const shown = shownDay(entry, rules, null);
      return { entry, date: shown.date, last: lastDay(entry, shown, sameWeek) };
    }),
  );
  if (!rows.some((r) => r.date !== null)) return null;
  let base: string | null = null;
  const paced: PacedTopic[] = rows.map(({ entry, date, last }) => {
    if (last !== null) base = addDays(last, 1);
    const coverDay = base === null ? null : addDays(base, record.shift);
    return { id: entry.id, title: entry.title, firstDay: date, baseDay: base, coverDay, covered: coverDay === null || coverDay <= today, started: entry.startNow, concepts: entry.concepts };
  });
  const placed = new Map<string, PacedTopic[]>();
  for (const topic of paced) for (const key of topic.concepts) placed.set(key, [...(placed.get(key) ?? []), topic]);
  const waits = new Map<string, PacedTopic>();
  for (const [key, on] of placed) {
    if (on.some((t) => t.covered || t.started)) continue;
    // Not covered, so each has a day; the concept starts with the first of them.
    waits.set(key, on.reduce((first, t) => ((t.coverDay as string) < (first.coverDay as string) ? t : first)));
  }
  return { shift: record.shift, topics: paced, waits };
}

/**
 * The shift that puts the class's "Covered through" mark on a topic today: the topic counts as covered and the next one after it
 * does not. The shift the class has already stays when it fits. Otherwise the next topic is taken to start today, and a shift of
 * whole weeks is preferred when one fits, since a class that slips mostly slips by a week. Null when the topic is not on the
 * timetable.
 */
export function shiftForMark(topics: readonly PacedTopic[], markId: number, today: string, current: number): number | null {
  const at = topics.findIndex((t) => t.id === markId);
  const mark = topics[at];
  if (mark === undefined) return null;
  // The first topic the class has not covered then: the next one with a later day.
  const next = topics.slice(at + 1).find((t) => t.baseDay !== null && (mark.baseDay === null || t.baseDay > mark.baseDay));
  // The mark's topic stays covered up to `most`; the next one waits from `least` on.
  const most = mark.baseDay === null ? Number.POSITIVE_INFINITY : daysBetween(mark.baseDay, today);
  const least = next === undefined ? Number.NEGATIVE_INFINITY : daysBetween(next.baseDay as string, today) + 1;
  if (current >= least && current <= most) return current;
  if (next === undefined) return most;
  const guess = Math.min(Math.max(next.firstDay === null ? least : daysBetween(next.firstDay, today), least), most);
  const weeks = [Math.floor(guess / 7) * 7, Math.ceil(guess / 7) * 7].filter((s) => s >= least && s <= most);
  return weeks.length === 0 ? guess : weeks.reduce((best, s) => (Math.abs(s - guess) < Math.abs(best - guess) ? s : best));
}

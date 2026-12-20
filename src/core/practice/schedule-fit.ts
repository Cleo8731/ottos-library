// Fitting a practice schedule into days (M29.7). The practice scheduler (schedule-call.ts) decides the order of a goal's entries and the
// rung each should reach; this code lays that work onto the study days from today to the day before the goal, at the user's minutes a
// day, in the scheduler's order. It is pure: the schedule service (schedules.ts) reads the study record and calls it each time the page
// is drawn, so a new study day is fitted again from what the user did.
//
// The work is cut into units: a lesson (a skill whose concept is not started needs its lesson before it can be practised) and each rung
// still to pass. Units go onto the days in order among the work available that day. A unit is never split across days. The day before the
// goal gets half the minutes when it is not the only day left, so the eve stays light. What fits on no day is said plainly.
import { isDeeper } from "../librarian/lenses.ts";
import { addDays, dayNumber } from "../review/days.ts";
import type { Depth } from "../../shared/courses.ts";
import type { ScheduleDay, ScheduleTopic } from "../../shared/practice-schedule.ts";
import { SCHEDULE_MINUTES_MAX } from "../../shared/practice-schedule.ts";
/** One entry of the plan, with where the user stands on it now. */
export interface FitEntry {
  entryId: number;
  kind: "skill" | "capstone";
  title: string;
  subjectName: string;
  section: string;
  why: string;
  rungCount: number;
  /** The rung the entry is on and has not passed yet; rungCount + 1 once it is mastered. */
  at: number;
  /** The last rung to pass at the chosen level; 0 leaves the entry out at that level. */
  target: number;
  /** About how many minutes one rung takes, a retry now and then included. */
  rungMinutes: number;
  /** A first or Deeper lesson this skill still needs. Several skills can need the same note. */
  lesson: { noteId: string; depth: Depth; subject: string; minutes: number } | null;
  /** First day the class allows, counting today as 0. A capstone waits for the latest of its skills. */
  availableFrom?: number;
  /** The ladders a capstone needs mastered, by the id that holds the work. */
  needs?: number[];
}

/** One piece of work: an entry's lesson (rung 0), or one of its rungs. */
export interface Unit {
  entry: FitEntry;
  rung: number;
  minutes: number;
}

/** Take one lesson at the deepest depth still needed, before the first ladder that needs it.
 * At equal depths keep the first course and allow the longer of the estimates. */
export function unitsOf(entries: readonly FitEntry[]): Unit[] {
  const units: Unit[] = [];
  const lessons = new Map<string, Unit>();
  for (const e of entries) {
    const last = Math.min(e.target, e.rungCount);
    if (last < Math.max(e.at, 1)) continue;
    if (e.lesson !== null) {
      const { noteId, depth, minutes } = e.lesson;
      const unit = lessons.get(noteId);
      if (unit === undefined) {
        const first = { entry: e, rung: 0, minutes };
        lessons.set(noteId, first);
        units.push(first);
      } else {
        const previous = unit.entry.lesson!;
        if (isDeeper(depth, previous.depth)) {
          unit.entry = e;
          unit.minutes = minutes;
        } else if (depth === previous.depth) unit.minutes = Math.max(unit.minutes, minutes);
      }
    }
    for (let r = Math.max(e.at, 1); r <= last; r++) units.push({ entry: e, rung: r, minutes: e.rungMinutes });
  }
  return units;
}

/** The study days from today to the day before the goal's day, in order; none when the goal's day is today or has passed. */
export function studyDaysBefore(today: string, dueDate: string): string[] {
  const days: string[] = [];
  for (let n = dayNumber(today); n < dayNumber(dueDate); n++) days.push(addDays(today, n - dayNumber(today)));
  return days;
}

/** The minutes a day may hold: the last of several days (the day before the goal) holds half. */
export function capacityOf(index: number, dayCount: number, minutesPerDay: number): number {
  return dayCount > 1 && index === dayCount - 1 ? Math.floor(minutesPerDay / 2) : minutesPerDay;
}

/**
 * Work awaiting a class keeps its place in the order once its day comes. A lesson longer than
 * a whole day blocks every skill that needs it. A blocked skill also holds back its capstones.
 */
export function place(units: readonly Unit[], dayCount: number, minutesPerDay: number, firstDay = 0): { days: Unit[][]; left: Unit[] } {
  const days: Unit[][] = Array.from({ length: dayCount }, () => []);
  const pending = new Set(units);
  const left = new Set<Unit>();
  const blocked = new Set<number>();
  const missedLessons = new Set<string>();
  for (const u of units) {
    const e = u.entry;
    if (u.minutes > minutesPerDay || blocked.has(e.entryId) || (e.lesson && missedLessons.has(e.lesson.noteId)) || e.needs?.some((id) => blocked.has(id))) {
      if (u.rung === 0 && e.lesson) missedLessons.add(e.lesson.noteId);
      blocked.add(e.entryId);
      pending.delete(u);
      left.add(u);
    }
  }
  for (let d = firstDay; d < dayCount && pending.size > 0; d++) {
    let remaining = capacityOf(d, dayCount, minutesPerDay);
    for (const u of pending) {
      if ((u.entry.availableFrom ?? 0) > d) continue;
      if (u.minutes > remaining) break;
      days[d]!.push(u);
      remaining -= u.minutes;
      pending.delete(u);
    }
  }
  return { days, left: units.filter((u) => left.has(u) || pending.has(u)) };
}

/** A day's units as topics: one per lesson, and one per run of rungs of the same entry. */
export function topicsOf(units: readonly Unit[]): ScheduleTopic[] {
  const topics: ScheduleTopic[] = [];
  for (const u of units) {
    const last = topics.at(-1);
    if (u.rung > 0 && last !== undefined && last.kind !== "lesson" && last.entryId === u.entry.entryId && last.toRung === u.rung - 1) {
      last.toRung = u.rung;
      last.minutes += u.minutes;
      continue;
    }
    const e = u.entry;
    topics.push({
      kind: u.rung === 0 ? "lesson" : e.kind,
      entryId: e.entryId,
      noteId: u.rung === 0 ? (e.lesson?.noteId ?? null) : null,
      ...(u.rung === 0 && e.lesson ? { lessonDepth: e.lesson.depth, lessonSubject: e.lesson.subject } : {}),
      title: e.title,
      subjectName: e.subjectName,
      section: e.section,
      fromRung: u.rung,
      toRung: u.rung,
      rungCount: u.rung === 0 ? 0 : e.rungCount,
      minutes: u.minutes,
      done: false,
      why: e.why,
    });
  }
  return topics;
}

/**
 * The fewest minutes a day, in steps of 5, at which every unit fits before the date; null when even a whole day each does not fit them.
 * It is never less than the longest unit, since a rung or a lesson is not split across days.
 */
export function fewestMinutes(units: readonly Unit[], dayCount: number): number | null {
  if (units.length === 0 || dayCount === 0) return units.length === 0 ? 0 : null;
  if (units.some((u) => (u.entry.availableFrom ?? 0) >= dayCount)) return null;
  const total = units.reduce((sum, u) => sum + u.minutes, 0);
  const longest = Math.max(...units.map((u) => u.minutes));
  const share = dayCount > 1 ? dayCount - 0.5 : 1;
  for (let m = Math.max(5, Math.ceil(longest / 5) * 5, Math.ceil(total / share / 5) * 5); m <= SCHEDULE_MINUTES_MAX; m += 5) {
    if (place(units, dayCount, m).left.length === 0) return m;
  }
  return null;
}

/** Whether a kept topic of today is done, from where the user stands now. An entry the plan no longer has counts as not done. */
export function topicDone(topic: ScheduleTopic, byId: ReadonlyMap<number, FitEntry>): boolean {
  const e = byId.get(topic.entryId);
  if (e === undefined) return false;
  if (topic.kind === "lesson") return ![...byId.values()].some((skill) => skill.lesson?.noteId === topic.noteId && skill.at <= skill.target);
  return e.at > topic.toRung;
}

/**
 * About how many minutes of a day's topics are done, from where the user stands now: a topic done counts whole, and a skill or capstone
 * partway through the day's rungs counts the share of those rungs it has passed. A lesson counts only once taken.
 */
export function minutesDone(topics: readonly ScheduleTopic[], byId: ReadonlyMap<number, FitEntry>): number {
  let done = 0;
  for (const t of topics) {
    if (t.done) {
      done += t.minutes;
      continue;
    }
    const e = byId.get(t.entryId);
    if (t.kind === "lesson" || e === undefined) continue;
    const span = t.toRung - t.fromRung + 1;
    done += (t.minutes * Math.min(Math.max(e.at - t.fromRung, 0), span)) / span;
  }
  return done;
}

/** The units a kept topic of today stands for, so they are not put on a later day as well. */
function coveredBy(today: readonly ScheduleTopic[]): (u: Unit) => boolean {
  const lessons = new Set(today.filter((t) => t.kind === "lesson").map((t) => t.noteId));
  return (u) => u.rung === 0 ? lessons.has(u.entry.lesson!.noteId) : today.some((t) => t.entryId === u.entry.entryId && u.rung <= t.toRung);
}

export interface Fitted {
  days: ScheduleDay[];
  /** The units no day had room for, in order. */
  left: Unit[];
}

/**
 * The days of a schedule. With `keptToday` (today's list as it was first shown), today keeps those topics, each marked done from where the
 * user stands now, and the rest of the work goes onto the days after it; without it, every day is fitted from now.
 */
export function fitDays(entries: readonly FitEntry[], days: readonly string[], minutesPerDay: number, keptToday: readonly ScheduleTopic[] | null): Fitted {
  const byId = new Map(entries.map((e) => [e.entryId, e]));
  let units = unitsOf(entries);
  let firstDay = 0;
  if (keptToday !== null && days.length > 0) {
    const covered = coveredBy(keptToday);
    units = units.filter((u) => !covered(u));
    firstDay = 1;
  }
  const { days: placed, left } = place(units, days.length, minutesPerDay, firstDay);
  const out: ScheduleDay[] = days.map((day, i) => {
    const topics = i === 0 && keptToday !== null ? keptToday.map((t) => ({ ...t, done: topicDone(t, byId) })) : topicsOf(placed[i] ?? []);
    return { day, minutes: topics.reduce((sum, t) => sum + t.minutes, 0), topics };
  });
  return { days: out, left };
}

/** What does not fit, one line for each entry: "Terminal value: rungs 3 to 4, about 30 minutes". */
export function wontFitLines(left: readonly Unit[]): string[] {
  const groups: { entry: FitEntry; lesson: boolean; rungs: number[]; minutes: number }[] = [];
  for (const u of left) {
    let g = groups.find((x) => x.entry.entryId === u.entry.entryId);
    if (g === undefined) groups.push((g = { entry: u.entry, lesson: false, rungs: [], minutes: 0 }));
    if (u.rung === 0) g.lesson = true;
    else g.rungs.push(u.rung);
    g.minutes += u.minutes;
  }
  return groups.map((g) => {
    const first = g.rungs[0];
    const last = g.rungs.at(-1);
    const rungs = first === undefined || last === undefined ? null : first === last ? `rung ${first}` : `rungs ${first} to ${last}`;
    const what = [g.lesson ? "the lesson" : null, rungs].filter((x): x is string => x !== null).join(" and ");
    return `${g.entry.title}: ${what}, about ${g.minutes} minutes`;
  });
}

// Which lesson comes next, in one place for the main process and the window: each course's next lesson (Learn's Next lessons),
// the lesson the page after a finished one offers, and the lessons written ahead. Each course goes on by itself (the user,
// 2026-12-17: the page after a lesson had offered another course's first lesson; drawn in docs/reviews/next-lesson-consult/).
// Learn's whole list keeps its teaching order underneath (teach/order.ts); only the choice of a next lesson is made course by course.
import type { LearnEntry, LearnList } from "./learn.ts";

/** A lesson that is there for the user who wants it: its concept is started already, or its reviews wait for its class. */
export function isOptional(entry: LearnEntry): boolean {
  return entry.startedBy !== null || entry.waitsForClass !== null;
}

/** A new lesson the user can take next: not under way, waiting for no unfinished lesson, and not optional. */
export function isEligibleNew(entry: LearnEntry): boolean {
  return entry.status !== "in_progress" && entry.waitsFor === null && !isOptional(entry);
}

/** Put one lesson in the context it was opened from. A prerequisite can be outside that course. */
export function inCourse(entry: LearnEntry, courseCode: string, subject: string): LearnEntry {
  const place = entry.courses?.find((p) => p.courseCode === courseCode);
  if (place !== undefined) return { ...entry, ...place };
  if (entry.courseCode === courseCode) return entry;
  return { ...entry, courseCode, subject, waitsForClass: null, waitsFor: null, waitsForId: null };
}

/** Follow unmet prerequisites by id. Teaching order breaks ties between independent branches.
 * A prerequisite without checked claims holds back the suggestion, never the outline's Start button. */
function firstNeeded(goal: LearnEntry, entries: readonly LearnEntry[], byId: ReadonlyMap<string, LearnEntry>): LearnEntry | undefined {
  if (!goal.prerequisites?.length) return goal;
  const needs = new Set(goal.prerequisites);
  for (const id of needs) {
    const entry = byId.get(id);
    if (entry === undefined) continue;
    if (entry.status === "in_progress") return undefined;
    for (const parent of entry.prerequisites ?? []) needs.add(parent);
  }
  const first = entries.find((e) => needs.has(e.id) && !e.prerequisites?.length);
  if (first === undefined) return undefined;
  const lesson = goal.courseCode === undefined ? { ...first, subject: goal.subject } : inCourse(first, goal.courseCode, goal.subject);
  return { ...lesson, neededFor: { id: goal.id, title: goal.title } };
}

/** Each course's intended next lesson in its own plan, or the earliest outstanding prerequisite for it. */
export function nextOfEachCourse(entries: readonly LearnEntry[]): LearnEntry[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const firsts = new Map<string, { lesson: LearnEntry; position: number }>();
  const consider = (lesson: LearnEntry, position: number): void => {
    if (!isEligibleNew(lesson)) return;
    const key = lesson.courseCode ?? lesson.subject;
    const first = firsts.get(key);
    if (first === undefined || position < first.position) firsts.set(key, { lesson, position });
  };
  for (const entry of entries) {
    if (entry.courses === undefined) consider(entry, Infinity);
    else for (const place of entry.courses) consider({ ...entry, ...place }, place.position);
  }
  const out: LearnEntry[] = [];
  for (const { lesson } of firsts.values()) {
    const next = firstNeeded(lesson, entries, byId);
    if (next !== undefined) out.push(next);
  }
  return out;
}

/** Home includes resumable work first and keeps just one continuation for each course. */
export function homeLessons(entries: readonly LearnEntry[]): LearnEntry[] {
  const unfinished = entries.filter((e) => e.status === "in_progress" && !isOptional(e));
  const busy = new Set(unfinished.map((e) => e.courseCode ?? e.subject));
  return [...unfinished, ...nextOfEachCourse(entries).filter((e) => !busy.has(e.courseCode ?? e.subject))];
}

/**
 * The lesson the page after a finished one offers, always in the finished lesson's course (`before`, its entry from before it was
 * finished, in the course being followed). After a Studied before refresher: the course's next one.
 * Otherwise: the course's unfinished lesson when it has one, so the user resumes it; else, after a lesson that was not optional, the
 * course's next eligible new lesson. Null when the course has none: the page offers Done alone, never another course's lesson.
 */
export function nextAfterFinish(before: LearnEntry | undefined, after: LearnList): LearnEntry | null {
  if (before === undefined) return null;
  const sameCourse = (e: LearnEntry): boolean => e.id !== before.id && (before.courseCode === undefined ? e.subject === before.subject : e.courseCode === before.courseCode);
  if (before.startedBy === "studied") {
    for (const e of after.studiedBefore) {
      if (before.courseCode !== undefined && e.courses?.some((p) => p.courseCode === before.courseCode)) return inCourse(e, before.courseCode, before.subject);
      if (sameCourse(e)) return e;
    }
    return null;
  }
  // A refresher under way holds back no other lesson (teach/lessons.ts), so it is left in Learn's unfinished lessons.
  const unfinished = after.entries.find((e) => sameCourse(e) && e.status === "in_progress" && e.startedBy !== "studied");
  if (unfinished !== undefined) return unfinished;
  if (isOptional(before)) return null;
  return nextOfEachCourse(after.entries).find(sameCourse) ?? null;
}

/**
 * The lessons to keep written ahead, `places` of them across the courses: each course's first candidate in turn, then each course's
 * second, and so on, the course in `first` before the others (the course just studied), the rest in `order`. A course with no more
 * candidates gives its turn to the others, so one course alone may take every place. A candidate already written, or being written,
 * takes its place too: the number is how many upcoming lessons are kept ready, not how many are written each time.
 */
export function aheadPicks(candidates: readonly LearnEntry[], places: number, order: readonly string[], first?: string): LearnEntry[] {
  if (places <= 0) return [];
  const byCourse = new Map<string, LearnEntry[]>();
  for (const e of candidates) byCourse.set(e.subject, [...(byCourse.get(e.subject) ?? []), e]);
  const rank = (course: string): number => (course === first ? -1 : order.includes(course) ? order.indexOf(course) : order.length);
  const courses = [...byCourse.keys()].sort((a, b) => rank(a) - rank(b));
  const picks: LearnEntry[] = [];
  const seen = new Set<string>();
  while (picks.length < places) {
    const before = picks.length;
    for (const course of courses) {
      const queue = byCourse.get(course);
      let next = queue?.shift();
      while (next !== undefined && seen.has(next.id)) next = queue?.shift();
      if (next !== undefined) {
        picks.push(next);
        seen.add(next.id);
        if (picks.length === places) break;
      }
    }
    if (picks.length === before) break;
  }
  return picks;
}

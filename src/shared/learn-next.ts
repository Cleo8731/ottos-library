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

/** Each course's next lesson: its first eligible new lesson in teaching order, courses in the order they first appear. */
export function nextOfEachCourse(entries: readonly LearnEntry[]): LearnEntry[] {
  const firsts = new Map<string, LearnEntry>();
  for (const entry of entries) if (!firsts.has(entry.subject) && isEligibleNew(entry)) firsts.set(entry.subject, entry);
  return [...firsts.values()];
}

/**
 * The lesson the page after a finished one offers, always in the finished lesson's course (`before`, its entry from before it was
 * finished; for a lesson that goes deeper, the course that asked for it). After a Studied before refresher: the course's next one.
 * Otherwise: the course's unfinished lesson when it has one, so the user resumes it; else, after a lesson that was not optional, the
 * course's next eligible new lesson. Null when the course has none: the page offers Done alone, never another course's lesson.
 */
export function nextAfterFinish(before: LearnEntry | undefined, after: LearnList): LearnEntry | null {
  if (before === undefined) return null;
  const sameCourse = (e: LearnEntry): boolean => e.subject === before.subject && e.id !== before.id;
  if (before.startedBy === "studied") return after.studiedBefore.find(sameCourse) ?? null;
  // A refresher under way holds back no other lesson (teach/lessons.ts), so it is left in Learn's unfinished lessons.
  const unfinished = after.entries.find((e) => sameCourse(e) && e.status === "in_progress" && e.startedBy !== "studied");
  if (unfinished !== undefined) return unfinished;
  if (isOptional(before)) return null;
  return after.entries.find((e) => sameCourse(e) && isEligibleNew(e)) ?? null;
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
  for (let round = 0; picks.length < places; round += 1) {
    const before = picks.length;
    for (const course of courses) {
      const e = byCourse.get(course)?.[round];
      if (e !== undefined && picks.length < places) picks.push(e);
    }
    if (picks.length === before) break;
  }
  return picks;
}

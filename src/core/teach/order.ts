// The order concepts are taught in, in one function.
//
// The course plans (M28) set each concept's place within its subject. Learn's whole list is
// sorted by that place, the subjects' order breaking a tie (the first concept of each subject,
// then the second of each, and so on). A note never comes before one of its prerequisites that
// is still waiting, whatever its place in the plan, even one in another course. Which lesson
// comes next is chosen course by course from this order (shared/learn-next.ts), never by taking
// the first entry of the whole list.
import type { StudyDb } from "../db.ts";
import { conceptRows } from "../librarian/state.ts";
import { classPace } from "../librarian/in-class.ts";
import type { Depth } from "../../shared/courses.ts";
import type { PendingNote } from "../../shared/learn.ts";

interface Placement {
  courseCode: string;
  subject: string;
  position: number;
  depth: Depth;
  waitsForClass: string | null;
}

/** A note can have several places but only one writer. Follow plan keys as well as
 * note ids so a prerequisite can be found before its note has been written. */
export function lessonPlans(db: StudyDb, today: string) {
  const subjects = db.prepare("SELECT code, name FROM subjects ORDER BY position").all() as { code: string; name: string }[];
  const names = new Map(subjects.map((s) => [s.code, s.name]));
  const places = new Map<string, Placement[]>();
  const needs = new Map<string, Set<string>>();
  const titles = new Map<string, string>();
  const writers = new Map<string, PendingNote>();
  const concepts = conceptRows(db);
  for (const { code, name } of subjects) {
    const rows = concepts.filter((r) => r.subject === code && r.status !== "dropped");
    const ids = new Map(rows.map((r) => [r.key, r.noteId]));
    const pace = classPace(db, code, today);
    for (const row of rows) {
      const { noteId, key, position, depth, status } = row;
      const waitsForClass = pace?.waits.get(key)?.title ?? null;
      places.set(noteId, [...(places.get(noteId) ?? []), { courseCode: code, subject: name, position, depth, waitsForClass }]);
      const dependencies = needs.get(noteId) ?? new Set<string>();
      for (const ref of row.entry.prerequisites ?? []) dependencies.add(ids.get(ref) ?? ref);
      needs.set(noteId, dependencies);
      if (status !== "existing") titles.set(noteId, row.title);
      if (status === "shell" || status === "queued" || status === "writing" || status === "failed") writers.set(noteId, { subject: code, key, status });
    }
  }
  return { names, places, needs, titles, writers, concepts };
}

export interface OrderNote {
  id: string;
  prerequisites: readonly string[];
}

/**
 * Each planned note's rank in teaching order, from the course plans: by its place within its
 * subject, then the subjects' order, then id. A note no plan holds has no rank. A note that
 * several courses hold takes the lowest rank among them: its earliest place in any course (SN-10).
 * A note in `inCourse` takes its rank in the course named there instead: a lesson that goes deeper
 * for one course comes where that course places the note.
 */
export function planRanks(db: StudyDb, inCourse: ReadonlyMap<string, string> = new Map()): Map<string, number> {
  const rows = db
    .prepare(
      `SELECT pc.note_id AS id, pc.subject_code AS subject FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
       WHERE pc.status <> 'dropped'
       ORDER BY pc.position, s.position, pc.note_id`,
    )
    .all() as { id: string; subject: string }[];
  const ranks = new Map<string, number>();
  rows.forEach((r, i) => {
    const course = inCourse.get(r.id);
    if (course === undefined ? !ranks.has(r.id) : course === r.subject) ranks.set(r.id, i);
  });
  return ranks;
}

/**
 * The note ids in teaching order. Of the notes with no prerequisite still waiting, the one
 * with the lowest rank comes next; notes without a rank come after ranked ones, by id. A
 * prerequisite that is not in the list (already started, not ready or not written yet) holds
 * nothing back, because it is not waiting to be taught. Notes that prerequisite each other
 * in a loop come last, by id, rather than being lost.
 */
export function teachingOrder(notes: readonly OrderNote[], ranks: ReadonlyMap<string, number> = new Map()): string[] {
  const ids = new Set(notes.map((n) => n.id));
  const waitingFor = new Map<string, string[]>(
    notes.map((n) => [n.id, n.prerequisites.filter((p) => ids.has(p) && p !== n.id)]),
  );
  const rankOf = (id: string): number => ranks.get(id) ?? Number.POSITIVE_INFINITY;
  const byRank = (a: string, b: string): number => rankOf(a) - rankOf(b) || (a < b ? -1 : a > b ? 1 : 0);
  const order: string[] = [];
  const left = new Set([...ids].sort(byRank));
  while (left.size > 0) {
    // The first note, in rank order, with nothing left to wait for.
    let next: string | undefined;
    for (const id of left) {
      if (waitingFor.get(id)!.every((p) => !left.has(p))) {
        next = id;
        break;
      }
    }
    if (next === undefined) {
      order.push(...[...left].sort());
      break;
    }
    order.push(next);
    left.delete(next);
  }
  return order;
}

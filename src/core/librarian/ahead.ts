// Writing ahead: which of an approved course's notes the Librarian writes now, and which stay
// shells (concepts in the Library and the graph whose notes are not written yet) until the user
// comes close to them in Learn. Pure functions over the course's saved concepts; the Librarian
// applies the result.
import type { ConceptRow } from "./state.ts";

/**
 * How many written notes the app keeps ahead of the user in each course: notes that are written (or
 * being written, or waiting their turn) and not started in Learn yet. The next shells, in teaching order,
 * are released for writing until this many are ahead. This is a limit on what the user gets; the number
 * is the user's.
 */
// (the user, 2026-11-27)
export const NOTES_AHEAD = 10;

/** The statuses of a note that is written or on its way: it counts as one of the notes ahead until the user starts it. */
const AHEAD_STATUSES: ReadonlySet<string> = new Set(["queued", "writing", "done", "failed"]);

type Forward = readonly { earlier: string; later: string }[];

/** The keys a concept must wait for before it is written: prerequisites, its parent idea and a detail an earlier concept sets up. */
export function dependenciesOf(row: Pick<ConceptRow, "key" | "entry">, forward: Forward): string[] {
  const keys = new Set<string>(row.entry.prerequisites);
  if (row.entry.kindOf !== null) keys.add(row.entry.kindOf);
  for (const f of forward) if (f.later === row.key) keys.add(f.earlier);
  return [...keys];
}

/** How many of a course's notes are ahead of the user: written or on their way, and not started in Learn. */
export function aheadCount(rows: readonly ConceptRow[], started: ReadonlySet<string>): number {
  return rows.filter((r) => AHEAD_STATUSES.has(r.status) && !started.has(r.noteId)).length;
}

/**
 * The concepts a concept needs written before it can be, itself last: the concept itself and every one
 * among its prerequisites, its parent idea and the earlier concept that sets up a detail for it, the ones
 * it depends on first. Only concepts whose status is in `statuses` are followed (shells to release them;
 * shells and queued ones to move them up). Empty when the concept itself is not in those statuses.
 */
export function unwrittenNeededBy(rows: readonly ConceptRow[], key: string, forward: Forward, statuses: readonly string[] = ["shell"]): string[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (k: string): void => {
    const row = byKey.get(k);
    if (row === undefined || !statuses.includes(row.status) || seen.has(k)) return;
    seen.add(k);
    for (const dep of dependenciesOf(row, forward)) visit(dep);
    out.push(k);
  };
  visit(key);
  return out;
}

/**
 * The keys of the shells to release now: the next shells in teaching order, until `NOTES_AHEAD` notes are
 * ahead of the user. A shell that needs earlier shells brings them with it (a note is written only after
 * the notes it builds on), so a release may pass the number by those few.
 */
export function shellsToRelease(rows: readonly ConceptRow[], started: ReadonlySet<string>, forward: Forward): string[] {
  return nextShells(rows, NOTES_AHEAD - aheadCount(rows, started), forward);
}

/**
 * The keys of the next `count` shells in teaching order, each with the shells it builds on (counted too, and
 * placed before it). It may return a few more than `count` when the last shell needs several, and fewer when
 * the course has fewer shells left. Used to keep notes ahead.
 */
export function nextShells(rows: readonly ConceptRow[], count: number, forward: Forward): string[] {
  let need = count;
  const released = new Set<string>();
  for (const row of rows) {
    if (need <= 0) break;
    if (row.status !== "shell" || released.has(row.key)) continue;
    for (const key of unwrittenNeededBy(rows, row.key, forward)) {
      if (released.has(key)) continue;
      released.add(key);
      need -= 1;
    }
  }
  return [...released];
}

/** One course's concept rows and its plan's forward links, for the work that looks across courses. */
export interface CourseRows {
  subject: string;
  rows: readonly ConceptRow[];
  forward: Forward;
}

/** One concept of one course. */
export interface ConceptRef {
  subject: string;
  key: string;
}

/**
 * Which notes the next lessons of this course need, wherever they are written. Each unstarted reuse occupies
 * one place in teaching order. Only the actual writer can release a shell or supply its dependencies.
 */
export function notesAhead(courses: readonly CourseRows[], course: CourseRows, started: ReadonlySet<string>, inClass: boolean): ConceptRef[] {
  const rows = course.rows.map((r): ConceptRow => {
    if (r.status !== "existing" || (!inClass && started.has(r.noteId))) return r;
    return { ...r, status: "shell", entry: { ...r.entry, prerequisites: [], kindOf: null } };
  });
  const keys = inClass ? nextShells(rows, Infinity, course.forward) : shellsToRelease(rows, started, course.forward);
  return notesNeeded(courses, keys.map((key) => ({ subject: course.subject, key })), ["shell"]);
}

/** Studied concepts can enter Review as soon as their notes exist, even beyond the next lessons. */
export function notesForMarks(courses: readonly CourseRows[], subject: string, studied: ReadonlySet<string>): ConceptRef[] {
  const rows = courses.find((c) => c.subject === subject)?.rows ?? [];
  const ticked = rows.filter((r) => studied.has(r.key) && (r.status === "shell" || r.status === "existing"));
  return notesNeeded(courses, ticked.map((r) => ({ subject, key: r.key })), ["shell"]);
}

/** The statuses of a note that is still to be written, and so has needs of its own that must be written first. */
const TO_WRITE: ReadonlySet<string> = new Set(["shell", "queued"]);

/**
 * The notes that must be written before the given ones can be, followed across courses until nothing new turns up, with the given
 * ones themselves: those whose status is in `statuses`. A note is written only after the notes it builds on (dependenciesOf), and a
 * need on a note another course writes (a reused note, which this course holds as "existing", or a note id named among the
 * prerequisites) is followed into the course that writes it. A row given that is "existing" stands for the row that writes its note.
 */
export function notesNeeded(courses: readonly CourseRows[], given: readonly ConceptRef[], statuses: readonly string[]): ConceptRef[] {
  if (given.length === 0) return [];
  type At = { course: CourseRows; row: ConceptRow };
  const writer = new Map<string, At>();
  for (const course of courses) for (const row of course.rows) if (row.status !== "existing" && row.status !== "dropped") writer.set(row.noteId, { course, row });
  const byKey = new Map(courses.map((c) => [c.subject, new Map(c.rows.map((r) => [r.key, r]))]));
  const at = (course: CourseRows, key: string): At | undefined => {
    const own = byKey.get(course.subject)?.get(key);
    if (own === undefined) return writer.get(key);
    return own.status === "existing" ? writer.get(own.noteId) : { course, row: own };
  };
  const work: At[] = given.flatMap((g) => {
    const course = courses.find((c) => c.subject === g.subject);
    const found = course === undefined ? undefined : at(course, g.key);
    return found === undefined ? [] : [found];
  });
  const seen = new Set<string>();
  const out: ConceptRef[] = [];
  for (let next = work.pop(); next !== undefined; next = work.pop()) {
    const id = `${next.course.subject}/${next.row.key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if (statuses.includes(next.row.status)) out.push({ subject: next.course.subject, key: next.row.key });
    if (!TO_WRITE.has(next.row.status)) continue;
    for (const dep of dependenciesOf(next.row, next.course.forward)) {
      const need = at(next.course, dep);
      if (need !== undefined) work.push(need);
    }
  }
  return out;
}

/**
 * The shells that queued notes wait on, in every course, each with what it needs in turn (notesNeeded). Without this, a note queued
 * by itself, such as a concept ticked studied before, waits for ever on a shell nobody releases, and its course never finishes
 * writing.
 */
export function shellsQueuedNotesNeed(courses: readonly CourseRows[]): ConceptRef[] {
  const queued = courses.flatMap((c) => c.rows.filter((r) => r.status === "queued").map((r) => ({ subject: c.subject, key: r.key })));
  return notesNeeded(courses, queued, ["shell"]);
}

/** A note "Write more now" can still ask for: a shell, or a note keeping-ahead queued that the user has not asked for. */
export function askable(row: ConceptRow): boolean {
  return row.status === "shell" || (row.status === "queued" && !row.asked);
}

/**
 * The keys "Write more now" asks for: the next `count` notes not asked for yet, in teaching order (shells, and
 * notes keeping-ahead queued, which would otherwise wait for the usage stop), each with the unasked notes it
 * builds on (counted too, and placed before it). A note already asked for is passed over and not counted.
 */
export function nextToAsk(rows: readonly ConceptRow[], count: number, forward: Forward): string[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  let need = count;
  const taken = new Set<string>();
  for (const row of rows) {
    if (need <= 0) break;
    if (!askable(row) || taken.has(row.key)) continue;
    for (const key of unwrittenNeededBy(rows, row.key, forward, ["shell", "queued"])) {
      const r = byKey.get(key);
      if (r === undefined || !askable(r) || taken.has(key)) continue;
      taken.add(key);
      need -= 1;
    }
  }
  return [...taken];
}

/** The statuses of a concept whose note has no file yet. */
const NOT_WRITTEN: ReadonlySet<string> = new Set(["shell", "queued", "writing", "failed"]);

type Dependency = Pick<ConceptRow, "status" | "noteId" | "title">;

/**
 * The notes some course holds as a concept that is not written yet, by note id, with the concept's title. A course that
 * reuses one of them (its own row is "existing") or names it as a prerequisite waits until it is written.
 */
export function pendingNotes(rows: readonly Dependency[]): Map<string, string> {
  return new Map(rows.filter((r) => NOT_WRITTEN.has(r.status)).map((r): [string, string] => [r.noteId, r.title]));
}

/**
 * The titles of what a concept still waits for before it is written: a concept of its own course that is not written
 * yet, and a note another course holds that is not written yet (a reused note, or a note id named under prerequisites).
 * A concept that was dropped, or a note no plan holds, is not waited for.
 */
export function waitingFor(row: ConceptRow, forward: Forward, byKey: ReadonlyMap<string, Dependency>, pending: ReadonlyMap<string, string>): string[] {
  return dependenciesOf(row, forward).flatMap((k) => {
    const dep = byKey.get(k);
    if (dep === undefined) return pending.has(k) ? [pending.get(k) as string] : [];
    if (dep.status === "done" || dep.status === "dropped") return [];
    if (dep.status === "existing") return pending.has(dep.noteId) ? [pending.get(dep.noteId) as string] : [];
    return [dep.title];
  });
}

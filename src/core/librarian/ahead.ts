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
export function dependenciesOf(row: ConceptRow, forward: Forward): string[] {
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

/**
 * The notes some course holds as a concept that is not written yet, by note id, with the concept's title. A course that
 * reuses one of them (its own row is "existing") or names it as a prerequisite waits until it is written.
 */
export function pendingNotes(rows: readonly ConceptRow[]): Map<string, string> {
  return new Map(rows.filter((r) => NOT_WRITTEN.has(r.status)).map((r): [string, string] => [r.noteId, r.title]));
}

/**
 * The titles of what a concept still waits for before it is written: a concept of its own course that is not written
 * yet, and a note another course holds that is not written yet (a reused note, or a note id named under prerequisites).
 * A concept that was dropped, or a note no plan holds, is not waited for.
 */
export function waitingFor(row: ConceptRow, forward: Forward, byKey: ReadonlyMap<string, ConceptRow>, pending: ReadonlyMap<string, string>): string[] {
  return dependenciesOf(row, forward).flatMap((k) => {
    const dep = byKey.get(k);
    if (dep === undefined) return pending.has(k) ? [pending.get(k) as string] : [];
    if (dep.status === "done" || dep.status === "dropped") return [];
    if (dep.status === "existing") return pending.has(dep.noteId) ? [pending.get(dep.noteId) as string] : [];
    return [dep.title];
  });
}

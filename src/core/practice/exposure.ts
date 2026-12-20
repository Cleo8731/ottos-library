// One original can be claimed by one writer. The saved item takes over the
// claim after insertion. Unseen work withdrawn on a replan releases it.
import type { StudyDb } from "../db.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import type { ItemRow } from "./items.ts";
import { problemId, problemAllowed, type EntryRow } from "./store.ts";

export interface Reservation {
  id: number;
}

const writing = new WeakMap<StudyDb, Set<Reservation>>();

function taken(db: StudyDb, id: number, except?: Reservation): boolean {
  for (const r of writing.get(db) ?? []) if (r !== except && r.id === id) return true;
  return !!db.prepare("SELECT 1 FROM practice_items WHERE problem_id = ? AND (state <> 'withdrawn' OR served_at IS NOT NULL) LIMIT 1").get(id);
}

export function bankGivenElsewhere(db: StudyDb, entry: EntryRow, spec: ItemSpec, except?: Reservation): boolean {
  if (spec.origin === "written") return false;
  const id = problemId(db, spec);
  return id !== null && taken(db, id, except);
}

/** Two unseen copies can survive in imported banks. Keep one, preferring any opened copy. */
export function waitingDuplicate(db: StudyDb, entry: EntryRow, item: ItemRow): boolean {
  if (item.state !== "written" || item.servedAt !== null || item.spec.origin === "written") return false;
  const id = problemId(db, item.spec);
  return id !== null && (!problemAllowed(db, entry, id) || !!db.prepare(`SELECT 1 FROM practice_items WHERE problem_id = ?
    AND id <> ? AND (id < ? OR state <> 'written') AND (state <> 'withdrawn' OR served_at IS NOT NULL)`).get(id, item.id, item.id));
}

export function reserveProblem(db: StudyDb, entry: EntryRow, spec: ItemSpec): Reservation | null {
  const id = problemId(db, spec);
  if (id === null || taken(db, id) || !problemAllowed(db, entry, id)) return null;
  const reservations = writing.get(db) ?? new Set<Reservation>();
  const claim = { id };
  reservations.add(claim);
  writing.set(db, reservations);
  return claim;
}

export function releaseProblem(db: StudyDb, claim: Reservation): void {
  writing.get(db)?.delete(claim);
}

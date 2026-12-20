// A course's row for a note is its lens on the note (SN-1): the place the course gives the note, the depth, the
// reason for it, and (SN-2) a line on why the idea matters in this course. A note may have several lenses, one for
// each course that holds it. This reads them for the places that teach or ask about a note: the lesson writer, the
// question writer, the Library's reader, and Review's merged view (SN-9).
import type { StudyDb } from "../db.ts";
import { DEPTHS, type Depth, type PlanConcept } from "../../shared/courses.ts";

/** One course's lens on a note. */
export interface Lens {
  /** The course's code and its name as the user sees it. */
  subject: string;
  subjectName: string;
  /** The concept's key in that course's plan. */
  key: string;
  depth: Depth;
  depthReason: string;
  /** Why the idea matters in this course; null for a row made before lenses, or for a lens a split added to the older course. */
  whyHere: string | null;
  /** What this course needs from a reuse. Null for an original concept or a reuse planned without this line. */
  needs: string | null;
}

interface RawLens {
  subject_code: string;
  name: string;
  key: string;
  depth: Depth;
  depth_reason: string;
  entry: string;
}

/**
 * The lenses on a note: every course's row for it that was not dropped, in the order Learn ranks them (the
 * course that places the note earliest first). Empty for a note no plan holds.
 */
export function lensesOf(db: StudyDb, noteId: string): Lens[] {
  const rows = db
    .prepare(
      `SELECT pc.subject_code, s.name, pc.key, pc.depth, pc.depth_reason, pc.entry
       FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
       WHERE pc.note_id = ? AND pc.status <> 'dropped'
       ORDER BY pc.position, s.position`,
    )
    .all(noteId) as unknown as RawLens[];
  return rows.map((r) => {
    const { whyHere, needs } = JSON.parse(r.entry) as Partial<PlanConcept>;
    return {
      subject: r.subject_code,
      subjectName: r.name,
      key: r.key,
      depth: r.depth,
      depthReason: r.depth_reason,
      whyHere: whyHere?.trim() || null,
      needs: needs?.trim() || null,
    };
  });
}

/**
 * The lens a note's lesson is written for: the course that asks the most of it, so one lesson serves every course that holds the
 * note, as Review's one record does (SN-9). Of courses that ask the same depth, the one that places the note earliest.
 */
export function deepestLens(lenses: readonly Lens[]): Lens | undefined {
  let best: Lens | undefined;
  for (const l of lenses) if (best === undefined || isDeeper(l.depth, best.depth)) best = l;
  return best;
}

/** Whether one depth asks more than another (Reference, then Recognize, Understand, Apply). */
export function isDeeper(depth: Depth, than: Depth): boolean {
  return DEPTHS.indexOf(depth) > DEPTHS.indexOf(than);
}

/** The highest of some depths: Reference, then Recognize, Understand, Apply (SN-9). Null for none. */
export function highestDepth(depths: readonly Depth[]): Depth | null {
  let best: Depth | null = null;
  for (const d of depths) if (best === null || DEPTHS.indexOf(d) > DEPTHS.indexOf(best)) best = d;
  return best;
}

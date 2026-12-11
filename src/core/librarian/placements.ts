// Where each note sits in the courses: the course and the plan section of every concept row that is not dropped. The Library's graph
// pulls a note toward these places (M36.2). A note held by two courses has a place in each; a note no plan lists has none.
import type { StudyDb } from "../db.ts";
import type { NotePlacement } from "../../shared/notes.ts";
import { sectionOfConcepts } from "./sections.ts";
import { conceptRows } from "./state.ts";

/** The places of every note the plans hold, by note id. A course's places come in teaching order of the course. */
export function notePlacements(db: StudyDb): Record<string, NotePlacement[]> {
  // A subject's position is its place in the order the courses were made (learner.ts gives each new one the next number, and nothing changes it).
  const subjects = new Map((db.prepare("SELECT code, name, position FROM subjects ORDER BY position").all() as { code: string; name: string; position: number }[]).map((s, i) => [s.code, { name: s.name, order: i }]));
  const sections = new Map<string, Map<string, string>>();
  const placements: Record<string, NotePlacement[]> = {};
  for (const row of conceptRows(db)) {
    if (row.status === "dropped") continue;
    let sectionOf = sections.get(row.subject);
    if (sectionOf === undefined) sections.set(row.subject, (sectionOf = sectionOfConcepts(db, row.subject)));
    const list = placements[row.noteId] ?? [];
    // A course holds a note once; a second row of the same course would be the same place.
    if (list.some((p) => p.course === row.subject)) continue;
    const subject = subjects.get(row.subject);
    list.push({ course: row.subject, courseName: subject?.name ?? row.subject, courseOrder: subject?.order ?? subjects.size, section: sectionOf.get(row.key) ?? null });
    placements[row.noteId] = list;
  }
  return placements;
}

// The sections of a course's plan and the concepts in each (PD-41's tick boxes, Practice's sections). A course's own plan and the plans for
// later concepts the user said yes to both name sections; a concept no section holds (a recommended addition of an imported course) sits in
// "Other concepts". Both Review's goal scopes and Practice read the plan through here, so a section means the same thing everywhere.
import type { StudyDb } from "../db.ts";
import { moreRows, planRow, type ConceptRow } from "./state.ts";

export type ConceptPlace = Pick<ConceptRow, "subject" | "key" | "noteId" | "title" | "status" | "depth" | "position" | "section">;

/** The outline and history need the placements, without the planner's passages and other writer input. */
export function conceptPlaces(db: StudyDb, subject?: string): ConceptPlace[] {
  const where = subject === undefined ? "" : "WHERE subject_code = ?";
  return db.prepare(`SELECT subject_code AS subject, key, note_id AS noteId, title, status, depth, position, section FROM plan_concepts
    ${where} ORDER BY subject_code, position`).all(...(subject === undefined ? [] : [subject])) as ConceptPlace[];
}

/** A lens's stored section takes precedence over the plans, which have no entry for a lens added by another course's split. */
export function sectionOfConcepts(db: StudyDb, subject: string, concepts?: ConceptPlace[]): Map<string, string> {
  const rows = concepts ?? db.prepare("SELECT key, section FROM plan_concepts WHERE subject_code = ? ORDER BY position").all(subject) as { key: string; section: string | null }[];
  const map = new Map<string, string>();
  for (const row of rows) if (row.section != null) map.set(row.key, row.section);
  if (rows.length > 0 && map.size === rows.length) return map;
  const take = (sections: { title: string; concepts: { key: string }[] }[] | undefined): void => {
    for (const s of sections ?? []) for (const c of s.concepts) if (!map.has(c.key)) map.set(c.key, s.title);
  };
  take(planRow(db, subject)?.plan?.sections);
  for (const more of moreRows(db, subject)) if (more.status === "approved") take(more.plan?.sections);
  return map;
}

/**
 * Every section the course's plans name, in their order, each with its chapter (null when it stands outside one): the course's own
 * plan first, then the plans for later concepts the user said yes to. A section that a later plan names again counts once, as it
 * was first named, so what the user said yes to is never regrouped.
 */
export function plannedSections(db: StudyDb, subject: string, plan = planRow(db, subject)?.plan): { title: string; chapter: string | null }[] {
  const sections: { title: string; chapter: string | null }[] = [];
  const seen = new Set<string>();
  const take = (planned: { title: string; chapter?: string | null | undefined }[] | undefined): void => {
    for (const s of planned ?? []) {
      if (seen.has(s.title)) continue;
      seen.add(s.title);
      sections.push({ title: s.title, chapter: s.chapter ?? null });
    }
  };
  take(plan?.sections);
  for (const more of moreRows(db, subject)) if (more.status === "approved") take(more.plan?.sections);
  return sections;
}

/** The fallback section for a concept no plan section holds (a recommended addition of an imported course). */
export const OTHER_SECTION = "Other concepts";

/** A note's place in a course's plan: its section, and the chapter that section belongs to (null when it stands outside one). */
export interface NotePlace {
  section: string;
  chapter: string | null;
}

/**
 * Where each note of the approved plans stands, by note id. A note that several courses hold takes its place in the course its id
 * names (the course it was written for), else in the first course that lists it. A dropped concept has no place.
 */
export function notePlaces(db: StudyDb, rows = conceptPlaces(db)): Map<string, NotePlace> {
  const places = new Map<string, NotePlace>();
  const own = new Set<string>();
  const courses = new Map<string, { sectionOf: Map<string, string>; chapterOf: Map<string, string | null> }>();
  for (const c of rows) {
    if (c.status === "dropped") continue;
    let course = courses.get(c.subject);
    if (course === undefined) {
      course = { sectionOf: sectionOfConcepts(db, c.subject, rows.filter((r) => r.subject === c.subject)), chapterOf: new Map(plannedSections(db, c.subject).map((s) => [s.title, s.chapter])) };
      courses.set(c.subject, course);
    }
    const isOwn = c.noteId.startsWith(`${c.subject}-`);
    if (own.has(c.noteId) || (places.has(c.noteId) && !isOwn)) continue;
    const section = course.sectionOf.get(c.key) ?? OTHER_SECTION;
    places.set(c.noteId, { section, chapter: course.chapterOf.get(section) ?? null });
    if (isOwn) own.add(c.noteId);
  }
  return places;
}

/** Where each note stands in one course's plan, by note id: for a note several courses hold, its place in this one. */
export function placesIn(db: StudyDb, subject: string): Map<string, NotePlace> {
  const sectionOf = sectionOfConcepts(db, subject);
  const chapterOf = new Map(plannedSections(db, subject).map((s) => [s.title, s.chapter]));
  const places = new Map<string, NotePlace>();
  for (const c of conceptPlaces(db, subject)) {
    if (c.status === "dropped") continue;
    const section = sectionOf.get(c.key) ?? OTHER_SECTION;
    places.set(c.noteId, { section, chapter: chapterOf.get(section) ?? null });
  }
  return places;
}

/** One section of a course with the concepts it holds now, in teaching order. */
export interface CourseSection {
  title: string;
  /** The chapter the section belongs to, or null when it stands outside one. */
  chapter: string | null;
  concepts: { key: string; title: string }[];
}

/**
 * A course's sections as the user ticks them: the concepts of the approved plans that are not dropped, each under its section, the
 * sections in the order their first concept comes in teaching order. Empty while the course has no approved plan.
 */
export function courseSections(db: StudyDb, subject: string, rows = conceptPlaces(db, subject), plan = planRow(db, subject)?.plan): CourseSection[] {
  const sectionOf = sectionOfConcepts(db, subject, rows);
  const chapterOf = new Map(plannedSections(db, subject, plan).map((s) => [s.title, s.chapter]));
  const sections: CourseSection[] = [];
  for (const c of rows) {
    if (c.status === "dropped") continue;
    const title = sectionOf.get(c.key) ?? OTHER_SECTION;
    let section = sections.find((s) => s.title === title);
    if (section === undefined) sections.push((section = { title, chapter: chapterOf.get(title) ?? null, concepts: [] }));
    section.concepts.push({ key: c.key, title: c.title });
  }
  return sections;
}

/**
 * The part of a course that can be practised: its sections with only their skills (the concepts learned to Apply), and beside them the
 * concepts it only explains. A section with no skill is left out.
 */
export function skillSections(db: StudyDb, subject: string): { sections: CourseSection[]; explained: { key: string; title: string }[] } {
  const rows = conceptPlaces(db, subject);
  const skills = new Set(rows.filter((c) => c.depth === "Apply").map((c) => c.key));
  const all = courseSections(db, subject, rows);
  return {
    sections: all.map((s) => ({ ...s, concepts: s.concepts.filter((c) => skills.has(c.key)) })).filter((s) => s.concepts.length > 0),
    explained: all.flatMap((s) => s.concepts.filter((c) => !skills.has(c.key))),
  };
}

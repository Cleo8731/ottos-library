// The sections of a course's plan and the concepts in each (PD-41's tick boxes, Practice's sections). A course's own plan and the plans for
// later concepts the user said yes to both name sections; a concept no section holds (a recommended addition of an imported course) sits in
// "Other concepts". Both Review's goal scopes and Practice read the plan through here, so a section means the same thing everywhere.
import type { StudyDb } from "../db.ts";
import { conceptRows, moreRows, planRow } from "./state.ts";

/** The section a course has put each concept in, by concept key: the course's own plan, and the plans for later concepts the user said yes to. */
export function sectionOfConcepts(db: StudyDb, subject: string): Map<string, string> {
  const map = new Map<string, string>();
  const take = (sections: { title: string; concepts: { key: string }[] }[] | undefined): void => {
    for (const s of sections ?? []) for (const c of s.concepts) if (!map.has(c.key)) map.set(c.key, s.title);
  };
  take(planRow(db, subject)?.plan?.sections);
  for (const more of moreRows(db, subject)) if (more.status === "approved") take(more.plan?.sections);
  return map;
}

/** The fallback section for a concept no plan section holds (a recommended addition of an imported course). */
export const OTHER_SECTION = "Other concepts";

/** One section of a course with the concepts it holds now, in teaching order. */
export interface CourseSection {
  title: string;
  concepts: { key: string; title: string }[];
}

/**
 * A course's sections as the user ticks them: the concepts of the approved plans that are not dropped, each under its section, the
 * sections in the order their first concept comes in teaching order. Empty while the course has no approved plan.
 */
export function courseSections(db: StudyDb, subject: string): CourseSection[] {
  const sectionOf = sectionOfConcepts(db, subject);
  const sections: CourseSection[] = [];
  for (const c of conceptRows(db, subject)) {
    if (c.status === "dropped") continue;
    const title = sectionOf.get(c.key) ?? OTHER_SECTION;
    let section = sections.find((s) => s.title === title);
    if (section === undefined) sections.push((section = { title, concepts: [] }));
    section.concepts.push({ key: c.key, title: c.title });
  }
  return sections;
}

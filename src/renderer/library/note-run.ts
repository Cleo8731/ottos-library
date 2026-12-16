// A note page's way through its course (the user, 2026-12-15): the course's notes in teaching order, across its sections and
// chapters, written or not, the same order as the Library's list of the course. A note page links to the notes before and after it
// in that order, says where it stands in its section, and holds the course's "Studied before" tick for its concept. A note several
// courses hold follows one of them, picked by where the user came from (pickCourse).
import type { QueueStatus, SubjectCourse } from "../../shared/courses.ts";

/** One note of a course's order. */
export interface RunNote {
  id: string;
  /** The concept's key in the course's plan, which its "Studied before" tick is saved under. */
  key: string;
  title: string;
  section: string;
  /** False while its text is not written yet (waiting, being written, or failed). */
  written: boolean;
  /** Whether the concept counts as studied before in this course: its own tick, else its section's mark. */
  studied: boolean;
}

/** A course, by its code and name. */
export interface RunCourse {
  code: string;
  name: string;
}

/** What a note's page shows of its way through a course: the course it follows, every course that holds it, and its place. */
export interface NoteRunView {
  course: RunCourse;
  /** Every course that holds the note, in the courses' order; more than one makes the course's name a choice. */
  courses: RunCourse[];
  place: RunPlace;
}

/** Where a note stands in its course's order, and its neighbours. */
export interface RunPlace {
  note: RunNote;
  previous: RunNote | null;
  next: RunNote | null;
  /** The note's place in its section, counted from 1, and how many notes the section has, written or not. */
  inSection: number;
  ofSection: number;
}

const NOT_WRITTEN: readonly QueueStatus[] = ["shell", "queued", "writing", "failed"];

/** What the Library knows of its notes, which a course's own rows may not: each note's title, and which notes have no text yet. */
export interface LibraryNotes {
  titles: ReadonlyMap<string, string>;
  unwritten: ReadonlySet<string>;
}

/**
 * A course's notes in teaching order, written or not. A dropped concept is left out, as the course leaves it out. A note the Library
 * holds takes its title and whether it is written from the Library: a course that reuses another course's note has its own wording
 * for it, and its row says "existing" while the other course may still be writing it.
 */
export function courseOrder(course: SubjectCourse, library: LibraryNotes | null = null): RunNote[] {
  const byKey = new Map(course.queue.map((q) => [q.key, q] as const));
  return course.studiedSections.flatMap((section) =>
    section.items.flatMap((concept): RunNote[] => {
      const item = byKey.get(concept.key);
      if (item === undefined || item.status === "dropped") return [];
      const title = library?.titles.get(item.noteId);
      const written = title === undefined ? !NOT_WRITTEN.includes(item.status) : !(library?.unwritten.has(item.noteId) ?? false);
      return [{ id: item.noteId, key: concept.key, title: title ?? item.title, section: section.title, written, studied: concept.studied }];
    }),
  );
}

/** Where a note stands in a course's order, or null when the course does not hold it. */
export function placeInRun(order: readonly RunNote[], id: string): RunPlace | null {
  const index = order.findIndex((n) => n.id === id);
  const note = order[index];
  if (note === undefined) return null;
  const section = order.filter((n) => n.section === note.section);
  return {
    note,
    previous: order[index - 1] ?? null,
    next: order[index + 1] ?? null,
    inSection: section.indexOf(note) + 1,
    ofSection: section.length,
  };
}

let headingWanted: string | null = null;

/** Asks the page of the note `id`, once it is shown, to put the keyboard on its title (NoteReader). */
export function wantHeadingFocus(id: string): void {
  headingWanted = id;
}

/** Whether the page of the note `id`, just shown, should put the keyboard on its title; asking answers once. */
export function takeHeadingFocus(id: string): boolean {
  const wanted = headingWanted === id;
  if (wanted) headingWanted = null;
  return wanted;
}

/**
 * A note's terms less the ones that only repeat its title: the same words, but for spaces at the ends, and for case where case means
 * nothing. Case counts in a short term or one with capitals in a row (MB and Mb, CO and Co are different things).
 */
export function otherTerms(terms: readonly string[], title: string): string[] {
  const name = title.trim();
  const caseMatters = (s: string): boolean => s.length <= 3 || /[A-Z]{2}/.test(s);
  return terms.filter((term) => {
    const t = term.trim();
    if (t === name) return false;
    return t.toLowerCase() !== name.toLowerCase() || caseMatters(t) || caseMatters(name);
  });
}

/**
 * The course a note page follows: the first course of `prefer` that holds the note (the course the user came from, then the one
 * they were browsing), else the first course that holds it, in the courses' order; null when no course holds it. `holders` are
 * the courses that hold the note, in the courses' order.
 */
export function pickCourse(holders: readonly string[], ...prefer: readonly (string | null | undefined)[]): string | null {
  return prefer.find((code): code is string => code != null && holders.includes(code)) ?? holders[0] ?? null;
}

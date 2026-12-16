// The Library's outline (the courses' side of the split page): each course's sections in the plan's order, each with the chapter
// it belongs to, and each section's notes with how each stands. It is plain data made from what the window already loads (the
// courses and the graph), so the tree, the search results and the graph read one grouping, and a test can check it.
import { chapterRuns, type CoursesView, type QueueItemView } from "../../shared/courses.ts";
import type { LibraryGraph, RecallState } from "../../shared/notes.ts";
import { OTHER_NOTES } from "./graph/regions.ts";

/**
 * How a note stands. Not written yet: "failed" (it could not be written), "writing", "waiting" (its turn has not come) or
 * "unwritten" (the app writes it when the user is close to it). Written: "never" studied, "due" for review, or "studied".
 */
export type NoteState = "failed" | "writing" | "waiting" | "unwritten" | "never" | "due" | "studied";

/** The words at the right of a note's row; none for a studied note that is not due, whose dot says it. */
export const STATE_WORDS: Record<NoteState, string> = {
  failed: "Could not be written",
  writing: "Being written",
  waiting: "Waiting to be written",
  unwritten: "Not written yet",
  never: "Not studied yet",
  due: "Due",
  studied: "",
};

/** True for a note that has no text yet: it is drawn as a ring, as the graph draws it. */
export function isUnwritten(state: NoteState): boolean {
  return state === "failed" || state === "writing" || state === "waiting" || state === "unwritten";
}

export interface OutlineNote {
  id: string;
  title: string;
  state: NoteState;
}

export interface OutlineSection {
  title: string;
  /** The chapter the section belongs to, or null when it stands outside one. */
  chapter: string | null;
  /** The key of the section's region in the graph (regions.ts), which a press on the row zooms to. */
  region: string;
  /** In teaching order. */
  notes: OutlineNote[];
  /** How many of its notes are written. */
  written: number;
}

export interface OutlineCourse {
  code: string;
  /** Empty until the course's plan has had its yes: a plan that waits has no notes. */
  sections: OutlineSection[];
}

export interface Outline {
  courses: OutlineCourse[];
  /** The notes no course holds (a general note no plan lists), by title. */
  loose: OutlineNote[];
}

function written(recall: RecallState | undefined): NoteState {
  if (recall === undefined || recall.kind === "never") return "never";
  return recall.due ? "due" : "studied";
}

function stateOf(item: QueueItemView, recall: RecallState | undefined): NoteState {
  if (item.status === "failed") return "failed";
  if (item.status === "writing") return "writing";
  if (item.status === "queued") return "waiting";
  if (item.status === "shell") return "unwritten";
  return written(recall);
}

/** The outline of every course, in the courses' own order. A dropped concept is left out, as the course leaves it out. */
export function buildOutline(courses: CoursesView, library: LibraryGraph): Outline {
  const held = new Set<string>();
  // A course that reuses a note another course writes holds it as "existing"; until that course has written it, the note stands as
  // the writing course's row does (not written yet, waiting, being written or failed), not as written.
  const writers = new Map(courses.subjects.flatMap((c) => c.queue.filter((q) => q.status === "shell" || q.status === "queued" || q.status === "writing" || q.status === "failed").map((q) => [q.noteId, q] as const)));
  const built = courses.subjects.map((course): OutlineCourse => {
    const byKey = new Map(course.queue.map((q) => [q.key, q]));
    const sections = course.studiedSections.map((section): OutlineSection => {
      const notes = section.keys.flatMap((key): OutlineNote[] => {
        const item = byKey.get(key);
        if (item === undefined || item.status === "dropped") return [];
        held.add(item.noteId);
        const writer = item.status === "existing" ? writers.get(item.noteId) : undefined;
        return [{ id: item.noteId, title: item.title, state: stateOf(writer ?? item, library.recall[item.noteId]) }];
      });
      // The graph names a section's region by the section the plan gives its notes (and "Other notes" for a note the plan's
      // sections do not list), so the key is read from a note's own placement.
      const placed = notes.flatMap((n) => library.placements[n.id] ?? []).find((p) => p.course === course.code);
      const region = placed === undefined ? section.title : (placed.section ?? OTHER_NOTES);
      return { title: section.title, chapter: section.chapter, region: `${course.code}/${region}`, notes, written: notes.filter((n) => !isUnwritten(n.state)).length };
    });
    return { code: course.code, sections: sections.filter((s) => s.notes.length > 0) };
  });
  const loose = library.graph.notes
    .filter((n) => !held.has(n.id))
    .map((n): OutlineNote => ({ id: n.id, title: n.title, state: n.shell === true ? "unwritten" : written(library.recall[n.id]) }))
    .sort((a, b) => a.title.localeCompare(b.title));
  return { courses: built, loose };
}

/**
 * How the notes of a course stand, counted from its sections: the ones that have their text (the number in brackets after the
 * course's name, so the sections' numbers add up to it), the ones that could not be written, and the ones not written yet.
 */
export function noteCounts(sections: readonly OutlineSection[]): { written: number; failed: number; notYet: number } {
  const notes = sections.flatMap((s) => s.notes);
  const written = notes.filter((n) => !isUnwritten(n.state)).length;
  const failed = notes.filter((n) => n.state === "failed").length;
  return { written, failed, notYet: notes.length - written - failed };
}

/** Where a note sits in the outline: its course and its section. A note several courses hold has one place in each. */
export interface Place {
  course: string;
  section: string;
}

/** Every place of a note, in the courses' order. Empty for a note no course holds. */
export function placesOf(outline: Outline, id: string): Place[] {
  const places: Place[] = [];
  for (const course of outline.courses) {
    for (const section of course.sections) {
      if (section.notes.some((n) => n.id === id)) places.push({ course: course.code, section: section.title });
    }
  }
  return places;
}

/** The place of a note to show: the one in `prefer` (the course the user was in) when the note is there, else its first. */
export function placeOf(outline: Outline, id: string, prefer: string | null = null): Place | null {
  const places = placesOf(outline, id);
  return places.find((p) => p.course === prefer) ?? places[0] ?? null;
}

/**
 * The ids of the rows the user opens and closes, kept with the app's open folds (Fold.tsx), so leaving the Library keeps them. A
 * section's id is kept while its notes are shown. A chapter's is kept while the chapter is collapsed, so that a chapter nobody
 * has touched shows its sections, as a table of contents does; `key` is the key of the chapter's run (chapterRuns).
 */
export const rowId = {
  section: (code: string, title: string): string => `library/section/${code}/${title}`,
  chapterCollapsed: (code: string, key: string): string => `library/chapter-collapsed/${code}/${key}`,
};

/** The fold of the chapter a section stands under in a course's contents, or null for a section outside a chapter. */
export function chapterFoldOf(outline: Outline, course: string, section: string): string | null {
  const sections = outline.courses.find((c) => c.code === course)?.sections ?? [];
  const run = chapterRuns(sections).find((r) => r.chapter !== null && r.sections.some((s) => s.title === section));
  return run === undefined ? null : rowId.chapterCollapsed(course, run.key);
}

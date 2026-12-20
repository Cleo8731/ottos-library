// What the Library shows, kept by the app (lasting.ts), so leaving the Library and coming back shows the same thing: the page that
// is open across it (a note, a course's page, the form that adds a course), what the courses' side shows (the list of courses, or
// one course), the note that is marked on both sides, and the note in a window of its own. The sections the user opened are kept
// with the app's open folds (outline.ts, rowId).
import type { StudyNote } from "../../shared/practice-item.ts";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { lasting, setLasting, useLasting } from "../lasting.ts";

/**
 * What fills the Library under its tool bar: the two sides, or one thing across the whole page (a note, a page of one course, or the
 * form that adds a course).
 */
export type LibraryPage =
  | { kind: "split" }
  /** `course` is the course whose order the note's page follows (note-run.ts): the one the user came from. */
  | { kind: "note"; id: string; course?: string }
  /** `mark` names a saved source whose row the course's Materials opens on (a note's source line led there). */
  | { kind: "course"; code: string; what: CoursePageKind; mark?: string }
  | { kind: "add" };

const SPLIT: LibraryPage = { kind: "split" };
const PAGE = "library/page";

export function useLibraryPage(): [LibraryPage, (next: LibraryPage) => void] {
  return useLasting<LibraryPage>(PAGE, SPLIT);
}

/**
 * Sets what the Library shows when it is opened next: Home's banner for a course opens the page that answers it. The courses'
 * side shows that course too, so closing the page leaves the user at the course it was about.
 */
export function showLibraryPage(page: LibraryPage): void {
  setLasting<LibraryPage>(PAGE, page, SPLIT);
  if (page.kind === "course") setLasting<LeftAt>(LEFT_AT, { kind: "course", code: page.code }, LIST);
}

/**
 * What the courses' side shows: the list of every course, one course (its name, what waits for the user, its sections and their
 * notes), or the notes no course holds.
 */
export type LeftAt = { kind: "list" } | { kind: "course"; code: string } | { kind: "loose" };

const LIST: LeftAt = { kind: "list" };
const LEFT_AT = "library/left-at";

export function useLeftAt(): [LeftAt, (next: LeftAt) => void] {
  return useLasting<LeftAt>(LEFT_AT, LIST);
}

/**
 * The course whose own graph is shown, or null for every course. Picking a course on the courses' side shows its graph (the user,
 * 2026-12-19); "All courses" over the graph sets it back to null. It counts only while the courses' side shows that course.
 */
export function useGraphCourse(): [string | null, (next: string | null) => void] {
  return useLasting<string | null>("library/graph-course", null);
}

/**
 * Where the Library is, as the app's list of places keeps it (nav.ts): what is open across it and what the courses' side shows.
 * "" is the Library's first screen, the two sides with the list of courses. Each place is written one way only, so two
 * writings of the same place are equal.
 */
export function libraryPlace(page: LibraryPage, left: LeftAt): string {
  if (page.kind === "split" && left.kind === "list") return "";
  const open: LibraryPage =
    page.kind === "note"
      ? { kind: "note", id: page.id, ...(page.course === undefined ? {} : { course: page.course }) }
      : page.kind === "course"
        ? { kind: "course", code: page.code, what: page.what, ...(page.mark === undefined ? {} : { mark: page.mark }) }
        : { kind: page.kind };
  const side: LeftAt = left.kind === "course" ? { kind: "course", code: left.code } : { kind: left.kind };
  return JSON.stringify({ page: open, left: side });
}

/** The place `libraryPlace` wrote. */
export function readLibraryPlace(at: string): { page: LibraryPage; left: LeftAt } {
  if (at === "") return { page: SPLIT, left: LIST };
  return JSON.parse(at) as { page: LibraryPage; left: LeftAt };
}

/** The note marked on both sides, and the course whose row marked it (a note several courses hold has a row in each); null for none. */
export interface Chosen {
  id: string;
  course: string | null;
}

export function useChosen(): [Chosen | null, (next: Chosen | null) => void] {
  return useLasting<Chosen | null>("library/chosen", null);
}

/** The Library's note in a window of its own: the window and the note it was opened on. Null while that window is closed. */
export interface WindowNote {
  win: Window;
  note: StudyNote;
}

const WINDOW_NOTE = "library/window-note";

export function useWindowNote(): [WindowNote | null, (next: WindowNote | null) => void] {
  return useLasting<WindowNote | null>(WINDOW_NOTE, null);
}

export function windowNote(): WindowNote | null {
  return lasting<WindowNote | null>(WINDOW_NOTE, null);
}

export function setWindowNote(next: WindowNote | null): void {
  setLasting<WindowNote | null>(WINDOW_NOTE, next, null);
}

/** Which tab of the Library's settings window is open, and the course its course tab shows. */
export interface SettingsAt {
  tab: "courses" | "graph";
  /** The course picked in the course tab; null picks the first course. */
  course: string | null;
}

const SETTINGS_AT: SettingsAt = { tab: "courses", course: null };

export function useSettingsAt(): [SettingsAt, (next: SettingsAt | ((now: SettingsAt) => SettingsAt)) => void] {
  return useLasting<SettingsAt>("library/settings-at", SETTINGS_AT);
}

/** Points the Library's settings window at a course's settings, for the press that then opens the window. */
export function pointSettingsAt(course: string): void {
  setLasting<SettingsAt>("library/settings-at", () => ({ tab: "courses", course }), SETTINGS_AT);
}

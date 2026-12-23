// What the first-run screen, Home's "Add a subject" and the main process agree on (M2, M3, M5, M6, M27).
import { purposeTooLong } from "./input-caps.ts";
import type { Background } from "./background.ts";
import type { GoalKind } from "./goals.ts";
import type { MaterialRole } from "./materials.ts";
import type { GoalLevel } from "./review.ts";

/** A subject's leader (M27): the app teaches it (taught), follows the user's class (course), or only reviews what was saved (collected). */
export type SubjectMode = "taught" | "course" | "collected";

/** How a subject's course comes about when the user adds it: the app plans it (taught), or it is made from the user's pages (course, M27). */
export type CourseMode = Extract<SubjectMode, "taught" | "course">;
export const COURSE_MODES: readonly CourseMode[] = ["taught", "course"];

/**
 * The three kinds of course the user picks from (the user, 2026-12-07): taught (the app plans and teaches it), course (made from the user's
 * pages, taught by the app) and class (made from the
 * user's pages and learned in their class: no lessons unless asked, and Review and Practice as soon as each note is written).
 */
export type CourseKind = "taught" | "course" | "class";
export const COURSE_KINDS: readonly CourseKind[] = ["taught", "course", "class"];

/** A subject's kind from how it is made and who teaches it. */
export const kindOf = (s: { mode: SubjectMode; inClass?: boolean | undefined }): CourseKind => (s.mode !== "course" ? "taught" : s.inClass === true ? "class" : "course");

/** How a subject of a kind is made, and whether its class teaches it. */
export const kindFields = (kind: CourseKind): { mode: CourseMode; inClass: boolean } => ({ mode: kind === "taught" ? "taught" : "course", inClass: kind === "class" });

/** Something to prepare for, as the first-run screen sends it: each becomes a practice schedule of the courses it names. */
export interface FirstRunGoal {
  name: string;
  /** Its day, "YYYY-MM-DD"; an empty string for none. */
  dueDate: string;
  /** The codes of the subjects it is for; none when left out. */
  subjects?: string[];
  /** What it covers, in the user's words; empty or left out for none. */
  description?: string;
  /** Exam, Interview or Other (PD-40); left out, Other. */
  kind?: GoalKind;
  /** How well prepared the user wants to be; left out, Strong (RD-46). */
  level?: GoalLevel;
}

/** A subject the user adds, at the first run or later. */
export interface NewSubject {
  /** The note ids' prefix: 2 to 4 lowercase letters, made from the name (`subjectCodeFor`) and unique. */
  code: string;
  name: string;
  mode: CourseMode;
  /** True for a course made from the user's pages that their class teaches (kind "class"); left out or false otherwise. */
  inClass?: boolean;
  /** What the user wants from the course, in their own words. The forms ask for it and the main process refuses a course without it. */
  purpose?: string;
}


/** One of the user's own pages already saved for a subject, as the first-run screen lists it. */
export interface SavedPage {
  id: string;
  /** The name notes cite it by. */
  short: string;
  /** The name the file had when it was given; empty when unknown. */
  fileName: string;
  /** Where the file was inside the zip or folder it came from (with that zip's or folder's name at the top); null for a file given alone. */
  path: string | null;
  /** True while the page can still be removed (nothing has used it yet). */
  removable: boolean;
  /** True for gap material: a file dropped on a Refine area, which fills gaps in the plan and does not guide it. */
  forGaps: boolean;
  /** True for a whole book (BOOK_CHARS in materials.ts): beside the course's other files, the form asks what it is for. */
  book: boolean;
  /** What the learner said the file is for: teach from it, or extra reading (gaps); null while they have not said. */
  role: MaterialRole | null;
}

/**
 * Why a new course's words on what the user wants from it cannot be taken, in plain words; null when they can. Every course says it
 * (the user, 2026-12-22): its planner follows these words first, and without them it would have to guess.
 */
export function purposeProblem(subject: Pick<NewSubject, "name" | "purpose">): string | null {
  const words = typeof subject.purpose === "string" ? subject.purpose.trim() : "";
  return words === "" ? `Please say what you want from ${subject.name.trim()}.` : purposeTooLong(subject.name.trim(), words);
}

export interface FirstRunInput {
  /** The user's own words about themselves. */
  background: Background;
  /** What the user prepares for in these courses. */
  goals: FirstRunGoal[];
  subjects: NewSubject[];
  /** The daily review time in minutes, the same for every day; null or left out when the user typed none, and Home's Review box then asks for it. */
  minutes?: number | null;
}

/** What the first-run screen starts with. */
export interface FirstRunState {
  /** True once the first run is done; the app then opens its normal screens. */
  done: boolean;
}

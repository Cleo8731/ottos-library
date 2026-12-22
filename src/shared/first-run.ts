// What the first-run screen, Home's "Add a subject" and the main process agree on (M2, M3, M5, M6, M27).
import type { GoalFields, GoalKind } from "./goals.ts";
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

/** One goal as the first-run screen sends it: its name, an optional date, the subjects it serves, and the Goals page's other fields. */
export interface FirstRunGoal {
  name: string;
  /** The goal's date, "YYYY-MM-DD"; an empty string for none. */
  dueDate: string;
  /** The codes of the subjects the user ticked for this goal (RD-53); none when left out. */
  subjects?: string[];
  /** What the goal is for or what it covers, as on the Goals page; empty or left out for none. The course planners read it. */
  description?: string;
  /** Exam, Interview or Other (PD-40); left out, Other. */
  kind?: GoalKind;
  /** How well the user wants to know it by its date; left out, Strong (RD-46). */
  level?: GoalLevel;
  /** "Put it first each day"; left out, no. */
  putFirst?: boolean;
}

/** A subject the user adds, at the first run or later. */
export interface NewSubject {
  /** The note ids' prefix: 2 to 4 lowercase letters, made from the name (`subjectCodeFor`) and unique. */
  code: string;
  name: string;
  mode: CourseMode;
  /** True for a course made from the user's pages that their class teaches (kind "class"); left out or false otherwise. */
  inClass?: boolean;
}

/** The goals a subject added after the first run serves (RD-53): ticked goals of the user's, and goals made with "New goal" that are saved only when the subject is. */
export interface SubjectGoals {
  goalIds: number[];
  newGoals: GoalFields[];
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

/** The example shown in the empty About you box, at the first run and in Settings > About you. */
export const ABOUT_ME_EXAMPLE = "For example: I am a nurse with a biology degree. I have never programmed, and I last did maths at school.";

export interface FirstRunInput {
  /** The user's own words about themselves. */
  aboutMe: string;
  /** The goals in the user's order; the order breaks ties (M3.1). */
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

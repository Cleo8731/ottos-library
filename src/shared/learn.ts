// The Learn mode's side of the bridge: what the list shows, what opening a lesson gives
// back, and the progress messages while a lesson is being written. Shared by the main
// process and the window, so a change shows up as a type error on both sides.
import type { Byline } from "./byline.ts";
import type { Answers, Lesson } from "./lesson.ts";

/** Where a concept's lesson stands. */
export type LessonStatus =
  /** No lesson is written yet. */
  | "none"
  /** The Teacher is writing it now. */
  | "writing"
  /** Written and checked, not opened yet. */
  | "written"
  /** Opened and not finished: it reopens where the user left it (M22.6). */
  | "in_progress";

export interface LearnEntry {
  id: string;
  title: string;
  subject: string;
  /** The section of its course's plan that holds the concept, by title; null for a note no plan lists. */
  section: string | null;
  /** The chapter that section belongs to, by title; null when the section stands outside a chapter. */
  chapter: string | null;
  status: LessonStatus;
  /** Titles of the note's prerequisites the user has not started: pointed out, never enforced (R2). */
  buildsOn: string[];
  /** When another lesson in this subject is unfinished, its concept's title: this one waits for it (M22.6). */
  waitsFor: string | null;
  /**
   * How the concept is started already with no lesson, or null when it is not started: "class" when its course is learned in class,
   * "studied" when its section is marked Studied before (M27). Its reviews and practice do not wait for the lesson, which is there for
   * the user who wants one, so Home does not offer it as a next lesson.
   */
  startedBy: "class" | "studied" | null;
  /**
   * For a concept of a course learned in class that follows its timetable: the topic the class has not covered yet, by title. Its
   * reviews and practice wait for the class, its lesson is there for the user who wants it sooner, and Home does not offer it as a
   * next lesson. Null otherwise.
   */
  waitsForClass: string | null;
}

export interface LearnList {
  /** The concepts ready to learn, in teaching order; an unfinished lesson is first, a Studied before one included. */
  entries: LearnEntry[];
  /**
   * The concepts marked Studied before that have no finished lesson and no lesson under way, in teaching order: Learn's second tab
   * (the user, 2026-12-07). Nothing is written ahead for them; a lesson is written when the user asks.
   */
  studiedBefore: LearnEntry[];
  /** How many concepts the user has started. */
  startedCount: number;
}

/** The steps of writing a lesson, for the plain progress line; "rewriting" is the one rewrite after a failed check. */
export type LearnStage = "reading" | "writing" | "rewriting";

/** A message the main process pushes to the window while it works. */
export type LearnEvent =
  | { kind: "stage"; noteId: string; stage: LearnStage }
  /** A lesson was written, or its state changed: the list should be read again. */
  | { kind: "changed"; noteId: string }
  | { kind: "failed"; noteId: string; message: string };

export interface LessonView {
  lessonId: number;
  noteId: string;
  lesson: Lesson;
  /** Who wrote the lesson and when, for the line under its title. */
  byline: Byline;
  /** What the user has answered so far. */
  answers: Answers;
}

/** "Write lesson": written (it now shows Start), or why not, in a sentence. */
export type WriteLessonResult = { ok: true } | { ok: false; message: string };

export type OpenLessonResult = { ok: true; view: LessonView } | { ok: false; message: string };

export type FinishLessonResult =
  | {
      ok: true;
      /** The next concept to learn, or null when the list is empty. */
      next: { id: string; title: string } | null;
      /** True when this lesson started the concept; false when its class or a Studied before mark had started it, so no review moved. */
      started: boolean;
    }
  | { ok: false; message: string };

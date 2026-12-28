// The Learn mode's side of the bridge: what the list shows, what opening a lesson gives
// back, and the progress messages while a lesson is being written. Shared by the main
// process and the window, so a change shows up as a type error on both sides.
import type { Byline } from "./byline.ts";
import type { Depth } from "./courses.ts";
import type { Answers, Lesson } from "./lesson.ts";
import type { SourceKind } from "./notes.ts";
import type { LadderOfferPlace } from "./practice.ts";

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

/** Where a shared lesson fits in one course and what else is under way in that course. */
export interface LessonPlace {
  courseCode: string;
  subject: string;
  position: number;
  waitsForClass: string | null;
  waitsFor: string | null;
  waitsForId: string | null;
}

/** The course and key of the row that actually writes a prerequisite note. */
export interface PendingNote {
  subject: string;
  key: string;
  status: "shell" | "queued" | "writing" | "failed";
}

export interface LearnEntry {
  id: string;
  title: string;
  subject: string;
  /** The course to continue, independent of the one the Teacher writes for. */
  courseCode?: string;
  /** The courses that can take this lesson, each in its own order. */
  courses?: LessonPlace[];
  /** Outstanding prerequisites, by stable note id. */
  prerequisites?: string[];
  /** A prerequisite offered in place of the lesson that needs it. */
  neededFor?: { id: string; title: string };
  /** The prerequisite is planned but its note has yet to be written. */
  noteToWrite?: PendingNote;
  /** The section of its course's plan that holds the concept, by title; null for a note no plan lists. */
  section: string | null;
  /** The chapter that section belongs to, by title; null when the section stands outside a chapter. */
  chapter: string | null;
  status: LessonStatus;
  /** The lesson was asked for with "Write all" and is not written yet: null while it waits its turn, else why it could not be written. */
  asked?: string | null;
  /** Titles of the note's prerequisites the user has not started: pointed out, never enforced (R2). */
  buildsOn: string[];
  /** When another lesson in this subject is unfinished, its concept's title: this one waits for it (M22.6). */
  waitsFor: string | null;
  /** That concept's id, so a row that waits can offer the lesson it waits for; null when it waits for none. */
  waitsForId: string | null;
  /**
   * How the concept is started already with no lesson, or null when it is not started: "class" when its course is learned in class
   * and the class has covered it, "early" when the user started its topic before the class reached it,
   * "studied" when its section is marked Studied before (M27). Its reviews and practice do not wait for the lesson, which is there for
   * the user who wants one, so Home does not offer it as a next lesson.
   */
  startedBy: "class" | "early" | "studied" | null;
  /**
   * For a concept of a course learned in class that follows its timetable: the topic the class has not covered yet, by title. Its
   * reviews and practice wait for the class, its lesson is there for the user who wants it sooner, and Home does not offer it as a
   * next lesson. Null otherwise.
   */
  waitsForClass: string | null;
  /**
   * For a lesson that goes deeper, what the learner knows and what the new lesson teaches.
   */
  deeper: { from: Depth; fromCourse: string | null; to: Depth } | null;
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
  /** The course being followed. The lesson itself names the course it was written for. */
  courseCode?: string;
  lesson: Lesson;
  /** Who wrote the lesson and when, for the line under its title. */
  byline: Byline;
  /** The depth the lesson was written for, shown beside its course; null for a note no plan held. */
  depth: Depth | null;
  /** What the user has answered so far. */
  answers: Answers;
}

// ---- The course outline and History (M22.10) ----------------------------------------------------

/** One concept of a course, as Learn's Course outline lists it. */
export interface OutlineLesson {
  id: string;
  title: string;
  /**
   * "finished": its lesson is finished, and kept. "listed": Learn lists it, and `entry` says where its lesson stands; a concept
   * whose finished lesson this course needs taken deeper is listed too. "unlisted": no lesson is offered, because its note is not
   * written yet or its claims are not checked yet, or because it was split out of a note whose lesson the user took.
   */
  state: "finished" | "listed" | "unlisted";
  /** For a finished lesson (state "finished"): the kept lesson, when it was finished (ISO 8601 in UTC), and the study day that was (R20). */
  finished: { lessonId: number; at: string; day: string } | null;
  /** For a concept Learn lists: its entry, as the Learn list has it. */
  entry: LearnEntry | null;
  /** How a concept with no finished lesson was started without one: its class, the user before the class, a Studied before mark, or a split; null when it is not. */
  startedBy: "class" | "early" | "studied" | "split" | null;
  /** True when the concept is started, whichever way: an unlisted one that is started is not waiting for its note. */
  started: boolean;
  /**
   * Why no lesson can be written for an unlisted concept that is not started, from where its note stands: "waiting" for its turn to be
   * written, "writing" now, "failed", or written and its claims "unchecked". Null for every other lesson.
   */
  noteState: "waiting" | "writing" | "failed" | "unchecked" | null;
  /** The lesson was asked for with "Write all" and waits: for its turn, or for its note (`noteState`). */
  asked: boolean;
}

/** Whether "Write all" asks for this lesson: it has none yet, nobody asked for it, and its note is written or will be. */
export function toWrite(lesson: Pick<OutlineLesson, "finished" | "entry" | "noteState" | "asked">): boolean {
  if (lesson.finished !== null || lesson.asked) return false;
  return lesson.entry !== null ? lesson.entry.status === "none" : lesson.noteState === "waiting" || lesson.noteState === "writing";
}

export interface OutlineSection {
  title: string;
  lessons: OutlineLesson[];
}

/**
 * One entry of a course's list on the left: a chapter with its sections, or a section that stands outside a chapter (a course
 * with no chapters lists its sections this way). A chapter the course comes back to further on is an entry again, `again`.
 */
export interface OutlineChapter {
  /** Tells this entry from every other entry of the course, and stays the same while the course's sections do. */
  key: string;
  title: string;
  kind: "chapter" | "section";
  again: boolean;
  sections: OutlineSection[];
  /** How many of its concepts are in the course, and how many of them are started. */
  total: number;
  started: number;
  /** How many of them have a lesson: finished, under way, or written and not opened yet. */
  written: number;
  /** The first concept of the entry that is not started yet, by title; null when every one is. */
  next: string | null;
}

export interface OutlineCourse {
  /** The course's code, such as "cd". */
  code: string;
  name: string;
  /** How many concepts the course holds. */
  count: number;
  chapters: OutlineChapter[];
}

export interface LearnOutline {
  /** The courses with an approved plan, in the order they were made. */
  courses: OutlineCourse[];
  /** Why the lessons asked for with "Write all" are not being written now, and when they go on; null when nothing holds them. */
  paused: string | null;
}

/** One finished lesson, or one finished unit of a re-teach, in Learn's History. */
export interface HistoryEntry {
  kind: "lesson" | "reteach";
  /** The kept lesson's id, or the re-teach's id. */
  id: number;
  /** For a re-teach: the unit's place in it, from 0. */
  unit: number;
  title: string;
  /** The course the concept stands in now, by name; null when no course holds it any more. */
  course: string | null;
  /** The course's code, so the row can be told to a course filter; null with `course`. */
  courseCode: string | null;
  /** Other courses this version of the lesson served, for the course filter. */
  alsoServed?: string[];
  /** Its chapter, or its section when the section stands outside a chapter; null when no plan places it. */
  chapter: string | null;
  /** When it was finished, ISO 8601 in UTC, and the study day that was (R20: a day starts at 4 a.m.). */
  at: string;
  day: string;
}

/** A cited passage that reads differently now than when the lesson was shown, or is gone from its note. */
export interface PassageChange {
  noteId: string;
  claim: string;
  noteTitle: string;
  then: string;
  /** What the claim says now; null when the note no longer has it. */
  now: string | null;
}

/**
 * What a saved source states about who made it and when (core/sources/byline.ts). Each is left out when the source does not say.
 */
export interface SourceByline {
  /** Who wrote it, in the order the source gives; empty when it names nobody. */
  authors: string[];
  /** When a web page was published, or a file made: "2019-03-04", "2019-03" or "2019". */
  dated?: string;
  /** True when a web page gives only the day it was last changed, which is then `dated`. */
  updated?: true;
  /** The site's own name, as its pages give it ("Khan Academy"). */
  site?: string;
}

/**
 * What a citation shows of a saved source and where it opens, asked for by id from the store (learn-bridge.ts): the facts a
 * reference gives (who, when, where it was published, where to find it, when it was saved) and the courses whose Materials hold it.
 */
export interface SourceFacts extends SourceByline {
  /** The page's address; empty for a file the user gave. */
  url: string;
  kind: SourceKind;
  courses: string[];
  title: string;
  /** The short name its claims are marked with ("Khan Academy"). */
  short: string;
  /** The extension of the file as it was saved or given: "html" for a web page, "pdf", "docx" and so on; "" when there is none. */
  format: string;
  /** For the user's own file: its name, with where it was in the zip or folder it came from ("Week 2/lecture.pdf"). */
  file?: string;
  /** When it was saved or given, ISO 8601 in UTC. */
  takenAt: string;
}

/** A finished lesson or re-teach unit, opened to read again as it was shown: no model call, and nothing in it can change. */
export interface KeptLessonView {
  lesson: Lesson;
  byline: Byline;
  /** The depth the lesson was written for; null for a re-teach unit or a note no plan held. */
  depth: Depth | null;
  answers: Answers;
  /** When it was finished, ISO 8601 in UTC. */
  finishedAt: string;
  /** The figures' owner, for a lesson that has figures kept with it (figures/kept.ts); null for a re-teach unit. */
  lessonId: number | null;
  /** True when the note the lesson teaches has changed since the lesson was written. */
  noteChanged: boolean;
  /** The cited passages that read differently now, in the order the lesson cites them. */
  changes: PassageChange[];
}

/** "Write lesson": written (it now shows Start), or why not, in a sentence. */
export type WriteLessonResult = { ok: true } | { ok: false; message: string };

export type OpenLessonResult = { ok: true; view: LessonView } | { ok: false; message: string };

export type FinishLessonResult =
  | {
      ok: true;
      /**
       * The lesson the page offers next, always in the finished lesson's course (`nextAfterFinish`, shared/learn-next.ts); null when that
       * course has none to offer, whatever other courses have.
       */
      next: { id: string; title: string; neededFor?: { id: string; title: string } } | null;
      /** The course to continue, by name and stable code where known. */
      course: string | null;
      courseCode?: string;
      /** True when this lesson started the concept; false when its class or a Studied before mark had started it, so no review moved. */
      started: boolean;
      /** The section whose Practice ladders the page offers to plan, when ladders are planned only when asked; null when there is no offer. */
      ladders: LadderOfferPlace | null;
    }
  | { ok: false; message: string };

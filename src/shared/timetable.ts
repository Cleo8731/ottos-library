// A course's timetable (milestone 5b, step 6): the topics its class teaches, in order, with the day or week of each, and its exams.
// The app reads it from the files the course has as course facts (a syllabus, a schedule), and the user corrects it. An exam is
// offered as a practice schedule with its date and what it covers. In a course learned in class, a topic's notes start once the class has
// covered the topic. This is what the window and the main process agree on.

export type TimetableKind = "topic" | "exam";

/** Where a course's timetable stands. */
export type TimetableStage =
  /** The course has no file of course facts, so there is nothing to read a timetable from. */
  | "none"
  /** It has one, and its plan waits for the user's yes: the timetable is read after it. */
  | "after-yes"
  /** A timetable was read, is being read, or could not be read. */
  | "made";

/** One row of a timetable, as the page shows it. */
export interface TimetableRow {
  id: number;
  title: string;
  /** The first or only day, "YYYY-MM-DD"; null when the row has none the app may show. */
  date: string | null;
  /** The last day, for a row of several days; null otherwise. */
  dateEnd: string | null;
  /** True when the day was worked out from the row's week number and the day week 1 starts. */
  fromWeek: boolean;
  /** The number of the row's week, when the file numbers its weeks; null otherwise. */
  week: number | null;
  /** The file's own words for when ("Week 3", "TBD"); empty when it gave none. The page shows them for a row with no day. */
  when: string;
  /** The lines of the file the row was read from; empty for a row the user added. */
  passage: string;
  /** The name of that file; null for a row the user added. */
  file: string | null;
}

export interface TimetableTopic extends TimetableRow {
  /** True when the class has covered the topic, or the course does not follow its timetable's dates (`TimetableView.paced`). */
  covered: boolean;
  /** True when the user started the topic's notes and the class has not covered it yet. */
  started: boolean;
  /** How many notes of the course's plan the topic teaches: the notes that start when the class has covered it. */
  notes: number;
}

/** Where an exam stands as a practice schedule. */
export type ExamState =
  /** It waits for the user's word: a schedule, a link to one they have, or none. */
  | "ask"
  /** It has a schedule. */
  | "schedule"
  /** The user wants no schedule for it. */
  | "none"
  /** An earlier exam is not over yet: exams are asked about one after the other (the user, 2026-12-23). */
  | "later"
  /** It covers no skill, so there is nothing to practise for it. */
  | "no-skill"
  /** Its day has come, so there is no day left to plan. */
  | "passed";

export interface TimetableExam extends TimetableRow {
  /** What it covers, in the file's words; empty when the file does not say. */
  covers: string;
  /** What a schedule made from it covers of the course's plan: "The whole course", or the plan's sections by name ("part of" before one it covers in part). */
  wouldCover: string;
  state: ExamState;
  /** Its schedule; null for an exam with none. */
  schedule: { id: number; name: string } | null;
  /** For an exam with a schedule: a day the files give that is not the schedule's, until the user says which holds. */
  fileDate: string | null;
  /** A schedule of this course on the exam's own day, which is most likely for this exam already; null when there is none. */
  likely: number | null;
}

/** A schedule an exam can be linked to: one for this course that no other exam of the timetable is linked to. */
export interface LinkableSchedule {
  id: number;
  name: string;
  dueDate: string | null;
}

export interface TimetableView {
  subject: string;
  /** The course's name. */
  name: string;
  stage: TimetableStage;
  /** True while a call reads the files. A second read keeps the rows of the first in view until it is done. */
  reading: boolean;
  /** Why the last read did not work out, in one sentence; null when it did, or none ran. */
  failure: string | null;
  /** The files the timetable is read from: the course's files of course facts. */
  files: { id: string; name: string }[];
  /** The user's word on whether the files' dates are their own class's, for this term; null while they have not said. */
  own: boolean | null;
  /** True while that word is asked for: the files gave days or weeks, and the user has not said. */
  askOwn: boolean;
  /** The day week 1 starts, while a row's day is worked out from it: the user's day, or the one the files' own dated weeks give. Null otherwise. */
  weekOne: string | null;
  /** True while that day is asked for: the files number a week without a day, and date no numbered week. */
  askWeekOne: boolean;
  /** Today's study day, "YYYY-MM-DD". */
  today: string;
  /** True when the course is learned in class. */
  inClass: boolean;
  /**
   * True when the course's notes follow the class's pace: it is learned in class, the user said the files' dates are their own
   * class's, and a topic has a day. A topic's notes then start once the class has covered it, and the page lists the topics as
   * covered and not covered yet.
   */
  paced: boolean;
  /** How many days the class runs behind the timetable's days (ahead, when negative); 0 when it follows them. */
  shift: number;
  topics: TimetableTopic[];
  exams: TimetableExam[];
  schedules: LinkableSchedule[];
}

/** What a course's timetable waits for, as the course's banners count it (course-needs.ts). */
export interface TimetableNeeds {
  /** The user has not said whether the files' dates are their own class's, or which day week 1 starts. */
  confirm: boolean;
  /** 1 while an exam waits for the user's word on a schedule: one is asked about at a time. */
  exams: number;
  /** Exams whose files give another day than their schedule has. */
  dates: number;
  /** Why the last read did not work out; null when it did, or none ran. */
  failure: string | null;
}

/** A course whose timetable waits for nothing. */
export const NO_TIMETABLE_NEEDS: TimetableNeeds = { confirm: false, exams: 0, dates: 0, failure: null };

/** A row as the user typed it. */
export interface TimetableRowInput {
  /** The row to change; null adds a row. */
  id: number | null;
  kind: TimetableKind;
  title: string;
  /** The row's day, "YYYY-MM-DD"; null for none. A row of several days keeps its length when its first day moves. */
  date: string | null;
}

/**
 * The user's word on an exam: make a schedule for it, link it to one they have, none, or ask again (which takes back an earlier "none", or
 * unlinks a schedule without removing it).
 */
export type ExamAnswer = { kind: "make" } | { kind: "link"; goalId: number } | { kind: "none" } | { kind: "ask" };

/** `scheduleId`: the schedule an answer made, for the window to open. */
export type TimetableResult = { ok: true; scheduleId?: number } | { ok: false; reason: string };

/** The timetable's part of the bridge between the window and the main process. `OttoApi` extends this. */
export interface TimetableApi {
  /** A course's timetable; null when there is no such course. */
  getTimetable(subject: string): Promise<TimetableView | null>;
  /** Whether the files' dates are the user's own class's, for this term. */
  answerTimetableOwn(subject: string, own: boolean): Promise<TimetableResult>;
  /** The day week 1 starts; null takes it away. */
  setTimetableWeekOne(subject: string, day: string | null): Promise<TimetableResult>;
  /** Adds a row or changes one. The row is then the user's: a later read of the files leaves it as it is. */
  saveTimetableRow(subject: string, row: TimetableRowInput): Promise<TimetableResult>;
  removeTimetableRow(subject: string, id: number): Promise<TimetableResult>;
  answerExam(subject: string, id: number, answer: ExamAnswer): Promise<TimetableResult>;
  /** For a linked exam whose files give another day than its schedule has: the schedule takes the files' day, or keeps its own. */
  answerExamDate(subject: string, id: number, useFileDate: boolean): Promise<TimetableResult>;
  /** Reads the files again, in one call. Rows the user added or changed stay. */
  readTimetableAgain(subject: string): Promise<TimetableResult>;
  /** In a course learned in class: starts a topic's notes now, before the class has covered it. */
  startTimetableTopic(subject: string, id: number): Promise<TimetableResult>;
  /** In a course learned in class: the class has covered the topics through this one, and no later one. The later days move with it. */
  setCoveredThrough(subject: string, id: number): Promise<TimetableResult>;
  /** Takes back what `setCoveredThrough` moved: the class follows the timetable's days again. */
  followTimetableDates(subject: string): Promise<TimetableResult>;
  /** Calls back when a course's timetable changes; returns a function that stops the calls. */
  onTimetableChanged(callback: () => void): () => void;
}

export const TIMETABLE_CHANNELS = {
  getTimetable: "otto:get-timetable",
  answerTimetableOwn: "otto:answer-timetable-own",
  setTimetableWeekOne: "otto:set-timetable-week-one",
  saveTimetableRow: "otto:save-timetable-row",
  removeTimetableRow: "otto:remove-timetable-row",
  answerExam: "otto:answer-exam",
  answerExamDate: "otto:answer-exam-date",
  readTimetableAgain: "otto:read-timetable-again",
  startTimetableTopic: "otto:start-timetable-topic",
  setCoveredThrough: "otto:set-covered-through",
  followTimetableDates: "otto:follow-timetable-dates",
  /** Sent from the main process to the window. */
  timetableChanged: "otto:timetable-changed",
} as const;

/** A real "YYYY-MM-DD" day. */
export function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** The day that is `days` days after a day (before it, for a negative number). */
export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** How many days lie from one day to a later one. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

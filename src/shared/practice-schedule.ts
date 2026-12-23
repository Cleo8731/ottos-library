// Practice schedules (M29.7), as the window sees them: how the user prepares for an exam, for interviews, or for another day to know
// something by (the user, 2026-12-23). A schedule is made in two parts, as a course is. First its description is read into the skills it
// covers, and the user looks them over. Then the practice scheduler (a model call) decides the order of those skills and big problems
// and the rung each should reach at each of the three levels. With a day, the app's own code fits that into the days left at the user's
// minutes a day, and fits it again each study day from what the user did; without one the schedule is an order and a next skill.
//
// What a schedule is for is a row of the table goals, so its id is a goal's id. Nothing here touches the disk or a model.
import type { Depth } from "./courses.ts";
import type { ScopeSection, SubjectScope } from "./goal-scope.ts";
import type { GoalKind } from "./goals.ts";
import type { PracticeWaitingRow } from "./practice-lists.ts";
import type { GoalLevel } from "./review.ts";

/** One topic of a day: a lesson that starts a concept, or a skill or capstone climbed from one rung to another. */
export interface ScheduleTopic {
  /** "lesson": Learn's first or Deeper lesson for a note. */
  kind: "lesson" | "skill" | "capstone";
  /** The Practice entry: the skill a lesson opens, or the entry climbed. */
  entryId: number;
  /** For a lesson: the note it teaches. Null for a practice topic. */
  noteId: string | null;
  /** For a lesson, the deepest requirement it meets and the course to follow in Learn. */
  lessonDepth?: Depth;
  lessonSubject?: string;
  title: string;
  subjectName: string;
  section: string;
  /** For a practice topic: the first and the last rung to pass on this day, and how many rungs the ladder has. 0 for a lesson. */
  fromRung: number;
  toRung: number;
  rungCount: number;
  /** About how many minutes it takes, as the scheduler estimated. */
  minutes: number;
  /** True once the lesson was taken, or the last rung was passed. */
  done: boolean;
  /** The scheduler's one line on why this entry is here and why it goes this far. */
  why: string;
}

export interface ScheduleDay {
  /** "YYYY-MM-DD". */
  day: string;
  /** The minutes the day's topics add up to. */
  minutes: number;
  topics: ScheduleTopic[];
}

/** A skill waiting for its course's topic, including one the class will reach too late for the goal. */
export interface ScheduleWait {
  entryId: number;
  title: string;
  topic: NonNullable<PracticeWaitingRow["topic"]>;
}

/** What the shown schedule recommends next. */
export type ScheduleNext =
  | { kind: "lesson"; entryId: number; noteId: string; title: string; subject: string }
  | { kind: "practice"; entryId: number; title: string; /** The last rung to pass today; its unfilled rungs up to it pulse. */ targetRung: number };

/**
 * Where a schedule stands. The first part: "waiting" while a course of it has no confirmed plan, "reading" while its description is read,
 * "look" while the skills it covers wait for the user. The second: "ladders" while the Practice planner plans the ladders its skills lack,
 * because the scheduler needs each ladder's rungs; "planning" while the scheduler's call is running; "failed" when a step of this part
 * failed, with why; "ready".
 */
export type ScheduleState = "waiting" | "reading" | "look" | "ladders" | "planning" | "failed" | "ready";

/** What the user says of a schedule when they make one, and can change later. */
export interface ScheduleFields {
  name: string;
  kind: GoalKind;
  /** What it covers, in the user's words; empty for everything in its courses. */
  description: string;
  /** The day, "YYYY-MM-DD"; null for none. */
  dueDate: string | null;
  /** How well prepared the user wants to be. */
  level: GoalLevel;
  /** The courses it is for, by code. */
  subjects: string[];
  /** A file of one of its courses that says what it covers (a topic sheet); null for none. */
  sheet: ScheduleSheet | null;
}

export interface ScheduleSheet {
  subject: string;
  sourceId: string;
}

/** What a schedule covers in one course: the skills the course has, and which of them are ticked. */
export interface ScheduleCourse {
  code: string;
  name: string;
  /** The sections that hold a skill, with their skills only: an idea the user only wants to understand has no problems to practise. */
  sections: ScopeSection[];
  scope: SubjectScope;
  /** False while Practice is not set up for the course, so its skills have no ladders to plan. */
  practice: boolean;
}

/** What reading the description said beside its ticks. */
export interface CoversRead {
  /** One plain line for each course read, by its code, on what the schedule covers there. */
  summaries: { subject: string; text: string }[];
  /** What the description names that no course of the schedule has, in the user's words. */
  notInCourse: string[];
  /** Ideas the description names that the course only explains: they have no problems, so they are not skills. */
  onlyExplained: string[];
  /** Why the description could not be read; every skill is ticked then. */
  problem: string | null;
}

/**
 * The colours a schedule can have (the user, 2026-12-07). A new schedule gets one at random, one no other schedule has when there is
 * one; the user can change it on the schedule's page. Each theme draws its own shade of each (styles.css, [data-sched]).
 */
export const SCHEDULE_COLORS = ["blue", "purple", "teal", "orange", "pink", "gold"] as const;
export type ScheduleColor = (typeof SCHEDULE_COLORS)[number];
export const SCHEDULE_COLOR_LABEL: Record<ScheduleColor, string> = { blue: "Blue", purple: "Purple", teal: "Teal", orange: "Orange", pink: "Pink", gold: "Gold" };

export interface PracticeScheduleView {
  goalId: number;
  goalName: string;
  /** The day, "YYYY-MM-DD"; "" for a schedule without one. */
  dueDate: string;
  kind: GoalKind;
  description: string;
  sheet: ScheduleSheet | null;
  /** What it covers, course by course. */
  courses: ScheduleCourse[];
  /** How many skills are ticked in all its courses. */
  skillCount: number;
  /** What reading the description said; null when nothing was read. */
  read: CoversRead | null;
  /** While it waits for a course's plan: those courses. */
  waitingCourses: { code: string; name: string }[];
  /** Why the skills cannot be planned yet, in plain words; null when they can. */
  planBlocked: string | null;
  color: ScheduleColor;
  state: ScheduleState;
  /** While the ladders are planned first: the titles of the sections still being planned. */
  waitingSections: string[];
  /** Why the last step failed, in plain words; null otherwise. */
  failure: string | null;
  /** True while a new plan is being made for a schedule that already has one (Plan again): the old one is still shown. */
  replanning: boolean;
  /** How well prepared the user wants to be: the goal's own level. */
  level: GoalLevel;
  /** The fewest minutes a day, in steps of 5, for the work available before the date. Null until the plan exists. */
  recommended: Record<GoalLevel, number> | null;
  /** Levels where more minutes alone cannot fit the whole plan before the goal. */
  unreachable: GoalLevel[];
  waitingForClass: ScheduleWait[];
  /** The minutes a day the days are fitted to: the recommendation for the level, or the user's own number. */
  minutesPerDay: number | null;
  /** True when the user set the minutes themself. */
  minutesChanged: boolean;
  /** The scheduler's few plain sentences on the plan. */
  summary: string;
  /** Today and every study day up to the day before the goal, in order. Empty without a day to be ready by. */
  days: ScheduleDay[];
  /** For a schedule without a day: everything still to do, in order. */
  order: ScheduleTopic[];
  /** True when today's list is done (what comes next is from the next day's). */
  todayDone: boolean;
  /**
   * How far today's list has come, for the Practice page's daily bar: about how many of today's minutes are done (a topic done counts
   * whole, a skill partway through today's rungs counts its share of them) out of today's minutes. Null when today has no list.
   */
  todayProgress: { minutesDone: number; minutes: number } | null;
  next: ScheduleNext | null;
  /** What does not fit before the date at these minutes, one line each ("Terminal value: rungs 3 to 4, about 30 minutes"). */
  wontFit: string[];
  /** What the schedule could not plan, one plain line each (a section whose ladders could not be planned). */
  leftOut: string[];
  /** True when the goal's skills changed since the plan was made (a section ticked or unticked, a ladder planned again): Plan again. */
  stale: boolean;
  shown: boolean;
  /**
   * The entries the schedule's plan covers, done ones included: while the schedule is shown, their rows on Practice carry a bar, so the
   * goal's skills stand apart from the rest (the user, 2026-12-07). Empty before a plan exists.
   */
  entryIds: number[];
}

/** A course a schedule can be made for, and why not when it cannot. */
export interface ScheduleCourseChoice {
  code: string;
  name: string;
  /** Its files, for the one that says what an exam covers. */
  files: { id: string; name: string }[];
  /** Why no schedule can be made for it: it has a confirmed plan and no skill in it. Null when one can. */
  blocked: string | null;
}

/**
 * A schedule whose day has come, or that the user ended: it leaves the Practice page by itself and is kept in the archive, with how
 * far it got.
 */
export interface ArchivedSchedule {
  goalId: number;
  goalName: string;
  /** The goal's day, "YYYY-MM-DD"; "" when the goal no longer has one. */
  dueDate: string;
  color: ScheduleColor;
  level: GoalLevel;
  /** True when the user ended it and its day has not come, so it can be brought back. */
  canBringBack: boolean;
  /** How many of the plan's skills and capstones reached the rung the level asked for, out of how many it asked for. */
  reached: number;
  total: number;
}

export interface PracticeSchedulesView {
  today: string;
  /** The schedules with study days left, in the order they were made. */
  schedules: PracticeScheduleView[];
  /** The schedules whose day has come, the latest day first. */
  archived: ArchivedSchedule[];
  /** The courses a new schedule can be for. */
  courses: ScheduleCourseChoice[];
  /** The goal whose schedule the Practice page shows; null when none is shown (an archived schedule is never shown). */
  shownGoalId: number | null;
}

/** A schedule whose day has passed and that the user has not answered yet: Home's banner asks what now (RD-55). */
export interface PassedSchedule {
  goalId: number;
  name: string;
  /** Its day, "YYYY-MM-DD". */
  dueDate: string;
}

export type ScheduleResult = { ok: true } | { ok: false; reason: string };
export type ScheduleMade = { ok: true; goalId: number } | { ok: false; reason: string };

/** The fewest and most minutes a day the user can set: a whole number of minutes in one day. */
export const SCHEDULE_MINUTES_MIN = 1;
export const SCHEDULE_MINUTES_MAX = 1440;

export interface PracticeScheduleApi {
  getPracticeSchedules(): Promise<PracticeSchedulesView>;
  /** Makes a schedule: its description is read into skills for the user to look at. Nothing is planned yet. */
  makePracticeSchedule(fields: ScheduleFields): Promise<ScheduleMade>;
  /** Changes what the user said of a schedule. New words, courses or sheet are read into skills again. */
  changePracticeSchedule(goalId: number, fields: ScheduleFields): Promise<ScheduleResult>;
  /** What the schedule covers in one of its courses, as the user ticked it. */
  setScheduleCovers(goalId: number, subject: string, scope: SubjectScope): Promise<ScheduleResult>;
  /** Reads the description into skills again, after a read that failed. */
  readScheduleAgain(goalId: number): Promise<ScheduleResult>;
  /** Plans the skills as they are ticked now: the first time, and again after a change or a failure. The level and the minutes stay. */
  planPracticeSchedule(goalId: number): Promise<ScheduleResult>;
  /** Ends a schedule before its day, or one that has no day: it goes to the archive. False brings it back. */
  endPracticeSchedule(goalId: number, on: boolean): Promise<ScheduleResult>;
  /** The schedules whose day has passed. Giving one a new day or ending it takes it out of this list. */
  getPassedSchedules(): Promise<PassedSchedule[]>;
  /** A new day for a schedule: its plan runs again, fitted to the days before it. */
  setScheduleDay(goalId: number, day: string): Promise<ScheduleResult>;
  /** Changes how well prepared the user wants to be: the goal's level too. The minutes go back to the level's recommendation. */
  setScheduleLevel(goalId: number, level: GoalLevel): Promise<ScheduleResult>;
  /** The user's own minutes a day; null goes back to the recommendation. */
  setScheduleMinutes(goalId: number, minutes: number | null): Promise<ScheduleResult>;
  /** Shows a schedule on the Practice page (only one is shown at a time); null shows none. */
  showPracticeSchedule(goalId: number | null): Promise<ScheduleResult>;
  setScheduleColor(goalId: number, color: ScheduleColor): Promise<ScheduleResult>;
  removePracticeSchedule(goalId: number): Promise<ScheduleResult>;
  onPracticeSchedulesChanged(callback: () => void): () => void;
}

export const PRACTICE_SCHEDULE_CHANNELS = {
  getPracticeSchedules: "otto:get-practice-schedules",
  makePracticeSchedule: "otto:make-practice-schedule",
  setScheduleLevel: "otto:set-schedule-level",
  setScheduleMinutes: "otto:set-schedule-minutes",
  showPracticeSchedule: "otto:show-practice-schedule",
  changePracticeSchedule: "otto:change-practice-schedule",
  setScheduleCovers: "otto:set-schedule-covers",
  readScheduleAgain: "otto:read-schedule-again",
  planPracticeSchedule: "otto:plan-practice-schedule",
  endPracticeSchedule: "otto:end-practice-schedule",
  getPassedSchedules: "otto:get-passed-schedules",
  setScheduleDay: "otto:set-schedule-day",
  setScheduleColor: "otto:set-schedule-color",
  removePracticeSchedule: "otto:remove-practice-schedule",
  practiceSchedulesChanged: "otto:practice-schedules-changed",
} as const;

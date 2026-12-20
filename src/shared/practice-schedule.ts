// Practice schedules (M29.7), as the window sees them. A schedule belongs to one goal with a date, and a goal has at most one. The
// practice scheduler (a model call) decides the order of the goal's skills and capstones and the rung each should reach at each of the
// goal's three levels; the app's own code fits that into the days left at the user's minutes a day, and fits it again each study day
// from what the user did. Nothing here touches the disk or a model.
import type { Depth } from "./courses.ts";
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
 * Where a schedule stands. "ladders": some sections of the goal have no Practice ladders yet, and the Practice planner is planning them
 * first, because the scheduler needs each ladder's rungs. "planning": the scheduler's call is running. "failed": a step failed, with why.
 */
export type ScheduleState = "ladders" | "planning" | "failed" | "ready";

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
  /** The goal's day, "YYYY-MM-DD". */
  dueDate: string;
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
  /** Today and every study day up to the day before the goal, in order. */
  days: ScheduleDay[];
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

export interface ScheduleGoalChoice {
  id: number;
  name: string;
  dueDate: string;
  level: GoalLevel;
  /** How many study days are left before the goal's day (today counted). */
  daysLeft: number;
  /** How many of the goal's sections have skills with no Practice ladder: a schedule plans them first, one call each. */
  sectionsToPlan: number;
}

/**
 * A schedule whose goal's day has come: no study days are left, so it leaves the Practice page by itself and is kept in the archive,
 * with how far it got.
 */
export interface ArchivedSchedule {
  goalId: number;
  goalName: string;
  /** The goal's day, "YYYY-MM-DD"; "" when the goal no longer has one. */
  dueDate: string;
  color: ScheduleColor;
  level: GoalLevel;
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
  /** The goals a schedule can be made for: dated, not Done, with days left, serving a subject that has Practice, and with no schedule yet. */
  goalsWithout: ScheduleGoalChoice[];
  /** The goal whose schedule the Practice page shows; null when none is shown (an archived schedule is never shown). */
  shownGoalId: number | null;
}

export type ScheduleResult = { ok: true } | { ok: false; reason: string };

/** The fewest and most minutes a day the user can set: a whole number of minutes in one day. */
export const SCHEDULE_MINUTES_MIN = 1;
export const SCHEDULE_MINUTES_MAX = 1440;

export interface PracticeScheduleApi {
  getPracticeSchedules(): Promise<PracticeSchedulesView>;
  /** Makes a goal's schedule at a level (which becomes the goal's level), and shows it. */
  makePracticeSchedule(goalId: number, level: GoalLevel): Promise<ScheduleResult>;
  /** Changes how well prepared the user wants to be: the goal's level too. The minutes go back to the level's recommendation. */
  setScheduleLevel(goalId: number, level: GoalLevel): Promise<ScheduleResult>;
  /** The user's own minutes a day; null goes back to the recommendation. */
  setScheduleMinutes(goalId: number, minutes: number | null): Promise<ScheduleResult>;
  /** Shows a schedule on the Practice page (only one is shown at a time); null shows none. */
  showPracticeSchedule(goalId: number | null): Promise<ScheduleResult>;
  /** Makes the plan again from the goal as it is now, keeping the level and the minutes. */
  planScheduleAgain(goalId: number): Promise<ScheduleResult>;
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
  planScheduleAgain: "otto:plan-schedule-again",
  setScheduleColor: "otto:set-schedule-color",
  removePracticeSchedule: "otto:remove-practice-schedule",
  practiceSchedulesChanged: "otto:practice-schedules-changed",
} as const;

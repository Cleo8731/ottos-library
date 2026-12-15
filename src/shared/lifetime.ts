// Stats (the user, 2026-12-14, as "Lifetime stats"; renamed 2026-12-15): numbers about the whole life of the study record, for
// fun. Every number is worked out when the page opens, from what the record keeps already (its log of events, its model calls,
// its answers and its notes), so it counts from the record's first day and moves with the record when it is saved and opened
// elsewhere. The one thing the record did not keep before is the time spent doing something (a lesson, a Review quiz, a Practice
// problem); that is counted from version 0.26.0 on (core/lifetime.ts).
import type { Depth } from "./courses.ts";

export interface DayCount {
  /** A study day, "YYYY-MM-DD". */
  day: string;
  count: number;
}

export interface ModelTally {
  /** The model's id, as the calls recorded it. */
  model: string;
  /** Its name, as Settings shows it. */
  name: string;
  provider: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Tokens read from and written to the provider's cache. */
  cacheTokens: number;
  /** How long its calls ran, added up. */
  seconds: number;
}

export interface JobTally {
  job: string;
  /** The job's name, as Settings > LLM shows it. */
  label: string;
  calls: number;
  tokens: number;
}

/** What the window counts time for: a lesson open, a Review quiz under way, a Practice problem open. */
export const ACTIVITIES = ["lesson", "review", "practice"] as const;
export type Activity = (typeof ACTIVITIES)[number];

/** One study day of the calendars: the seconds spent on each activity and the things finished. Only days with something in them are listed. */
export interface CalendarDay {
  /** "YYYY-MM-DD". */
  day: string;
  seconds: Record<Activity, number>;
  lessonsFinished: number;
  answers: number;
  problemsFinished: number;
}

/**
 * The notes of the Library by where their memory stands today. Reference: at the Reference depth in every course that holds it, so
 * never asked in Review. Not started: no lesson or tick has started it. Learning: started, with no review yet. Relearning: its last
 * answer was a miss. Young and Mature: the days until the chance of recalling it falls to 90% are under MATURE_DAYS, or that many
 * and more (Anki's line between young and mature cards).
 */
export interface MemoryCounts {
  notStarted: number;
  learning: number;
  relearning: number;
  young: number;
  mature: number;
  reference: number;
}

/** The days a note's memory must hold, to 90% recall, to count as mature: Anki's 21. */
export const MATURE_DAYS = 21;

/** The notes of the Library by the highest depth any course gives them; none for a note no course holds. */
export type DepthCounts = Record<Depth, number> & { none: number };

/** Recall on later days in one period: each note's first answer of a study day after the day it started. */
export interface RetentionRow {
  /** Today, the last 7 days, the last 30 days, or every day of the record. */
  period: "today" | "week" | "month" | "all";
  right: number;
  total: number;
  /** The average chance of a right answer the model gave just before these answers; null when any of them has none. */
  expected: number | null;
}

export interface LifetimeView {
  /** The study day the record began on, "YYYY-MM-DD": the day of its first event; null for a record with nothing in it yet. */
  since: string | null;
  /** Today's study day, from which the days are counted. */
  today: string;
  days: {
    /** Study days from the record's first to today: 0 on its first day. */
    sinceStart: number;
    /** Days on which the app was open. */
    opened: number;
    /** Days on which something was studied: time spent on a lesson, Review or Practice, or a lesson, an answer or a problem finished. */
    studied: number;
    longestStreak: number;
    /** The run of study days that ends today, or yesterday when nothing is studied yet today. */
    currentStreak: number;
    /** The weekday with the most days studied (0 = Sunday); null before anything is studied, or when two weekdays tie. */
    weekday: number | null;
  };
  app: {
    opens: number;
    /** How many versions of the app the record has been opened in. */
    versions: number;
    pagesOpened: number;
    /** The side bar's page opened most often. */
    favouritePage: { view: string; count: number } | null;
  };
  time: {
    /** The first study day the app could count time spent doing something (opened in version 0.26.0 or later, or with time counted); null before it could. */
    countedSince: string | null;
    /** Seconds spent on each activity, and the three added up. */
    seconds: Record<Activity, number>;
    studying: number;
    /** The day with the most time spent on the three activities together. */
    bestDay: { day: string; seconds: number } | null;
  };
  /** Every study day with time counted or something finished, oldest first. */
  calendar: CalendarDay[];
  learn: { lessonsWritten: number; lessonsOpened: number; lessonsFinished: number };
  review: {
    questionsWritten: number;
    answers: number;
    right: number;
    wrong: number;
    dontKnow: number;
    /** The longest run of right answers in a row. */
    longestRun: number;
    quizzes: number;
    replies: number;
    reteaches: number;
    /** Recall on later days, by period (like Anki's "true retention"). */
    retention: RetentionRow[];
  };
  practice: {
    problemsWritten: number;
    finished: number;
    solved: number;
    withHelp: number;
    missed: number;
    hints: number;
    conversations: number;
  };
  library: {
    courses: number;
    goals: number;
    notes: number;
    /** Words in all the notes. */
    words: number;
    notesWritten: number;
    notesOpened: number;
    figures: number;
    files: number;
    containers: number;
    memory: MemoryCounts;
    depths: DepthCounts;
  };
  models: {
    calls: number;
    failed: number;
    inputTokens: number;
    outputTokens: number;
    cacheTokens: number;
    seconds: number;
    longestSeconds: number;
    busiest: DayCount | null;
    byModel: ModelTally[];
    byJob: JobTally[];
  };
}

export interface LifetimeApi {
  getLifetime(): Promise<LifetimeView>;
  /** The window counted `seconds` of time on `activity` (core/lifetime.ts says how). */
  countActivity(activity: Activity, seconds: number): Promise<void>;
}

export const LIFETIME_CHANNELS = {
  getLifetime: "otto:get-lifetime",
  countActivity: "otto:count-activity",
} as const;

/** How often the window adds the time counted, and the most one report may add (core/lifetime.ts). */
export const TIME_TICK_SECONDS = 15;
/** The window stops counting this long after the last key, press, scroll or move of the pointer: the user has walked away. */
export const IDLE_AFTER_SECONDS = 300;

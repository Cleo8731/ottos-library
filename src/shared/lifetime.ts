// Lifetime stats (the user, 2026-12-14): numbers about the whole life of the study record, for fun. Every number is worked out
// when the page opens, from what the record keeps already (its log of events, its model calls, its answers and its notes), so
// it counts from the record's first day and moves with the record when it is saved and opened elsewhere. The one thing the
// record did not keep before is the time spent in the app; that is counted from version 0.21.0 on (core/lifetime.ts).
import type { View } from "./api.ts";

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

export interface LifetimeView {
  /** The study day the record began on, "YYYY-MM-DD": the day of its first event; null for a record with nothing in it yet. */
  since: string | null;
  /** Today's study day, from which the days are counted. */
  today: string;
  days: {
    /** Study days from the record's first to today, both counted. */
    sinceStart: number;
    /** Days on which the app was open. */
    opened: number;
    /** Days on which something was studied: a lesson finished, a question answered, a problem finished, or a minute of study. */
    studied: number;
    longestStreak: number;
    /** The run of study days that ends today, or yesterday when nothing is studied yet today. */
    currentStreak: number;
    /** The day with the most lessons, answers and problems finished. */
    busiest: DayCount | null;
    /** The weekday most studied on (0 = Sunday), by the same count; null before anything is studied. */
    weekday: number | null;
    /** The hour of the clock most studied in (0 to 23), by the same count. */
    hour: number | null;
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
    /** When the app began to count time (the first minute it counted); null before any. */
    countedSince: string | null;
    /** Seconds with a page of study in front: Learn, Review, Practice, Explore and the Library. */
    studying: number;
    /** Seconds with any page in front. */
    inApp: number;
    byPlace: { place: View; seconds: number }[];
    bestDay: { day: string; seconds: number } | null;
  };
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
    /** Seconds from a question shown to its answer sent, added up. */
    secondsAnswering: number;
    replies: number;
    reteaches: number;
  };
  practice: {
    problemsWritten: number;
    finished: number;
    solved: number;
    withHelp: number;
    missed: number;
    hints: number;
    /** Minutes spent on problems, as each attempt recorded them. */
    minutes: number;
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
  /** The window counted `seconds` of time on `place` (core/lifetime.ts says how). */
  countTime(place: View, seconds: number): Promise<void>;
}

export const LIFETIME_CHANNELS = {
  getLifetime: "otto:get-lifetime",
  countTime: "otto:count-time",
} as const;

/** How often the window adds the time counted, and the most one report may add (core/lifetime.ts). */
export const TIME_TICK_SECONDS = 15;
/** The window stops counting this long after the last key, press, scroll or move of the pointer: the user has walked away. */
export const IDLE_AFTER_SECONDS = 300;

/** The pages whose time is time studying. */
export const STUDY_PLACES: readonly View[] = ["learn", "review", "practice", "explore", "library"];

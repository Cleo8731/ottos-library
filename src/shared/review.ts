// The types of Review's question writer (RD-24, RD-25): what the writer is given, what it
// hands back as a question ready to store, and the file a test run reads. The main process
// and the test-run script both use them. Nothing here touches the disk or a model.
//
// The writer's input is plain data (JSON-friendly), so a script can hand the writer made-up
// histories and assessments, and a stored question keeps exactly what it was written from.
import type { ClaimsFile } from "./claims.ts";
import type { Depth } from "./courses.ts";
import type { NoteSource } from "./notes.ts";
import type { Citation, LureKind, Question } from "./lesson.ts";

/** A note as the writer gets it: in full, with its claims. */
export interface WriterNote {
  id: string;
  title: string;
  subject: string;
  /** Key terms; the first is the canonical one. */
  terms: string[];
  /** The ids of the notes to study before this one. */
  prerequisites: string[];
  body: string;
  sources: NoteSource[];
  claims: ClaimsFile;
}

/** Another linked note as a short summary (Settings > Advanced > Saving usage > "Summaries of linked notes"). */
export interface LinkedSummary {
  id: string;
  title: string;
  /** The note's first paragraph. */
  mainStatement: string;
  /** The note's traps line (common mistakes with their corrections); null when it has none. */
  traps: string | null;
}

/** A linked concept whose note is not written yet, as its plan entry gives it. It is never read as a file and never cited. */
export interface LinkedShell {
  id: string;
  title: string;
  idea: string;
}

/** How a past question was answered. "I don't know" is kept apart from a wrong pick. */
export type PastGrade = "right" | "wrong" | "idk";

/** One question the user met before (a Review question, or a practice question of the lesson), as the writer reads it. */
export interface PastQuestion {
  /** The study day it was answered on, "YYYY-MM-DD". */
  day: string;
  format: Question["body"]["format"];
  /** The question's kind label, when it had one. */
  kind: string | null;
  grade: PastGrade;
  stem: string;
  /** The key, in words. */
  key: string;
  /** For a pick: its options with their lure kinds; empty for the other formats. */
  options: { text: string; right: boolean; lure?: LureKind; error?: string }[];
  /** What the user gave on a miss, in words; null for a pass, for "I don't know" and when there is no record. */
  given: string | null;
}

/** A course's idea as a writer's request lists it: its note's id, the one name it has in every course, and its title. */
export interface CourseIdea {
  id: string;
  title: string;
}

/** The other ideas of some notes' courses, by whether the user has them (core/teach/course-ideas.ts). */
export interface KnownIdeas {
  /** The notes the text is about; they are in neither list. */
  about: string[];
  /** Learned, by a lesson or before the course, or built on by the notes the text is about. */
  learned: CourseIdea[];
  unlearned: CourseIdea[];
}

/** The concept's latest finished lesson: its win, how it was taught and its text, and (before the first Review question only) its practice questions with the user's answers. */
export interface JustTaught {
  /** What the lesson said the user would be able to do. Absent in a made-up record of a test run. */
  win?: string;
  taught: string;
  /** The lesson as the user read it, without its figures and answers. Absent in a made-up record of a test run. */
  text?: string;
  practice: PastQuestion[];
}

/** The latest probing conversation's finding on the concept, as plain background. */
export interface PastAssessment {
  /** The day of the conversation, "YYYY-MM-DD". */
  date: string;
  text: string;
}

/** A question whose answer key the user reported as wrong ("The key is wrong", RD-36): the question that replaces it is told. */
export interface KeyMistake {
  /** The stem of the question that was dropped. */
  stem: string;
  /** Its key, in words. */
  key: string;
  /** What the user wrote about what was wrong; empty when they wrote nothing. */
  userLine: string;
}

/** Everything the question writer is given for one concept (RD-24). */
/** One course's lens on the concept, as the question writer reads it (SN-3): the course's own reason for the idea. */
export interface WriterLens {
  /** The course's code, which the code-checking tool is offered by. */
  subject: string;
  course: string;
  depth: Depth;
  depthReason: string;
  /** Why the idea matters in this course; null for a course planned before that line existed. */
  whyHere: string | null;
}

export interface ReviewWriterInput {
  concept: WriterNote;
  /** The highest depth any course that holds the concept gives it (SN-9). */
  depth: Depth;
  /** Every course's lens on the concept, so a question may take any of the courses' angles; absent in a question written before lenses existed, or for a concept no plan holds. */
  lenses?: WriterLens[];
  /** The concept's prerequisites, in full. */
  prerequisites: WriterNote[];
  /** Its other linked notes, in full (the default). */
  linkedFull: WriterNote[];
  /** Its other linked notes as short summaries, when the "Summaries of linked notes" option is on. */
  linkedSummaries: LinkedSummary[];
  /** Linked concepts whose notes are not written yet. */
  linkedShells: LinkedShell[];
  /** The user's last answered Review questions on the concept, latest first. */
  history: PastQuestion[];
  /** The concept's latest finished lesson: its win, "taught" line and text always, its practice only while there is no Review history. */
  justTaught?: JustTaught;
  /** How the user came to know a concept they finished no lesson on; absent with a finished lesson, and when the app has no record of it. */
  knownFrom?: "studied" | "class" | "split" | "work";
  /** The other ideas of the concept's courses, learned and not learned yet; absent when no course holds it. */
  ideas?: KnownIdeas;
  /** The concept's latest probing assessment, when one exists. */
  assessment?: PastAssessment;
  /** Set when the user reported the key of the concept's last question as wrong and this question replaces it. */
  keyMistake?: KeyMistake;
  /** What the user knows already and how they like things explained, in their words; empty when not written. */
  aboutMe: string;
  /** What the user wants from the question's courses, one line for each; empty when they wrote nothing. */
  goal: string;
  /** What the user is working toward beyond the courses. */
  toward?: string | undefined;
}

/** A question as the writer made it and code built it: stored and shown as it is. */
export interface WrittenReviewQuestion {
  question: Question;
  /** Every claim the question's key cites, by `citationKey`, as the lesson keeps them. */
  citations: Record<string, Citation>;
  /** The titles of the notes the key cites as "note-text", by note id. */
  noteTitles?: Record<string, string>;
}

/** The states of a stored question (RD-49). */
export const REVIEW_QUESTION_STATES = ["ready", "served", "answered", "replaced", "dropped"] as const;
export type ReviewQuestionState = (typeof REVIEW_QUESTION_STATES)[number];

// ---- The test-run script's input file ----------------------------------------------

/** One model of a test run: its id as in `src/core/calls/models.ts`, and the effort. */
export interface ReviewRunModel {
  id: string;
  effort: string;
}

/** One concept of a test run, with the made-up parts of its input. */
export interface ReviewRunConcept {
  /** The note's id, such as "ab-05". */
  note: string;
  /**
   * Made-up Review history, latest first. Review answers are not recorded yet, so without it the concept has
   * none. With none, the finished lesson in the study folder's copy (if there is one) gives its practice
   * questions and "taught" line instead.
   */
  history?: PastQuestion[];
  /** A made-up finished lesson. It replaces the copy's own lesson; its practice is given only when there is no history. */
  justTaught?: JustTaught;
  /** A made-up probing assessment. */
  assessment?: PastAssessment;
}

/** The whole input file of `scripts/review-writer-run.ts`. */
export interface ReviewRunFile {
  models: ReviewRunModel[];
  concepts: ReviewRunConcept[];
}

// ---- Priorities, goal levels and the day's plan (RD-8, RD-11, RD-16, RD-17) -------------

/** A subject's priority (RD-8). */
export const PRIORITIES = ["max", "high", "medium", "low", "very_low", "off"] as const;
export type Priority = (typeof PRIORITIES)[number];

/**
 * What each priority stands for (the user's figures, RD-8): the retention target a concept of the subject
 * may fall to before it is reviewed, and the subject's weight on a full day. Very Low's weight is 0: it is
 * asked only when everything else fits. Off has neither: nothing is scheduled.
 */
export const PRIORITY_INFO: Record<Priority, { label: string; target: number | null; weight: number | null }> = {
  max: { label: "Max", target: 0.95, weight: 5 },
  high: { label: "High", target: 0.9, weight: 3 },
  medium: { label: "Medium", target: 0.85, weight: 2 },
  low: { label: "Low", target: 0.8, weight: 1 },
  very_low: { label: "Very Low", target: 0.75, weight: 0 },
  off: { label: "Off", target: null, weight: null },
};

/** How well the user wants to know a dated goal's subjects by its date (RD-11, RD-46). */
export const GOAL_LEVELS = ["good", "strong", "amazing"] as const;
export type GoalLevel = (typeof GOAL_LEVELS)[number];

/**
 * The recall each goal level asks of its subjects' concepts until the goal's day, and what the level means in
 * plain words (RD-46: the screen shows the words and never the number, unless "Show retention targets" is on).
 */
export const GOAL_LEVEL_INFO: Record<GoalLevel, { label: string; target: number; meaning: string }> = {
  good: { label: "Good", target: 0.85, meaning: "You'll remember most of it on the day." },
  strong: { label: "Strong", target: 0.9, meaning: "You'll remember nearly all of it." },
  amazing: { label: "Amazing", target: 0.95, meaning: "You'll remember almost everything. This takes a lot more reviews." },
};

/** A target as a whole percent: 0.9 reads "90%". */
export const percentOf = (target: number): string => `${Math.round(target * 100)}%`;

/**
 * A word that stands for a target, with its number beside it when "Show retention targets" is on (RD-56):
 * "Strong" or "Strong (90%)". A word with no target (Off) is left as it is.
 */
export function withTarget(word: string, target: number | null, show: boolean): string {
  return show && target !== null ? `${word} (${percentOf(target)})` : word;
}

export const goalLevelLabel = (level: GoalLevel, show: boolean): string => withTarget(GOAL_LEVEL_INFO[level].label, GOAL_LEVEL_INFO[level].target, show);
export const priorityLabel = (priority: Priority, show: boolean): string => withTarget(PRIORITY_INFO[priority].label, PRIORITY_INFO[priority].target, show);

/** A skip lowers a concept's target by this much (RD-9), never below `TARGET_FLOOR`. */
export const SKIP_STEP = 0.03;
export const TARGET_FLOOR = 0.7;

/** The two parts of a day's quiz, in the order they are served (RD-16, RD-22). */
export type PlanPart = "rest" | "very_low";

/**
 * Why a due concept was cut from the day's quiz before packing, counted with its reason: it was answered or
 * skipped today, taught or shown today (RD-20), or its question could not be written (RD-28).
 */
export type CutReason = "answered_today" | "skipped_today" | "taught_today" | "no_question";

/** One due concept in a plan's trace (RD-17): what the plan knew of it and what it did. */
export interface PlanCandidate {
  noteId: string;
  title: string;
  /** The subject's code. */
  subject: string;
  /** The due day the schedule holds for it, "YYYY-MM-DD". */
  dueDay: string;
  /** The recall the day's plan used (RD-6). */
  recall: number;
  /** The effective target: the subject's, lifted by a dated goal, less the skip offset (RD-11). */
  target: number;
  /** The minutes it holds against the limit (RD-15). */
  minutes: number;
  /** True when the minutes come from the question itself; false when the subject's fitted average stood in (K-3). */
  minutesFromQuestion: boolean;
  /** The last answer was a miss: a relearning review (RD-10). */
  relearn: boolean;
  part: PlanPart;
  /** The subject's share of its part's minutes; null on a day that holds everything. */
  share: number | null;
  /** Its place in the quiz order, from 1; null when it is not asked today. */
  place: number | null;
  fit: boolean;
  /** Set when it was taken out before packing. */
  cut?: CutReason;
}

/** A day's plan with its trace (RD-17). */
export interface DayPlan {
  studyDay: string;
  madeAt: string;
  /** The day's limit, the minutes already held by questions shown today, and the room the plan packed. */
  limitMinutes: number;
  heldMinutes: number;
  /** Minutes spent outside the plan, as of the Why read. */
  extraMinutes?: number;
  roomMinutes: number;
  /** The notes of questions shown and not answered, which come first at no extra charge (RD-14). */
  carried: string[];
  /** The notes to ask, in the order the quiz serves them (RD-22). */
  order: string[];
  /** The due concepts the limit left out, most urgent first: what "Keep going" offers (RD-21). */
  leftOut: string[];
  trace: PlanCandidate[];
  /** How many due concepts were cut before packing, by reason (RD-20). */
  cuts: Record<CutReason, number>;
  /** The fingerprint of each planned note when the plan was made, so a rewritten note makes a new plan (RD-17). */
  noteHashes: Record<string, string>;
}

/** Review has no plan until the user has set their minutes (RD-13). */
export type DayPlanResult = { ready: true; planId: number; plan: DayPlan } | { ready: false; reason: "minutes_not_set" };

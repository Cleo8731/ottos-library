// Review as the window shows it (RD-29 to RD-36, RD-43 to RD-45): what the quiz, the review screen and Home's
// Review card are given, and what the window may ask of the main process. The main process and the window both
// import these, so a change shows as a type error on both sides. Nothing here touches the disk or a model.
import type { ConceptSkip } from "./review-settings.ts";
import type { GoalLevel, Priority } from "./review.ts";
import type { DayPlan, WrittenReviewQuestion } from "./review.ts";
import type { Answers, Response } from "./lesson.ts";
import type { ConversationView, ProbeReply, ReteachView } from "./probe.ts";

// ---- The quiz (RD-30) ---------------------------------------------------------------

/** One choice, item or piece as the quiz shows it: its words only, with no key and no feedback. */
export interface QuizOption {
  id: string;
  text: string;
}

/** The part of a question the quiz needs. The key, the feedback and the source stay in the main process until the review screen. */
export type QuizBody =
  | { format: "pick"; options: QuizOption[] }
  | { format: "select_all"; items: QuizOption[] }
  /** The pieces in the order shown; the user puts them in order. */
  | { format: "order"; pieces: QuizOption[] }
  /** Two columns, each in the order shown; the user joins every left item to one right item. */
  | { format: "match"; left: QuizOption[]; right: QuizOption[] };

export interface QuizQuestion {
  /** The `review_answers` row the question holds; answers and skips name it. */
  answerId: number;
  /** The `review_questions` row; the question's figures are kept under it. */
  questionId: number;
  noteId: string;
  title: string;
  /** The subject's name. */
  subject: string;
  stem: string;
  body: QuizBody;
}

// ---- The review screen (RD-32 to RD-36) -----------------------------------------------

export type ReviewGrade = "pass" | "miss" | "idk";

/** One answered question, kept as it was shown, for the review screen. */
export interface ReviewedAnswer {
  answerId: number;
  /** The `review_questions` row; the question's figures are kept under it. */
  questionId: number;
  /** The study day it was answered on, "YYYY-MM-DD". */
  day: string;
  grade: ReviewGrade;
  written: WrittenReviewQuestion;
  /** What the user gave; "I don't know" is `{ kind: "idk" }`. */
  response: Response;
}

/** Why a row came ticked (RD-34): a miss after a miss, or a row ticked before and not finished. */
export type PreTick = "missed_twice" | "carried";

/** One concept on the review screen. */
export interface ReviewRow {
  noteId: string;
  title: string;
  /** The subject's name. */
  subject: string;
  /** This sitting's answer; null for a row carried from earlier. */
  current: ReviewedAnswer | null;
  /** Earlier answers on the concept that are still open or were never seen on a screen, newest first (RD-32). */
  earlier: ReviewedAnswer[];
  ticked: boolean;
  note: string;
  preTick: PreTick | null;
}

export interface ReviewScreen {
  sessionId: number;
  /** Rows from earlier sittings: answers not yet seen, and misses and ticked passes carried over (RD-42). Misses first. */
  carried: ReviewRow[];
  /** This sitting's rows, misses first. */
  rows: ReviewRow[];
}

// ---- What the window is shown -----------------------------------------------------------

/** What is left today, in questions and in the minutes the plan holds for them. */
export interface LeftToday {
  questions: number;
  minutes: number;
}

export type ReviewKind = "planned" | "extra" | "earlier";

export interface ReviewCourse {
  code: string;
  name: string;
  order: number;
  priority: Priority;
}

export interface ReviewFailure {
  ids: string[];
  reason: string | null;
  retrying: boolean;
}

export interface ReviewChoice {
  left: LeftToday;
  ready: number;
  writing: number;
  held: number;
  shown: number;
  answeredToday: number;
  skippedToday: number;
  hadPlan: boolean;
  earlier: number;
  extras: number;
  extrasHeld: number;
  canKeepGoing: boolean;
  failure: ReviewFailure | null;
}

export interface ActiveReview {
  sessionId: number;
  courseCode: string | null;
  kind: ReviewKind;
  studyDay: string;
  answered: number;
  skipped: number;
  step: "quiz" | "review" | "conversation" | "reteach";
  state: "writing" | "ready" | "reply" | "paused" | "stopped" | "write" | "reading";
  number: number;
  total: number;
  problem: string | null;
  concepts: number;
}

export interface HomeReview {
  studyDay: string;
  minutesSet: boolean;
  limitMinutes: number | null;
  planId: number | null;
  mixed: ReviewChoice;
  courses: (ReviewCourse & ReviewChoice)[];
  sharedQuestions: number;
  sharedExtras: number;
  active: ActiveReview | null;
  /** Home also reports a stop blocking writing for later days. */
  held: string | null;
}

export interface EndSummary {
  sessionId: number;
  courseCode: string | null;
  courseName: string | null;
  studyDay: string;
  kind: ReviewKind;
  how: "finished" | "nothing_asked" | "conversation_skipped";
  answered: number;
  right: number;
  skipped: number;
  earlierReviewed: number;
  reteach: { units: number } | null;
  /** The choices below the result follow the current day, including the outcome of a retry. */
  today: string;
  left: LeftToday;
  other: LeftToday;
  keepGoing: { available: number } | null;
  failure: ReviewFailure | null;
  held: string | null;
  planDone: boolean;
}

export type ReviewView =
  | { kind: "overview" }
  | { kind: "minutes_needed" }
  /** "Writing question 1 of 5": nothing is ready yet (RD-27). */
  | { kind: "writing"; sessionId: number; done: number; total: number }
  | { kind: "quiz"; sessionId: number; number: number; total: number; question: QuizQuestion; corner: ConceptSkip | null }
  | { kind: "review"; sessionId: number; screen: ReviewScreen }
  /** The probing conversation (RD-37). */
  | { kind: "conversation"; sessionId: number; conversation: ConversationView }
  /** The conversation is finished: "Write my re-teach", "Writing your re-teach", or the re-teach to read (RD-39, RD-40). */
  | { kind: "reteach"; sessionId: number; reteach: ReteachView }
  | { kind: "end"; end: EndSummary };

export interface StartReview {
  studyDay: string;
  courseCode: string | null;
  kind: ReviewKind;
  keepGoing?: number | "all";
  /** Continue only the unfinished part of this extra sitting. */
  continueId?: number;
}

/** The notice after a Skip, with what Undo needs. */
export interface SkippedNotice {
  answerId: number;
  noteId: string;
  title: string;
  /** The concept's target after the skip, for the notice when "Show retention targets" is on; null when it has none. */
  target: number | null;
}

export interface SkipResult {
  view: ReviewView;
  skipped: SkippedNotice;
}

/** A goal's progress line (RD-45). */
export interface GoalProgress {
  goalId: number;
  name: string;
  /** The average of today's recall over the goal's concepts, 0 to 1 (a concept not started counts 0). */
  readyToday: number;
  /** Distinct notes still to learn at the depths this goal asks, including Deeper lessons. */
  lessonsToTake: number;
  /** Distinct skills still below this goal's Practice targets. */
  practiceToReach: number;
  /** Hover or click: the counts for a dated goal. */
  dated: { date: string; level: GoalLevel; target: number; ready: number; needReviews: number; notStarted: number } | null;
  /** Hover or click, for an undated goal. */
  undated: { started: number; notStarted: number } | null;
}

/** The next lesson of a course, for Home (RD-44). */
export interface HomeLesson {
  noteId: string;
  title: string;
  courseCode?: string;
  neededFor?: string;
  noteToWrite?: import("./learn.ts").PendingNote;
  /** The subject's name. */
  subject: string;
  status: "none" | "writing" | "written" | "in_progress";
}

// ---- The bridge --------------------------------------------------------------------------

export interface ReviewApi {
  getReviewOverview(): Promise<HomeReview>;
  startReview(choice: StartReview): Promise<number | null>;
  resumeReview(sessionId: number): Promise<ReviewView>;
  getReviewView(sessionId: number): Promise<ReviewView>;
  getReviewEnd(sessionId: number): Promise<EndSummary | null>;
  /** Submits the answer to the question shown; nothing about the grade is returned (RD-30). */
  submitReviewAnswer(answerId: number, response: Response): Promise<ReviewView>;
  skipReviewQuestion(answerId: number): Promise<SkipResult>;
  /** Undo after a Skip: the question comes back and the concept's target is as it was. */
  undoReviewSkip(answerId: number): Promise<ReviewView>;
  /** The corner notice's "Back to normal". */
  cornerBackToNormal(noteId: string): Promise<void>;
  /** The corner notice's "See it more often again". */
  cornerSeeMoreOften(noteId: string): Promise<void>;
  /** Finish for now. An untouched quiz goes straight back to the day's choices. */
  finishQuizForNow(sessionId: number): Promise<ReviewView>;
  /** The row's Unclear tick and note, saved at once. */
  setReviewTick(sessionId: number, noteId: string, ticked: boolean, note: string): Promise<void>;
  /** "The key is wrong", confirmed, with the user's optional line. */
  keyIsWrong(sessionId: number, answerId: number, line: string): Promise<ReviewView>;
  continueReview(sessionId: number): Promise<ReviewView>;
  /** The user's answer to the conversation's last turn, with their optional thinking; the Teacher's next turn starts at once (RD-37). */
  probeReply(sessionId: number, turnNumber: number, reply: ProbeReply, thinking: string): Promise<ReviewView>;
  /** A saved conversation, taken up again after a stop or a restart: the Teacher writes the next turn (RD-48). */
  probeContinue(sessionId: number): Promise<ReviewView>;
  /** "Teach me now": ends the conversation and writes the re-teach from what was found so far (M20.2). */
  teachMeNow(sessionId: number): Promise<ReviewView>;
  /** "Write my re-teach": a finished conversation, taken up again after a stop (RD-40). */
  writeReteach(sessionId: number): Promise<ReviewView>;
  /** Where the user is in the re-teach and what they answered in its practice questions, saved as they go (RD-40). */
  saveReteachProgress(reteachId: number, unitAt: number, answers: Record<number, Answers>): Promise<void>;
  /** "End conversation", or "Skip the re-teach", from a stopped step: the sitting ends; its ticked rows come back at the next review (RD-35, RD-48). */
  leaveConversation(sessionId: number): Promise<ReviewView>;
  /** Finish at the end of the re-teach: the rows it covers close, and the sitting ends (RD-40). */
  finishReteach(reteachId: number): Promise<ReviewView>;
  /** The review screen was left (the window shows something else): its reading time is recorded. */
  reviewScreenLeft(sessionId: number): Promise<void>;
  /** Home was opened: finds what is due and writes ahead what has no question yet (RD-23). */
  homeOpened(): Promise<void>;
  getHomeReview(): Promise<HomeReview>;
  /** "Try again" for questions that could not be written. Runs past the usage stop. */
  tryWritingAgain(courseCode: string | null): Promise<void>;
  getGoalProgress(): Promise<GoalProgress[]>;
  /** "Why": today's plan with its trace; null when there is no plan. */
  getReviewWhy(): Promise<DayPlan | null>;
  getHomeLessons(): Promise<HomeLesson[]>;
  /** Something Review or Home shows changed (a question was written, a sitting moved on). */
  onReviewChanged(callback: () => void): () => void;
}

export const REVIEW_CHANNELS = {
  getReviewOverview: "otto:get-review-overview",
  startReview: "otto:start-review",
  resumeReview: "otto:resume-review",
  getReviewEnd: "otto:get-review-end",
  getReviewView: "otto:get-review-view",
  submitReviewAnswer: "otto:submit-review-answer",
  skipReviewQuestion: "otto:skip-review-question",
  undoReviewSkip: "otto:undo-review-skip",
  cornerBackToNormal: "otto:corner-back-to-normal",
  cornerSeeMoreOften: "otto:corner-see-more-often",
  finishQuizForNow: "otto:finish-quiz-for-now",
  setReviewTick: "otto:set-review-tick",
  keyIsWrong: "otto:key-is-wrong",
  continueReview: "otto:continue-review",
  probeReply: "otto:probe-reply",
  probeContinue: "otto:probe-continue",
  teachMeNow: "otto:teach-me-now",
  writeReteach: "otto:write-reteach",
  saveReteachProgress: "otto:save-reteach-progress",
  finishReteach: "otto:finish-reteach",
  leaveConversation: "otto:leave-conversation",
  reviewScreenLeft: "otto:review-screen-left",
  homeOpened: "otto:home-opened",
  getHomeReview: "otto:get-home-review",
  tryWritingAgain: "otto:try-writing-again",
  getGoalProgress: "otto:get-goal-progress",
  getReviewWhy: "otto:get-review-why",
  getHomeLessons: "otto:get-home-lessons",
  reviewChanged: "otto:review-changed",
} as const;

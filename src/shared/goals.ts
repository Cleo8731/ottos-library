// The Goals page and what goes with it (RD-46, RD-53 to RD-55, RD-57): the goals, the subjects'
// priorities, the minutes for each weekday, the card the day after a goal's date, and the skip line on a note.
// The window and the main process both import these, so a change shows as a type error on both sides.
import type { ScopeCourse, SubjectScope } from "./goal-scope.ts";
import type { GoalLevel, Priority } from "./review.ts";

/** A goal's kind (PD-40). "Goal" stays the word: "target" already means a retention target. */
export const GOAL_KINDS = ["exam", "interview", "other"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/**
 * What picking a kind fills in (PD-40's table). Each setting is shown and each can be changed afterwards. Rehearsals (mock exams and
 * mock interviews, PD-42) are a later design and are not here.
 */
export interface KindPreset {
  label: string;
  /** One line under the kind's name in the picker. */
  blurb: string;
  /** Date: an Exam asks for one, the other kinds leave it optional. */
  dateAsked: boolean;
  /** How well: the level the kind fills in (all three start at Strong). */
  level: GoalLevel;
  /** What it covers: an Exam asks "All of it, or only part?" up front; the others cover all of the ticked subjects until the user says otherwise. */
  asksScope: boolean;
}

export const KIND_PRESETS: Readonly<Record<GoalKind, KindPreset>> = {
  exam: {
    label: "Exam",
    blurb: "A test, a certification or a competition on one day.",
    dateAsked: true,
    level: "strong",
    asksScope: true,
  },
  interview: {
    label: "Interview",
    blurb: "Interviews, which may come through a season with no single date.",
    dateAsked: false,
    level: "strong",
    asksScope: false,
  },
  other: {
    label: "Other",
    blurb: "A talk, a project, or anything else.",
    dateAsked: false,
    level: "strong",
    asksScope: false,
  },
};

export const isGoalKind = (v: unknown): v is GoalKind => (GOAL_KINDS as readonly unknown[]).includes(v);

/**
 * The words that tell a writer what a goal is beyond its name and date: its kind (an Other goal says nothing) and, for a goal that
 * covers only part of a subject, what part. The writers read goals as words; every one of them builds its line with this.
 */
export function goalDetailParts(goal: { kind?: GoalKind | undefined; covers?: string | null | undefined }): string[] {
  return [...(goal.kind === undefined || goal.kind === "other" ? [] : [`kind: ${goal.kind}`]), ...(goal.covers == null ? [] : [goal.covers])];
}

/** A goal as a model is told it: its name, and after a colon its description when there is one. */
export function goalWords(goal: { name: string; description?: string | undefined }): string {
  const description = (goal.description ?? "").trim();
  return description === "" ? goal.name : `${goal.name}: ${description}`;
}

/** A goal's own fields, as the Goals page and "New goal" at "Add a subject" take them. */
export interface GoalFields {
  /** A short title, shown wherever the goal is named; required. */
  name: string;
  /** Longer words about what the goal is for or what it covers; may be empty. */
  description: string;
  /** The goal's day, "YYYY-MM-DD"; null for an undated goal. */
  dueDate: string | null;
  /** How well the user wants to know it by the date. Only a dated goal uses it. */
  level: GoalLevel;
  /** "Put it first each day". Only a dated goal uses it. */
  putFirst: boolean;
  /** The goal's kind; left out, it is Other. */
  kind?: GoalKind | undefined;
}

/** A new goal with the subjects it serves. */
export interface NewGoalInput extends GoalFields {
  subjects: string[];
  /** What it covers in each subject, by code; a subject left out is covered whole. */
  scopes?: Record<string, SubjectScope> | undefined;
}

/**
 * The parts of a goal that can change; a part left out stays as it was. `scopes` replaces the scope of the subjects it names; a subject
 * the goal does not serve is refused.
 */
export type GoalChange = Partial<GoalFields> & { subjects?: string[]; scopes?: Record<string, SubjectScope> };

export interface GoalView extends GoalFields {
  kind: GoalKind;
  id: number;
  /** The codes of the subjects the goal serves. */
  subjects: string[];
  /** What the goal covers in each subject it serves. */
  scopes: Record<string, SubjectScope>;
  /** A dated goal whose day has passed: its lift has stopped, and Home asks what now. */
  passed: boolean;
}

export interface PastGoalView extends GoalFields {
  kind: GoalKind;
  id: number;
  subjects: string[];
  scopes: Record<string, SubjectScope>;
}

export interface SubjectView {
  code: string;
  name: string;
  priority: Priority;
}

/** What the page shows. `subjects` is in the order the page shows them: the priority groups from Max to Off, and inside each its rank. */
export interface GoalsPage {
  /** Today's study day. */
  today: string;
  /** The goals not marked Done, in the order shown on Home. */
  goals: GoalView[];
  /** The goals marked Done, most recent first. */
  pastGoals: PastGoalView[];
  subjects: SubjectView[];
  /** The minutes for each weekday, 0 = Sunday to 6 = Saturday; null until the user has set any. */
  minutes: number[] | null;
  /** Each subject's course plan as sections of concepts, for the scope picker; a subject with no approved plan has none. */
  courses: ScopeCourse[];
}

/** The answer to a change: the page as it is now, or why the change was refused in plain words. */
export type GoalsResult = { ok: true; page: GoalsPage } | { ok: false; reason: string };

/** A dated goal whose day has passed, as Home's card shows it (RD-55). */
export interface AfterDateGoal {
  id: number;
  name: string;
  /** The goal's kind: it decides the question the card asks. */
  kind: GoalKind;
  dueDate: string;
  /** The subjects it serves, with their priorities, for the offer after Done. */
  subjects: SubjectView[];
}

/**
 * A concept's skip, as its note page shows it (RD-57, Q-5): the target it is held to now, and the one it returns
 * to with "Back to normal schedule" (its subject's, lifted by a dated goal that is still running).
 */
export interface ConceptSkip {
  /** The subject's name. */
  subjectName: string;
  /** The target now, and what "Back to normal" returns it to. */
  target: number;
  normalTarget: number;
  /** A dated goal's level is what the target returns to, not the subject's own priority. */
  liftedByGoal: boolean;
}

/** What "Describe it" asks of the model: the subject, and what the test covers in words or in one of the course's files (or both). */
export interface DescribeScopeRequest {
  subject: string;
  /** What the user typed; may be empty when a file is picked. */
  text: string;
  /** The topic sheet: the id of one of the course's own files (its Materials), or null. */
  sourceId: string | null;
}

/** The answer to "Describe it": ticks for the user to check, saved by nothing until the user says so. */
export type DescribeScopeResult =
  | {
      ok: true;
      scope: SubjectScope;
      /** One plain line on what the test covers, as the model read it. */
      summary: string;
      /** What the description names that the course does not have, in the user's own words; empty when everything matched. */
      notInCourse: string[];
    }
  | { ok: false; reason: string };

/** Goals' part of the bridge between the window and the main process. `OttoApi` extends it. */
export interface GoalsApi {
  getGoalsPage(): Promise<GoalsPage>;
  addGoal(goal: NewGoalInput): Promise<GoalsResult>;
  updateGoal(id: number, change: GoalChange): Promise<GoalsResult>;
  /** Removes a goal for good (the last one too: zero goals are allowed). */
  removeGoal(id: number): Promise<GoalsResult>;
  /** The goals not marked Done, in their new order; it names every one of them. */
  reorderGoals(ids: number[]): Promise<GoalsResult>;
  /** Done: the goal moves to Past goals and stops shaping plans and lessons. */
  finishGoal(id: number): Promise<GoalsResult>;
  bringBackGoal(id: number): Promise<GoalsResult>;
  setSubjectPriority(code: string, priority: Priority): Promise<GoalsResult>;
  /** The subjects of one priority group in their new order; it names every one of them. */
  reorderSubjects(priority: Priority, codes: string[]): Promise<GoalsResult>;
  /** The daily review time: the same minutes for all seven weekdays, saved in one go. */
  setStudyMinutesAll(minutes: number): Promise<GoalsResult>;
  /** The dated goals whose day has passed and that are not Done. Answering one (Done, a new date, or no date) takes it out of this list. */
  getGoalsAfterDate(): Promise<AfterDateGoal[]>;
  /** "Describe it": one call reads what a test covers against the subject's course plan and answers with ticks. Nothing is saved. */
  describeGoalScope(request: DescribeScopeRequest): Promise<DescribeScopeResult>;
  /** A concept's skip; null when it has none. */
  getConceptSkip(noteId: string): Promise<ConceptSkip | null>;
  /** "Back to normal schedule" on the note page: the concept's target is its subject's again. */
  backToNormal(noteId: string): Promise<ConceptSkip | null>;
}

export const GOALS_CHANNELS = {
  getGoalsPage: "otto:get-goals-page",
  addGoal: "otto:add-goal",
  updateGoal: "otto:update-goal",
  removeGoal: "otto:remove-goal",
  reorderGoals: "otto:reorder-goals",
  finishGoal: "otto:finish-goal",
  bringBackGoal: "otto:bring-back-goal",
  setSubjectPriority: "otto:set-subject-priority",
  reorderSubjects: "otto:reorder-subjects",
  setStudyMinutesAll: "otto:set-study-minutes-all",
  getGoalsAfterDate: "otto:get-goals-after-date",
  describeGoalScope: "otto:describe-goal-scope",
  getConceptSkip: "otto:get-concept-skip",
  backToNormal: "otto:back-to-normal",
} as const;

/** What ticking a goal for a course does, for the "?" beside the ticks on every page that has them. */
export const GOAL_TICK_ABOUT =
  "The app plans a course for the goals ticked for it, and reads your other goals only as background. A ticked goal with a date also brings that course's reviews up to the goal's level by the date.";

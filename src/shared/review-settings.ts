// What the user sets for Review apart from their practice schedules (Review's settings, the three dots beside Review): the minutes a day and the
// courses' priorities; and a concept's skip, which its note page shows. The window and the main process both import these.
import type { Priority } from "./review.ts";

/** A course as Review ranks it. */
export interface CoursePriority {
  code: string;
  name: string;
  priority: Priority;
}

export interface ReviewSettings {
  /** Every course, by priority from Max to Off, and inside one priority by its rank. */
  subjects: CoursePriority[];
  /** The minutes for each weekday, 0 = Sunday to 6 = Saturday; null until the user has set any. */
  minutes: number[] | null;
}

/** The answer to a change: the settings as they are now, or why the change was refused in plain words. */
export type ReviewSettingsResult = { ok: true; settings: ReviewSettings } | { ok: false; reason: string };

/**
 * A concept's skip, as its note page shows it (RD-57, Q-5): the target it is held to now, and the one it returns
 * to with "Back to normal schedule" (its course's, lifted by a practice schedule whose day has not passed).
 */
export interface ConceptSkip {
  /** The course's name. */
  subjectName: string;
  /** The target now, and what "Back to normal" returns it to. */
  target: number;
  normalTarget: number;
  /** A schedule's level is what the target returns to, not the course's own priority. */
  liftedByGoal: boolean;
}

/** The part of the bridge between the window and the main process that these need. `OttoApi` extends it. */
export interface ReviewSettingsApi {
  getReviewSettings(): Promise<ReviewSettings>;
  /** The daily review time: the same minutes for all seven weekdays, saved in one go. */
  setStudyMinutesAll(minutes: number): Promise<ReviewSettingsResult>;
  /** Every course with its priority, in the order they are ranked in. */
  setCoursePriorities(courses: { code: string; priority: Priority }[]): Promise<ReviewSettingsResult>;
  /** A concept's skip; null when it has none. */
  getConceptSkip(noteId: string): Promise<ConceptSkip | null>;
  /** "Back to normal schedule" on the note page: the concept's target is its course's again. */
  backToNormal(noteId: string): Promise<ConceptSkip | null>;
}

export const REVIEW_SETTINGS_CHANNELS = {
  getReviewSettings: "otto:get-review-settings",
  setStudyMinutesAll: "otto:set-study-minutes-all",
  setCoursePriorities: "otto:set-course-priorities",
  getConceptSkip: "otto:get-concept-skip",
  backToNormal: "otto:back-to-normal",
} as const;

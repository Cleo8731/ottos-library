// The Notifications page: everything that waits for the user, or went wrong and has something the user can do about it, each as a
// notification of its own (the user, 2026-12-28). The side bar's bell carries their number on every page, so what is sent is only what
// the notifications are read from, not the whole of the courses, of Practice and of Review.
import type { CourseStage, DepthReviewView, MoreStage, RefineView } from "./courses.ts";
import type { SubjectToolsView } from "./finder.ts";
import type { MaterialNeeds } from "./materials.ts";
import type { SubjectPracticeView } from "./practice.ts";
import type { PassedSchedule } from "./practice-schedule.ts";
import type { ReviewFailure } from "./review-session.ts";
import type { TimetableNeeds } from "./timetable.ts";

type RefineFacts = Pick<RefineView, "stage" | "note">;
/** The sections of a plan that waits for its yes, for the number of concepts in it. */
type PlanSize = readonly { concepts: readonly unknown[] }[];

/** What of a course its needs are read from (src/renderer/courses/course-needs.ts). A whole `SubjectCourse` holds all of it. */
export interface CourseFacts {
  code: string;
  name: string;
  stage: CourseStage;
  note: string | null;
  sections: PlanSize;
  refine: RefineFacts;
  more: { stage: MoreStage; note: string | null; text: string; sections: PlanSize; refine: RefineFacts } | null;
  depths: DepthReviewView | null;
  materials: MaterialNeeds;
  timetable: TimetableNeeds;
}

/** What of a course's Practice its needs are read from. */
export type PracticeFacts = Pick<SubjectPracticeView, "subject" | "stage" | "note" | "refining">;

export interface CourseNotifications {
  course: CourseFacts;
  tools: SubjectToolsView | null;
  practice: PracticeFacts | null;
  /** The keys of the course's own concepts whose note could not be written. */
  failedNotes: string[];
  /** The Review questions that could not be written today. A question of several courses is with the first of them alone. */
  questions: ReviewFailure | null;
}

/** A practice schedule that waits for the user to look at what it covers, or that could not be planned. */
export interface ScheduleNotification {
  goalId: number;
  name: string;
  kind: "look" | "failed";
  /** Why it could not be planned, in plain words. */
  failure: string | null;
}

export interface NotificationsView {
  /** Every course, in the courses' order: one with nothing to say has no notification. */
  courses: CourseNotifications[];
  schedules: ScheduleNotification[];
  /** The schedules whose day has passed and that the user has not answered. */
  passed: PassedSchedule[];
  /** Today's study day, "YYYY-MM-DD". */
  today: string;
}

export interface NotificationsApi {
  getNotifications(): Promise<NotificationsView>;
}

export const NOTIFICATIONS_CHANNELS = { get: "otto:get-notifications" } as const;

// What the Notifications page and the number on the side bar's bell are read from (src/shared/notifications.ts): what each course,
// Practice schedule and Review question waits for or lacks. The words are the window's (course-needs.ts, src/renderer/notifications/).
import type { StudyDb } from "../db.ts";
import type { NotificationsView, PracticeFacts, ScheduleNotification } from "../../shared/notifications.ts";
import type { PassedSchedule } from "../../shared/practice-schedule.ts";
import type { ReviewFailure } from "../../shared/review-session.ts";
import { subjectTools, type FinderActivity } from "../containers/finder-view.ts";
import { courseFacts, type SortingNow } from "../librarian/view.ts";
import type { SourceStore } from "../sources/store.ts";
import { studyDayOf } from "../study-day.ts";

/** What the study record does not hold: the work that runs now, and what the parts of the app work out themselves. */
export interface NotificationDeps {
  db: StudyDb;
  sources: SourceStore;
  sorting?: SortingNow;
  tools: FinderActivity;
  /** True while the planner works on a refine of a course's Practice plan. */
  refiningPractice: (subject: string) => boolean;
  schedules: { waiting(): ScheduleNotification[]; passed(): PassedSchedule[] };
  questionFailures: () => ReadonlyMap<string, ReviewFailure>;
}

/** Where a course's Practice plan stands; null when it has none. The plan itself is not read: it is large, and says nothing here. */
function practiceFacts(db: StudyDb, subject: string, refining: boolean): PracticeFacts | null {
  const row = db.prepare("SELECT status, note FROM practice_plans WHERE subject_code = ?").get(subject) as { status: PracticeFacts["stage"]; note: string | null } | undefined;
  return row === undefined ? null : { subject, stage: row.status, note: refining ? null : row.note, refining };
}

export function notificationsView(deps: NotificationDeps): NotificationsView {
  const { db } = deps;
  const failed = new Map<string, string[]>();
  for (const r of db.prepare("SELECT subject_code, key FROM plan_concepts WHERE status = 'failed' ORDER BY subject_code, position").all() as { subject_code: string; key: string }[]) {
    failed.set(r.subject_code, [...(failed.get(r.subject_code) ?? []), r.key]);
  }
  const questions = deps.questionFailures();
  return {
    courses: courseFacts(db, deps.sources, deps.sorting).map((course) => ({
      course,
      tools: course.stage === "writing" ? subjectTools(db, deps.tools, course.code) : null,
      practice: practiceFacts(db, course.code, deps.refiningPractice(course.code)),
      // Notes are written once the course has had its yes.
      failedNotes: course.stage === "writing" ? (failed.get(course.code) ?? []) : [],
      questions: questions.get(course.code) ?? null,
    })),
    schedules: deps.schedules.waiting(),
    passed: deps.schedules.passed(),
    today: studyDayOf(new Date()),
  };
}

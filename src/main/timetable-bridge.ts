// The timetable's side of the bridge (milestone 5b, step 6): it owns the app's one Timetables object, which reads a course's
// timetable from its files of course facts and takes the user's words on it, and it answers the course's Timetable page. A change
// reaches the window as one message; the courses are told too, because a course's banners count what its timetable waits for,
// and so is Practice, because a class's pace moves which skills wait to join New.
import { ipcMain } from "electron";
import { handlePress, notifier } from "./press-bridge.ts";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import type { SourceStore } from "../core/sources/store.ts";
import { studyDayOf } from "../core/study-day.ts";
import { Timetables, type TimetablesOptions } from "../core/timetable/timetables.ts";
import { timetableView } from "../core/timetable/view.ts";
import { LIBRARIAN_CHANNELS } from "../shared/librarian-api.ts";
import { PRACTICE_LIST_CHANNELS } from "../shared/practice-lists.ts";
import { PRACTICE_SCHEDULE_CHANNELS } from "../shared/practice-schedule.ts";
import { SUBJECT_CODE } from "../shared/subject-codes.ts";
import { TIMETABLE_CHANNELS as CH, type ExamAnswer, type TimetableResult, type TimetableRowInput, type TimetableView } from "../shared/timetable.ts";

const isSubject = (v: unknown): v is string => typeof v === "string" && SUBJECT_CODE.test(v);
const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const NOT_READ: TimetableResult = { ok: false, reason: "That could not be read." };

/** A row as the window sent it: only its shape is checked here, and the core checks the rest. */
function rowOf(v: unknown): TimetableRowInput | null {
  const r = (v ?? {}) as Partial<TimetableRowInput>;
  if ((r.kind !== "topic" && r.kind !== "exam") || typeof r.title !== "string") return null;
  if (r.id !== null && !isId(r.id)) return null;
  return { id: r.id, kind: r.kind, title: r.title, date: typeof r.date === "string" && r.date !== "" ? r.date : null };
}

/** The user's word on an exam, as the window sent it. */
function answerOf(v: unknown): ExamAnswer | null {
  const a = (v ?? {}) as { kind?: unknown; goalId?: unknown };
  if (a.kind === "make" || a.kind === "none" || a.kind === "ask") return { kind: a.kind };
  return a.kind === "link" && isId(a.goalId) ? { kind: "link", goalId: a.goalId } : null;
}

/** How often the bridge looks whether the study day has turned while the app stayed open. */
const DAY_CHECK_MS = 10 * 60_000;

/** `onConceptsStarted` gets the notes a class's pace started, for Review and Practice. `makeSchedule` makes an exam's practice schedule. */
export function registerTimetableBridge(db: StudyDb, sources: SourceStore, usage: PlanUsage | undefined, onConceptsStarted: (noteIds: string[]) => void, makeSchedule: NonNullable<TimetablesOptions["makeSchedule"]>): Timetables {
  const timetableChanged = notifier(CH.timetableChanged);
  const coursesChanged = notifier(LIBRARIAN_CHANNELS.coursesChanged);
  const practiceChanged = notifier(PRACTICE_LIST_CHANNELS.practiceChanged);
  // An exam's new day is its schedule's new day too.
  const schedulesChanged = notifier(PRACTICE_SCHEDULE_CHANNELS.practiceSchedulesChanged);
  const changed = (): void => {
    timetableChanged();
    coursesChanged();
    practiceChanged();
    schedulesChanged();
  };
  const timetables = new Timetables({ db, sources, ...(usage === undefined ? {} : { usage }), onChange: changed, onConceptsStarted, makeSchedule });
  // A class's pace moves with the days: when the study day turns while the app is open, the notes of the topics covered since start.
  let day = studyDayOf(new Date());
  setInterval(() => {
    const now = studyDayOf(new Date());
    if (now === day) return;
    day = now;
    timetables.newDay();
  }, DAY_CHECK_MS).unref();

  // The window is not trusted to send only what the bridge promises.
  ipcMain.handle(CH.getTimetable, (_e, subject: unknown): TimetableView | null =>
    isSubject(subject) ? timetableView({ db, sources, reading: (s) => timetables.reading(s) }, subject, studyDayOf(new Date())) : null,
  );
  handlePress(CH.answerTimetableOwn, (_e, subject: unknown, own: unknown): TimetableResult => (isSubject(subject) && typeof own === "boolean" ? timetables.answerOwn(subject, own) : NOT_READ));
  handlePress(CH.setTimetableWeekOne, (_e, subject: unknown, day: unknown): TimetableResult =>
    isSubject(subject) && (day === null || typeof day === "string") ? timetables.setWeekOne(subject, day === "" ? null : day) : NOT_READ,
  );
  handlePress(CH.saveTimetableRow, (_e, subject: unknown, row: unknown): TimetableResult => {
    const input = rowOf(row);
    return isSubject(subject) && input !== null ? timetables.saveRow(subject, input) : NOT_READ;
  });
  handlePress(CH.removeTimetableRow, (_e, subject: unknown, id: unknown): TimetableResult => (isSubject(subject) && isId(id) ? timetables.removeRow(subject, id) : NOT_READ));
  handlePress(CH.answerExam, (_e, subject: unknown, id: unknown, answer: unknown): TimetableResult => {
    const said = answerOf(answer);
    return isSubject(subject) && isId(id) && said !== null ? timetables.answerExam(subject, id, said) : NOT_READ;
  });
  handlePress(CH.answerExamDate, (_e, subject: unknown, id: unknown, use: unknown): TimetableResult =>
    isSubject(subject) && isId(id) && typeof use === "boolean" ? timetables.answerExamDate(subject, id, use) : NOT_READ,
  );
  handlePress(CH.readTimetableAgain, (_e, subject: unknown): TimetableResult => (isSubject(subject) ? timetables.readAgain(subject) : NOT_READ));
  handlePress(CH.startTimetableTopic, (_e, subject: unknown, id: unknown): TimetableResult => (isSubject(subject) && isId(id) ? timetables.startTopic(subject, id) : NOT_READ));
  handlePress(CH.setCoveredThrough, (_e, subject: unknown, id: unknown): TimetableResult => (isSubject(subject) && isId(id) ? timetables.coveredThrough(subject, id) : NOT_READ));
  handlePress(CH.followTimetableDates, (_e, subject: unknown): TimetableResult => (isSubject(subject) ? timetables.followDates(subject) : NOT_READ));
  return timetables;
}

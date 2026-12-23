// A course's timetable (milestone 5b, step 6): the one object that keeps it in step with the course's files and takes the user's
// words on it.
//
// The timetable is read from the course's files of course facts (a syllabus, a schedule), in one call (read.ts), once the course's
// plan has the user's yes: its topics are matched to the plan's concepts, and an exam's coverage to the plan's sections. It is read
// again when those files change (a file more, a file less, a new version) and when the user asks. A read that failed is never
// started again by itself.
//
// What the user did stays through a later read: a row they added or changed is left as it is, and so is their word on an exam.
// Dates come only from the user's own files, and are used only after the user said the files are their own class's, for this
// term (the plan, step 6). An exam is offered as a practice schedule: the user makes one from it, links it to one they
// have, or wants none. The exam's day is then the schedule's day, so the two never disagree; when a later read finds another day in the files, the
// user says which holds.
//
// In a course learned in class the notes follow the class's pace on the timetable (pace.ts, librarian/in-class.ts). Whatever
// changes a topic's day or where the class stands ends in `keepPace`, which starts the notes of the topics the class has covered
// and takes back the starts of the notes that now wait.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { learnerContext } from "../learner.ts";
import { classPace, keepClassPace } from "../librarian/in-class.ts";
import { courseSections } from "../librarian/sections.ts";
import { conceptRows } from "../librarian/state.ts";
import { failureText, programErrorText } from "../calls/failure.ts";
import { filePathsOfConcepts } from "../review/describe-scope.ts";
import { GoalsRefused, updateGoal } from "../review/goals.ts";
import { readGoals } from "../review/inputs.ts";
import type { SourceStore } from "../sources/store.ts";
import { studyDayOf } from "../study-day.ts";
import { ALL_OF_IT, type SubjectScope } from "../../shared/goal-scope.ts";
import { KIND_PRESETS } from "../../shared/goals.ts";
import { GOAL_DESCRIPTION_MAX, GOAL_MAX } from "../../shared/input-caps.ts";
import type { ScheduleFields, ScheduleMade } from "../../shared/practice-schedule.ts";
import { addDays, daysBetween, isDay, type ExamAnswer, type TimetableResult, type TimetableRowInput } from "../../shared/timetable.ts";
import { dayRules, shownDay } from "./days.ts";
import { shiftForMark } from "./pace.ts";
import { rowsOfAnswer, runTimetableRead, type ReadRow } from "./read.ts";
import { deleteEntry, entriesOf, entryById, forgetTimetable, insertEntry, setTimetable, timetableOf, timetableSubjects, updateEntry, type Entry } from "./store.ts";
import { factsFiles, filesKeyOf, planConfirmed, usableScope } from "./view.ts";

export interface TimetablesOptions {
  db: StudyDb;
  sources: SourceStore;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  usage?: PlanUsage;
  /** Called after what the window shows has changed. */
  onChange?: () => void;
  /** Called with the notes a class's pace started, for Review to write their questions and Practice to list their skills. */
  onConceptsStarted?: (noteIds: string[]) => void;
  /** Makes a practice schedule whose skills are ticked already (PracticeSchedules.make). */
  makeSchedule?: (fields: ScheduleFields, scopes: Record<string, SubjectScope>) => ScheduleMade;
}

const NO = (reason: string): TimetableResult => ({ ok: false, reason });
const NO_ROW = "That row is not in the timetable any more.";

/** Runs `change` in one transaction. */
function atomically(db: StudyDb, change: () => void): void {
  db.exec("BEGIN");
  try {
    change();
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/**
 * Writes one read of the files into the study record. A row the read continues keeps its id, the user's word on it and, when the
 * user added or changed it, its own words. A row no read row continues goes, unless it is the user's own or has a schedule.
 * `goalDay` gives the day of the schedule a row is linked to.
 */
export function applyRead(db: StudyDb, subject: string, rows: readonly ReadRow[], goalDay: (goalId: number) => string | null | undefined): void {
  const existing = new Map(entriesOf(db, subject).map((e) => [e.id, e]));
  const continued = new Set<number>();
  const position = { topic: 0, exam: 0 };
  for (const r of rows) {
    const at = (position[r.kind] += 1);
    const was = r.sameAs === null ? undefined : existing.get(r.sameAs);
    if (was === undefined || was.kind !== r.kind || continued.has(was.id)) {
      insertEntry(db, subject, { kind: r.kind, title: r.title, date: r.date, dateEnd: r.dateEnd, week: r.week, when: r.when, readDate: r.date, passage: r.passage, sourceId: r.source, concepts: r.concepts, covers: r.covers, scope: r.scope, position: at });
      continue;
    }
    continued.add(was.id);
    const linkedDay = was.answer === "goal" && was.goalId !== null ? goalDay(was.goalId) : undefined;
    // The file gives another day than at the last read, for an exam with a schedule: the schedule keeps its day until the user says.
    const fileDate = linkedDay === undefined ? null : r.date !== null && r.date !== was.readDate && r.date !== linkedDay ? r.date : r.date === linkedDay ? null : was.fileDate;
    if (was.byUser) updateEntry(db, was.id, { position: at, readDate: r.date, fileDate });
    else
      updateEntry(db, was.id, {
        position: at,
        title: r.title,
        // Such an exam shows its schedule's day, so the day kept here only moves with the user's word.
        ...(linkedDay === undefined ? { date: r.date, dateEnd: r.dateEnd } : {}),
        week: r.week,
        when: r.when,
        readDate: r.date,
        passage: r.passage,
        sourceId: r.source,
        concepts: r.concepts,
        covers: r.covers,
        scope: r.scope,
        fileDate,
      });
  }
  for (const e of existing.values()) {
    if (continued.has(e.id)) continue;
    if (e.byUser || (e.answer === "goal" && e.goalId !== null)) updateEntry(db, e.id, { position: (position[e.kind] += 1) });
    else deleteEntry(db, e.id);
  }
}

/** A schedule's name for an exam: the course's name before the exam's own, unless the exam's name has it already. */
export function examScheduleName(course: string, exam: string): string {
  return exam.toLowerCase().includes(course.toLowerCase()) ? exam : `${course} ${exam}`;
}

export class Timetables {
  private readonly o: TimetablesOptions;
  private readonly clock: Clock;
  /** The courses whose files a call is reading now. */
  private readonly readingNow = new Set<string>();
  /** The courses whose files changed while a call was reading them: they are looked at once more when it is done. */
  private readonly lookAgain = new Set<string>();
  private tail: Promise<void> = Promise.resolve();

  constructor(options: TimetablesOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
  }

  /** Resolves when every read started so far is done (tests wait on this). */
  idle(): Promise<void> {
    return this.tail;
  }

  /** True while a call reads this course's files. */
  reading(subject: string): boolean {
    return this.readingNow.has(subject);
  }

  private today(): string {
    return studyDayOf(this.clock());
  }

  private changed(): void {
    this.o.onChange?.();
  }

  /** Brings a course's class starts in step with its timetable as it is now; true when a note started. */
  private keepPace(subject: string): boolean {
    const { started } = keepClassPace(this.o.db, subject, this.clock);
    if (started.length > 0) this.o.onConceptsStarted?.(started);
    return started.length > 0;
  }

  /** A day has passed while the app was open: the notes of the topics each class has covered since start. */
  newDay(): void {
    let started = false;
    for (const subject of timetableSubjects(this.o.db)) started = this.keepPace(subject) || started;
    if (started) this.changed();
  }

  // ---- Keeping in step with the files ---------------------------------------------------------------------------------

  /**
   * The app has started. A read the app was closed in the middle of is marked as one that did not work out, with the button that
   * reads again. Then every course is brought in step with its files, so a course whose files were sorted before timetables
   * existed gets its timetable.
   */
  start(): void {
    for (const subject of timetableSubjects(this.o.db)) {
      if (timetableOf(this.o.db, subject)?.state === "reading") setTimetable(this.o.db, subject, { state: "failed", failure: "The app was closed while it was reading the timetable, so it stopped." });
    }
    const subjects = (this.o.db.prepare("SELECT code FROM subjects ORDER BY position").all() as { code: string }[]).map((r) => r.code);
    for (const subject of subjects) this.sync(subject);
  }

  /**
   * Brings a course's timetable in step with its files of course facts: reads them when the timetable was read from other files
   * (or from none yet), and takes away what was read once the course has no such file. Nothing happens before the course's plan
   * has its yes, and nothing while the files are the ones last read, whether that read worked out or not.
   */
  sync(subject: string): void {
    const { db } = this.o;
    if (!planConfirmed(db, subject)) return;
    const record = timetableOf(db, subject);
    const files = factsFiles(db, this.o.sources, subject);
    if (files.length === 0) {
      if (record === null) return;
      // What was read goes with the files; what the user added, changed or made a schedule for stays.
      atomically(db, () => {
        applyRead(db, subject, [], () => undefined);
        if (entriesOf(db, subject).length === 0) forgetTimetable(db, subject);
        else setTimetable(db, subject, { state: "read", failure: null, filesKey: "" });
      });
      this.keepPace(subject);
      this.changed();
      return;
    }
    if (this.readingNow.has(subject)) {
      this.lookAgain.add(subject);
      return;
    }
    if (record !== null && record.filesKey === filesKeyOf(files)) return;
    this.startRead(subject);
  }

  /** "Read again": the files are read once more, in one call. */
  readAgain(subject: string): TimetableResult {
    if (this.readingNow.has(subject)) return { ok: true };
    if (!planConfirmed(this.o.db, subject)) return NO("The timetable is read once you confirm the course plan.");
    if (factsFiles(this.o.db, this.o.sources, subject).length === 0) return NO("This course has no syllabus or schedule to read. Give one in its Materials.");
    this.startRead(subject);
    return { ok: true };
  }

  private startRead(subject: string): void {
    this.readingNow.add(subject);
    const done = this.read(subject)
      .catch((e: unknown) => {
        // A program error is shown on the timetable with the way to try again; the app goes on.
        const reason = e instanceof Error ? e.message : String(e);
        setTimetable(this.o.db, subject, { state: "failed", failure: programErrorText(e, "Reading the timetable") });
        logEvent(this.o.db, "timetable_failed", { subject, error: reason }, this.clock);
      })
      .finally(() => {
        this.readingNow.delete(subject);
        this.changed();
        if (this.lookAgain.delete(subject)) this.sync(subject);
      });
    this.tail = this.tail.then(() => done);
  }

  private async read(subject: string): Promise<void> {
    const { db, sources } = this.o;
    const info = learnerContext(db)?.subjects.find((s) => s.code === subject);
    const files = factsFiles(db, sources, subject);
    if (info === undefined || files.length === 0) return;
    const filesKey = filesKeyOf(files);
    setTimetable(db, subject, { state: "reading", failure: null, filesKey });
    this.changed();
    const sections = courseSections(db, subject);
    const ideas = new Map(conceptRows(db, subject).map((c) => [c.key, c.entry.idea]));
    const paths = filePathsOfConcepts(db, sources, subject);
    const result = await runTimetableRead(
      { call: { ...this.o.call, db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) }, sources, db },
      {
        subject: info,
        today: this.today(),
        files: files.map((f) => ({ id: f.id, name: f.fileName ?? f.title, text: sources.text(f.id) ?? "" })),
        sections: sections.map((s) => ({ title: s.title, concepts: s.concepts.map((c) => ({ ...c, idea: ideas.get(c.key) ?? "", paths: paths.get(c.key) ?? [] })) })),
        current: entriesOf(db, subject).map((e) => ({ id: e.id, kind: e.kind, title: e.title, when: e.when })),
      },
    );
    if (!result.ok) {
      setTimetable(db, subject, { state: "failed", failure: failureText(result, "Reading the timetable") });
      logEvent(db, "timetable_failed", { subject, outcome: result.outcome, callId: result.callId }, this.clock);
      return;
    }
    const rows = rowsOfAnswer(result.value, sections);
    const goals = new Map(readGoals(db).map((g) => [g.id, g.dueDate]));
    atomically(db, () => {
      applyRead(db, subject, rows, (goalId) => goals.get(goalId));
      setTimetable(db, subject, { state: "read", failure: null, filesKey, readAt: timestamp(this.clock()) });
    });
    this.keepPace(subject);
    // The rows are the user's course material and are not logged: the log keeps what was done.
    logEvent(db, "timetable_read", { subject, files: files.length, topics: rows.filter((r) => r.kind === "topic").length, exams: rows.filter((r) => r.kind === "exam").length, callId: result.callId }, this.clock);
  }

  // ---- The user's own words -------------------------------------------------------------------------------------------

  /** Whether the files' dates are the user's own class's, for this term. */
  answerOwn(subject: string, own: boolean): TimetableResult {
    if (timetableOf(this.o.db, subject) === null) return NO("This course has no timetable yet.");
    setTimetable(this.o.db, subject, { own });
    logEvent(this.o.db, "timetable_own_answered", { subject, own }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  /** The day week 1 starts; null takes it away. */
  setWeekOne(subject: string, day: string | null): TimetableResult {
    if (timetableOf(this.o.db, subject) === null) return NO("This course has no timetable yet.");
    if (day !== null && !isDay(day)) return NO("Pick a real day for week 1.");
    setTimetable(this.o.db, subject, { weekOne: day });
    logEvent(this.o.db, "timetable_week_one_set", { subject, set: day !== null }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  /** An exam's schedule, with the day it has now; null for a row with none. */
  private goalOf(entry: Entry): { id: number; dueDate: string | null } | null {
    if (entry.answer !== "goal" || entry.goalId === null) return null;
    const goal = readGoals(this.o.db).find((g) => g.id === entry.goalId);
    return goal === undefined ? null : { id: goal.id, dueDate: goal.dueDate };
  }

  /** Changes a schedule's day; a refusal is an answer with its reason. */
  private withGoals(run: () => void): TimetableResult {
    try {
      run();
    } catch (e) {
      if (e instanceof GoalsRefused) return NO(e.message);
      throw e;
    }
    return { ok: true };
  }

  /** Adds a row or changes one. The row is the user's from then on. An exam's new day is its schedule's new day too. */
  saveRow(subject: string, input: TimetableRowInput): TimetableResult {
    const { db } = this.o;
    const title = input.title.trim();
    if (title === "") return NO(input.kind === "exam" ? "An exam needs a name." : "A topic needs a name.");
    // An exam's name can become a schedule's name, so a row's name is no longer than one of those. Too much text is refused, never cut.
    if (title.length > GOAL_MAX) return NO(`That name is ${title.length} characters long; it can have at most ${GOAL_MAX}. Please shorten it.`);
    if (input.date !== null && !isDay(input.date)) return NO("Pick a real day, or clear it.");
    if (input.id === null) {
      setTimetable(db, subject, {});
      insertEntry(db, subject, { kind: input.kind, title, date: input.date, byUser: true });
      logEvent(db, "timetable_row_added", { subject, kind: input.kind }, this.clock);
      this.keepPace(subject);
      this.changed();
      return { ok: true };
    }
    const entry = entryById(db, subject, input.id);
    if (entry === null || entry.kind !== input.kind) return NO(NO_ROW);
    const goal = this.goalOf(entry);
    if (goal !== null && goal.dueDate !== input.date) {
      const moved = this.withGoals(() => updateGoal(db, goal.id, { dueDate: input.date }, this.clock));
      if (!moved.ok) return moved;
    }
    // A row of several days keeps its length when its first day moves.
    const dateEnd = input.date !== null && entry.date !== null && entry.dateEnd !== null ? addDays(input.date, daysBetween(entry.date, entry.dateEnd)) : null;
    updateEntry(db, entry.id, { title, date: input.date, dateEnd, byUser: true, fileDate: null });
    logEvent(db, "timetable_row_changed", { subject, kind: entry.kind }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  /** Takes a row off the timetable. The exam's schedule stays: it is the user's. */
  removeRow(subject: string, id: number): TimetableResult {
    const entry = entryById(this.o.db, subject, id);
    if (entry === null) return NO(NO_ROW);
    deleteEntry(this.o.db, id);
    logEvent(this.o.db, "timetable_row_removed", { subject, kind: entry.kind }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  // ---- The class's pace, in a course learned in class ------------------------------------------------------------------

  /** "Start now": a topic's notes start before the class has covered it. */
  startTopic(subject: string, id: number): TimetableResult {
    const entry = entryById(this.o.db, subject, id);
    if (entry === null || entry.kind !== "topic") return NO(NO_ROW);
    updateEntry(this.o.db, id, { startNow: true });
    logEvent(this.o.db, "timetable_topic_started", { subject }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  /**
   * "Covered through here": the class has covered the topics through this one and no later one. The later topics' days move by
   * one shift (pace.ts), and a later topic started by "Start now" waits again with the rest.
   */
  coveredThrough(subject: string, id: number): TimetableResult {
    const { db } = this.o;
    const pace = classPace(db, subject, this.today());
    if (pace === null) return NO("This course's notes do not follow its timetable's dates.");
    const shift = shiftForMark(pace.topics, id, this.today(), pace.shift);
    if (shift === null) return NO(NO_ROW);
    const later = pace.topics.slice(pace.topics.findIndex((t) => t.id === id) + 1);
    atomically(db, () => {
      setTimetable(db, subject, { shift });
      for (const topic of later) updateEntry(db, topic.id, { startNow: false });
    });
    logEvent(db, "timetable_covered_through", { subject, shift }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  /** The class follows the timetable's days again: what "Covered through here" moved is taken back. */
  followDates(subject: string): TimetableResult {
    if (timetableOf(this.o.db, subject) === null) return NO("This course has no timetable yet.");
    setTimetable(this.o.db, subject, { shift: 0 });
    logEvent(this.o.db, "timetable_dates_followed", { subject }, this.clock);
    this.keepPace(subject);
    this.changed();
    return { ok: true };
  }

  /** The user's word on an exam as a practice schedule. */
  answerExam(subject: string, id: number, answer: ExamAnswer): TimetableResult {
    const { db } = this.o;
    const entry = entryById(db, subject, id);
    const record = timetableOf(db, subject);
    if (entry === null || entry.kind !== "exam" || record === null) return NO(NO_ROW);
    const day = shownDay(entry, dayRules(record, entriesOf(db, subject)), null).date;
    let scheduleId: number | null = null;
    if (answer.kind === "none" || answer.kind === "ask") {
      updateEntry(db, id, { answer: answer.kind === "none" ? "none" : null, goalId: null, fileDate: null });
    } else if (answer.kind === "link") {
      const goal = readGoals(db).find((g) => g.id === answer.goalId);
      if (goal === undefined || goal.done) return NO("That schedule is not there any more.");
      if (!goal.subjects.includes(subject)) return NO("That schedule is not for this course.");
      if (entriesOf(db, subject).some((e) => e.id !== id && e.answer === "goal" && e.goalId === goal.id)) return NO("Another exam of this timetable is linked to that schedule.");
      // The schedule keeps its own day. When the files give another one, the user says which holds.
      updateEntry(db, id, { answer: "goal", goalId: goal.id, fileDate: day !== null && day !== goal.dueDate ? day : null });
    } else {
      const course = (db.prepare("SELECT name FROM subjects WHERE code = ?").get(subject) as { name: string } | undefined)?.name ?? subject;
      const scope = usableScope(entry.scope, courseSections(db, subject));
      const { makeSchedule } = this.o;
      if (makeSchedule === undefined) return NO("Practice is not ready yet. Please try again.");
      const made = makeSchedule(
        {
          name: examScheduleName(course, entry.title),
          // The file's words on what the exam covers, when they fit a schedule's description. They are read into ticks already.
          description: entry.covers.length <= GOAL_DESCRIPTION_MAX ? entry.covers : "",
          kind: "exam",
          dueDate: day,
          level: KIND_PRESETS.exam.level,
          subjects: [subject],
          sheet: null,
        },
        { [subject]: scope ?? ALL_OF_IT },
      );
      if (!made.ok) return made;
      scheduleId = made.goalId;
      updateEntry(db, id, { answer: "goal", goalId: made.goalId, fileDate: null });
    }
    logEvent(db, "timetable_exam_answered", { subject, answer: answer.kind }, this.clock);
    this.changed();
    return { ok: true, ...(scheduleId === null ? {} : { scheduleId }) };
  }

  /** For an exam whose files give another day than its schedule has: the schedule takes the files' day, or keeps its own. */
  answerExamDate(subject: string, id: number, useFileDate: boolean): TimetableResult {
    const { db } = this.o;
    const entry = entryById(db, subject, id);
    const goal = entry === null ? null : this.goalOf(entry);
    if (entry === null || goal === null || entry.fileDate === null) return NO("That question is answered already.");
    const fileDate = entry.fileDate;
    if (useFileDate) {
      const moved = this.withGoals(() => updateGoal(db, goal.id, { dueDate: fileDate }, this.clock));
      if (!moved.ok) return moved;
    }
    updateEntry(db, id, { fileDate: null, ...(useFileDate ? { date: fileDate } : {}) });
    logEvent(db, "timetable_exam_date_answered", { subject, used: useFileDate }, this.clock);
    this.changed();
    return { ok: true };
  }
}

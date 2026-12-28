// Practice schedules (M29.7): how the user prepares for an exam, for interviews, or for another day to know something by. Making one goes in
// two parts, as a course does (the user, 2026-12-23), because the wrong skills would spoil the whole schedule:
//
//   1. What it covers. The description is read into ticks on the skills of its courses (schedule-covers.ts), and the user looks them over.
//      A schedule of a course whose plan is not confirmed yet waits for that first.
//   2. The plan. The sections that have no Practice ladders yet are planned by the Practice planner (the scheduler needs each ladder's
//      rungs); then the practice scheduler (schedule-call.ts) orders the skills and big problems and sets the rung each should reach at each
//      level. It is not told the day, so the day never decides what is practised or how far.
//
// The days are not stored: they are fitted by code (schedule-fit.ts) each time the page asks, from where the user stands now, so a new study
// day is planned again from what they did. Today's list is kept as it was first shown, so it does not shift under the user during the day.
// A schedule with no day has an order and a next skill, and no days or minutes.
//
// What a schedule is for, its day, its level and its ticks are kept as a row of the table goals, which Review reads too: until the day it
// aims for the level (Good, Strong, Amazing) in what the schedule covers. The minutes a day follow the level's recommendation (the fewest
// minutes that fit everything before the day) until the user sets their own.
//
// Each schedule has a colour (picked at random when it is made, changed on its page). Once its day comes, or the user ends it, the schedule
// leaves the Practice page and is listed in the archive, with how far it got.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { classCourses, learnerContext } from "../learner.ts";
import { classPace } from "../librarian/in-class.ts";
import { isDeeper } from "../librarian/lenses.ts";
import { studiedConceptKeys, studiedSectionTitles } from "../librarian/studied.ts";
import { skillSections } from "../librarian/sections.ts";
import { conceptRows } from "../librarian/state.ts";
import { dayNumber } from "../review/days.ts";
import { goalCovers, readGoals, readSubjects, type GoalSetting } from "../review/inputs.ts";
import { addGoal, bringBackGoal, finishGoal, GoalsRefused, passedSchedules, removeGoal, updateGoal } from "../review/goals.ts";
import type { SourceStore } from "../sources/store.ts";
import { studyDayOf } from "../study-day.ts";
import { deepestTaught, skillOpenDay, startsOf } from "../teach/taught.ts";
import { LESSON_MINUTES, type Depth } from "../../shared/courses.ts";
import { ALL_OF_IT, coveredKeysOf, scopeProblem, type SubjectScope } from "../../shared/goal-scope.ts";
import { isGoalKind, KIND_PRESETS } from "../../shared/goals.ts";
import {
  SCHEDULE_COLORS,
  SCHEDULE_MINUTES_MAX,
  SCHEDULE_MINUTES_MIN,
  type ArchivedSchedule,
  type CoversRead,
  type PracticeScheduleView,
  type PassedSchedule,
  type PracticeSchedulesView,
  type ScheduleCourse,
  type ScheduleCourseChoice,
  type ScheduleFields,
  type ScheduleMade,
  type ScheduleNext,
  type ScheduleColor,
  type ScheduleResult,
  type ScheduleSheet,
  type ScheduleState,
  type ScheduleTopic,
  type ScheduleWait,
} from "../../shared/practice-schedule.ts";
import type { ScheduleNotification } from "../../shared/notifications.ts";
import { GOAL_LEVELS, type GoalLevel } from "../../shared/review.ts";
import { failureText, programErrorText } from "../calls/failure.ts";
import { fileSourcesOf } from "./files-store.ts";
import { entryConceptKeys } from "./goal-scope.ts";
import { attemptsOf } from "./items.ts";
import { syncTargets } from "./rules.ts";
import { topRung } from "./ladder.ts";
import { whereText, siteNames } from "./lists.ts";
import { fakeCovers, hasWords, planned, readCovers, saveCovers, type CoversDeps } from "./schedule-covers.ts";
import { fakeScheduleAnswer, runScheduleCall, type ScheduleAnswer, type SchedulerEntry, type SchedulerInput } from "./schedule-call.ts";
import { fewestMinutes, fitDays, minutesDone, studyDaysBefore, unitsOf, wontFitLines, type FitEntry } from "./schedule-fit.ts";
import { allEntries, capstoneNeeds, courseNames, reached, rungsOf, sectionRun, workByKey, type EntryRow, type PracticeWork } from "./store.ts";

/** The work of a schedule, as its failures name it. */
const PLANNING = "Planning this schedule";
const READING = "Reading what it covers";
const GONE = "That schedule is not there any more.";

/**
 * The minutes a lesson is counted at when the plan has no estimate for it (a concept that needed no lesson when the plan was made, such
 * as one whose studied-before mark was taken off since): the app's one figure for a lesson (shared/courses.ts).
 */
export const LESSON_MINUTES_FALLBACK = LESSON_MINUTES;

export interface SchedulesDeps {
  db: StudyDb;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  usage?: PlanUsage;
  /** The saved files: a topic sheet's text, and the folders a course's files came in, which the user's words may name. */
  sources?: SourceStore;
  /** Plans a section's missing ladders now: the Practice planner's "Plan it now". */
  planSection: (subject: string, section: string) => void;
  onChange: () => void;
  /** OTTO_FAKE_SCHEDULER (screenshot tours, model calls off): a plan made by code after this many milliseconds, instead of the call. */
  fakeWaitMs?: number;
  /** Picks a new schedule's colour: a number from 0 up to 1. Math.random unless a test fixes it. */
  random?: () => number;
}

interface StoredPlan {
  summary: string;
  topics: ScheduleAnswer["topics"];
}

interface ScheduleRow {
  goalId: number;
  state: ScheduleState;
  failure: string | null;
  plan: StoredPlan | null;
  entriesKey: string | null;
  minutes: number | null;
  shown: boolean;
  color: ScheduleColor;
  read: CoversRead | null;
  sheet: ScheduleSheet | null;
}

interface RawRow {
  goal_id: number;
  state: ScheduleState;
  failure: string | null;
  plan: string | null;
  entries_key: string | null;
  minutes: number | null;
  shown: number;
  color: string;
  covers_read: string | null;
  sheet: string | null;
}

const rowOf = (r: RawRow): ScheduleRow => ({
  goalId: r.goal_id,
  state: r.state,
  failure: r.failure,
  plan: r.plan === null ? null : (JSON.parse(r.plan) as StoredPlan),
  entriesKey: r.entries_key,
  minutes: r.minutes,
  shown: r.shown === 1,
  color: (SCHEDULE_COLORS as readonly string[]).includes(r.color) ? (r.color as ScheduleColor) : "blue",
  read: r.covers_read === null ? null : (JSON.parse(r.covers_read) as CoversRead),
  sheet: r.sheet === null ? null : (JSON.parse(r.sheet) as ScheduleSheet),
});

const NOTHING_READ: CoversRead = { summaries: [], notInCourse: [], onlyExplained: [], problem: null };

/** A schedule whose day has come, or that the user ended: it belongs in the archive. */
const ended = (goal: GoalSetting, today: string): boolean => goal.done || (goal.dueDate !== null && goal.dueDate <= today);

const courseKey = (subject: string, key: string): string => `${subject}\u0000${key}`;

const covered = (goal: GoalSetting, course: EntryRow): boolean => course.subject !== null && goalCovers(goal, course.subject, entryConceptKeys(course));

type Preparation =
  | { kind: "lesson"; noteId: string; depth: Depth; subject: string; deeper: boolean }
  | { kind: "class"; topic: ScheduleWait["topic"] }
  | null;

/** A class sets the pace of its own placement. For one shared ladder, an independent
 * course can supply the lesson now. Among classes alone the first to cover it opens it.
 * A lesson or mark that actually meets the depth counts across courses, as in Learn. */
function preparationFor(db: StudyDb, goal: GoalSetting, today: string): (e: PracticeWork) => Preparation {
  const starts = startsOf(db);
  const taught = deepestTaught(db);
  const inClass = classCourses(db);
  const waits = new Map(goal.subjects.map((code) => [code, classPace(db, code, today)?.waits]));
  const rows = db.prepare("SELECT subject_code, key, depth FROM plan_concepts WHERE status <> 'dropped'").all() as { subject_code: string; key: string; depth: Depth }[];
  const depths = new Map(rows.map((r) => [courseKey(r.subject_code, r.key), r.depth]));
  return (e) => {
    if (e.kind !== "skill" || e.phase !== "new" || e.noteId === null) return null;
    const known = taught.get(e.noteId);
    if (skillOpenDay(starts.get(e.noteId), known) !== null) return null;
    let lesson: Preparation = null;
    let wait: Preparation = null;
    for (const c of e.courses) {
      if (c.subject === null || !covered(goal, c)) continue;
      const key = c.conceptKey ?? c.key;
      const depth = depths.get(courseKey(c.subject, key)) ?? "Apply";
      if (known && !isDeeper(depth, known.depth)) continue;
      if (inClass.has(c.subject)) {
        const topic = waits.get(c.subject)?.get(key);
        if (topic?.coverDay == null) return null;
        if (wait === null || topic.coverDay < wait.topic.day) {
          wait = { kind: "class", topic: { subject: c.subject, id: topic.id, title: topic.title, day: topic.coverDay } };
        }
      } else if (lesson === null || isDeeper(depth, lesson.depth)) {
        lesson = { kind: "lesson", noteId: e.noteId, depth, subject: c.subject, deeper: known !== undefined };
      }
    }
    return lesson ?? wait;
  };
}

interface PlannedEntry extends FitEntry {
  targets: Record<GoalLevel, number>;
  wait: ScheduleWait["topic"] | null;
}

/** Today's list as it was first shown, with the numbers it was fitted at. */
interface KeptDay {
  basis: string;
  /** A withdrawn mark can put a lesson back in front of rungs already assigned to today. */
  lessons: string[];
  recommended: Record<GoalLevel, number>;
  unreachable: GoalLevel[];
  topics: ScheduleTopic[];
}

/** When a topic falls on or after the goal, still fit all the other work at its own pace.
 * Keep the late work in the plan and the shortfall, even at the automatic minutes. */
function recommendations(entries: readonly PlannedEntry[], dayCount: number): Pick<KeptDay, "recommended" | "unreachable"> {
  const recommended = {} as Record<GoalLevel, number>;
  const unreachable: GoalLevel[] = [];
  for (const level of GOAL_LEVELS) {
    const units = unitsOf(entries.map((e) => ({ ...e, target: e.targets[level] })));
    const available = units.filter((u) => (u.entry.availableFrom ?? 0) < dayCount);
    const minutes = fewestMinutes(available, dayCount);
    if (available.length < units.length || minutes === null) unreachable.push(level);
    recommended[level] = minutes ?? SCHEDULE_MINUTES_MAX;
  }
  return { recommended, unreachable };
}

/** A topic as what comes next: its lesson, or its skill to climb up to `rung`. */
const nextOf = (t: ScheduleTopic, rung: number): ScheduleNext =>
  t.kind === "lesson"
    ? { kind: "lesson", entryId: t.entryId, noteId: t.noteId as string, title: t.title, subject: t.lessonSubject! }
    : { kind: "practice", entryId: t.entryId, title: t.title, targetRung: rung };

export class PracticeSchedules {
  private readonly clock: Clock;
  private stopped = false;
  private readonly running = new Set<number>();
  /** Goals whose sections are being asked for now: the planner's change message must not start the call before every section was asked. */
  private readonly asking = new Set<number>();
  private readonly pending = new Set<Promise<void>>();
  /** Schedules whose words or courses changed while a call of theirs ran: what they cover is read once that call has ended. */
  private readonly after = new Set<number>();

  private readonly o: SchedulesDeps;

  constructor(o: SchedulesDeps) {
    this.o = o;
    this.clock = o.clock ?? systemClock;
  }

  // ---- The study record ------------------------------------------------------------------------------------

  private rows(): ScheduleRow[] {
    return (this.o.db.prepare("SELECT * FROM practice_schedules ORDER BY goal_id").all() as unknown as RawRow[]).map(rowOf);
  }

  private row(goalId: number): ScheduleRow | null {
    const r = this.o.db.prepare("SELECT * FROM practice_schedules WHERE goal_id = ?").get(goalId) as RawRow | undefined;
    return r === undefined ? null : rowOf(r);
  }

  private patch(goalId: number, fields: Record<string, string | number | null>): void {
    const names = Object.keys(fields);
    this.o.db.prepare(`UPDATE practice_schedules SET ${names.map((n) => `${n} = ?`).join(", ")} WHERE goal_id = ?`).run(...names.map((n) => fields[n] ?? null), goalId);
  }

  /** Today's list is made again the next time it is shown: after a change of level, minutes or plan. */
  private dropToday(goalId: number): void {
    this.o.db.prepare("DELETE FROM practice_schedule_days WHERE goal_id = ?").run(goalId);
  }

  private goal(goalId: number): GoalSetting | null {
    return readGoals(this.o.db).find((g) => g.id === goalId) ?? null;
  }

  /** The skills and capstones a goal covers, in each subject's teaching order. */
  private entriesOf(goal: GoalSetting): PracticeWork[] {
    syncTargets({ db: this.o.db, clock: this.clock });
    return allEntries(this.o.db).flatMap((e) => {
      const courses = e.courses.filter((c) => covered(goal, c));
      const highest = courses.sort((a, b) => (b.target ?? 0) - (a.target ?? 0))[0];
      return highest ? [{ ...highest, courses }] : [];
    });
  }

  /** The entries and the sizes of their ladders, to tell when a plan no longer matches the goal. */
  private entriesKey(entries: readonly EntryRow[]): string {
    return entries
      .map((e) => `${e.id}:${Math.min(e.target ?? Infinity, topRung(rungsOf(this.o.db, e.id)))}`)
      .sort()
      .join(",");
  }

  /** The goal's sections whose missing ladders the Practice planner is planning or will plan next. */
  private sectionsWaiting(entries: readonly EntryRow[]): { subject: string; section: string }[] {
    const seen = new Set<string>();
    const out: { subject: string; section: string }[] = [];
    for (const e of entries) {
      if (e.subject === null || e.section === null || rungsOf(this.o.db, e.id).length >= (e.target ?? 1)) continue;
      const id = courseKey(e.subject, e.section);
      if (seen.has(id)) continue;
      seen.add(id);
      const run = sectionRun(this.o.db, e.subject, e.section);
      if (run !== null && (run.status === "waiting" || run.status === "planning")) out.push({ subject: e.subject, section: e.section });
    }
    return out;
  }

  // ---- What the window asks ---------------------------------------------------------------------------------

  /** What is wrong with what the user says of a schedule, in plain words; null when it can be saved. The day is checked only when it changed. */
  private fieldsProblem(fields: ScheduleFields, current: GoalSetting | null): string | null {
    if (!isGoalKind(fields.kind)) return "Choose Exam, Interview or Other.";
    if (!(GOAL_LEVELS as readonly unknown[]).includes(fields.level)) return "Choose how well prepared you want to be.";
    if (fields.subjects.length === 0) return "Choose at least one course.";
    const today = studyDayOf(this.clock());
    if (fields.dueDate !== null && fields.dueDate !== (current?.dueDate ?? null) && fields.dueDate <= today) return "That day is today or has passed, so there are no days left to plan. Pick a later one.";
    const without = readSubjects(this.o.db).find((s) => fields.subjects.includes(s.code) && this.blocked(s.code) !== null);
    return without === undefined ? null : `${without.name}: ${this.blocked(without.code)}`;
  }

  /** Why no schedule can be made for a course; null when one can. A course whose plan is not confirmed can have one, which waits. */
  private blocked(subject: string): string | null {
    return planned(this.o.db, subject) && skillSections(this.o.db, subject).sections.length === 0 ? "No idea of this course is at Apply, so it has no skill to practise." : null;
  }

  /** Makes a schedule from what the user says of it, and starts its first part: what it covers. */
  make(fields: ScheduleFields, scopes?: Record<string, SubjectScope>): ScheduleMade {
    const problem = this.fieldsProblem(fields, null);
    if (problem !== null) return { ok: false, reason: problem };
    const { db } = this.o;
    let goalId: number;
    try {
      goalId = addGoal(db, { name: fields.name, description: fields.description, kind: fields.kind, dueDate: fields.dueDate, level: fields.level, subjects: fields.subjects, scopes }, this.clock);
    } catch (e) {
      if (e instanceof GoalsRefused) return { ok: false, reason: e.message };
      throw e;
    }
    const color = this.newColor(studyDayOf(this.clock()));
    // What it covers is known already for an exam read from a course's own files: it goes straight to the user's look.
    db.prepare("INSERT INTO practice_schedules (goal_id, state, shown, made_at, color, sheet) VALUES (?, ?, 0, ?, ?, ?)").run(
      goalId, scopes === undefined ? "waiting" : "look", timestamp(this.clock()), color, fields.sheet === null ? null : JSON.stringify(fields.sheet),
    );
    logEvent(db, "schedule_made", { goalId, kind: fields.kind, level: fields.level, dated: fields.dueDate !== null, color }, this.clock);
    if (scopes === undefined) this.begin(goalId);
    else this.o.onChange();
    return { ok: true, goalId };
  }

  /**
   * Changes what the user said of a schedule. New words are read again for all its courses, and a course that is added is read for itself, so
   * ticks the user set by hand in the others stay. A plan that was made stays in use until the user has the new skills planned.
   */
  change(goalId: number, fields: ScheduleFields): ScheduleResult {
    const row = this.row(goalId);
    const goal = this.goal(goalId);
    if (row === null || goal === null) return { ok: false, reason: GONE };
    const problem = this.fieldsProblem(fields, goal);
    if (problem !== null) return { ok: false, reason: problem };
    const words = fields.description.trim() !== goal.description.trim() || JSON.stringify(fields.sheet) !== JSON.stringify(row.sheet);
    const added = fields.subjects.filter((s) => !goal.subjects.includes(s));
    try {
      updateGoal(this.o.db, goalId, { name: fields.name, description: fields.description, kind: fields.kind, dueDate: fields.dueDate, level: fields.level, subjects: fields.subjects }, this.clock);
    } catch (e) {
      if (e instanceof GoalsRefused) return { ok: false, reason: e.message };
      throw e;
    }
    this.patch(goalId, { sheet: fields.sheet === null ? null : JSON.stringify(fields.sheet), ...(fields.level === goal.level ? {} : { minutes: null }) });
    this.dropToday(goalId);
    if (words || row.state === "waiting") this.begin(goalId);
    else if (added.length > 0) this.begin(goalId, added);
    else this.o.onChange();
    return { ok: true };
  }

  /** The schedules whose day has passed and that the user has neither ended nor given a new day. */
  passed(): PassedSchedule[] {
    return passedSchedules(this.o.db, studyDayOf(this.clock()));
  }

  /** The schedules that wait for the user: one whose skills are to be looked at, and one that could not be planned. Read on every change, so nothing is worked out. */
  waiting(): ScheduleNotification[] {
    const today = studyDayOf(this.clock());
    const goals = readGoals(this.o.db);
    return this.rows().flatMap((r): ScheduleNotification[] => {
      const goal = goals.find((g) => g.id === r.goalId);
      if (goal === undefined || ended(goal, today) || (r.state !== "look" && r.state !== "failed")) return [];
      return [{ goalId: r.goalId, name: goal.name, kind: r.state, failure: r.state === "failed" ? r.failure : null }];
    });
  }

  /** A new day, from its notification once the old one has passed. The plan stays and is fitted to the days before it. */
  setDay(goalId: number, day: string): ScheduleResult {
    const row = this.row(goalId);
    const goal = this.goal(goalId);
    if (row === null || goal === null) return { ok: false, reason: GONE };
    return this.change(goalId, { name: goal.name, description: goal.description, kind: goal.kind, dueDate: day, level: goal.level, subjects: goal.subjects, sheet: row.sheet });
  }

  /** What the schedule covers in one of its courses, as the user ticked it. */
  setCovers(goalId: number, subject: string, scope: SubjectScope): ScheduleResult {
    const goal = this.goal(goalId);
    if (this.row(goalId) === null || goal === null || !goal.subjects.includes(subject)) return { ok: false, reason: GONE };
    const problem = scopeProblem(skillSections(this.o.db, subject).sections, scope);
    if (problem !== null) return { ok: false, reason: problem };
    saveCovers(this.o.db, goalId, subject, scope);
    this.dropToday(goalId);
    this.o.onChange();
    return { ok: true };
  }

  /** Reads the description again, after a read that failed. */
  readAgain(goalId: number): ScheduleResult {
    const row = this.row(goalId);
    if (row === null) return { ok: false, reason: GONE };
    if (row.state === "look") this.begin(goalId);
    return { ok: true };
  }

  /** Plans the skills as they are ticked now. A plan that was made stays shown until the new one is ready. */
  planNow(goalId: number): ScheduleResult {
    const row = this.row(goalId);
    const goal = this.goal(goalId);
    if (row === null || goal === null) return { ok: false, reason: GONE };
    if (row.state === "ladders" || row.state === "planning") return { ok: true };
    if (row.state === "waiting" || row.state === "reading") return { ok: false, reason: "What this schedule covers is not read yet." };
    if (ended(goal, studyDayOf(this.clock()))) return { ok: false, reason: `"${goal.name}" has no days left to plan.` };
    const blocked = this.planBlocked(this.coursesOf(goal));
    if (blocked !== null) return { ok: false, reason: blocked };
    // The first plan brings the schedule onto the lists; one planned again is shown or hidden as the user left it.
    if (row.plan === null) this.o.db.prepare("UPDATE practice_schedules SET shown = CASE WHEN goal_id = ? THEN 1 ELSE 0 END").run(goalId);
    this.patch(goalId, { state: "ladders", failure: null });
    this.startPlanning(goalId);
    return { ok: true };
  }

  /** Ends a schedule: it goes to the archive. Or brings back one the user ended before its day. */
  end(goalId: number, on: boolean): ScheduleResult {
    if (this.row(goalId) === null || this.goal(goalId) === null) return { ok: false, reason: GONE };
    if (on) finishGoal(this.o.db, goalId, this.clock);
    else bringBackGoal(this.o.db, goalId);
    logEvent(this.o.db, on ? "schedule_ended" : "schedule_brought_back", { goalId }, this.clock);
    this.o.onChange();
    return { ok: true };
  }

  // ---- The first part: what it covers ------------------------------------------------------------------------------------------

  private coversDeps(): CoversDeps {
    const { db, call, usage, sources } = this.o;
    return { db, clock: this.clock, ...(call === undefined ? {} : { call }), ...(usage === undefined ? {} : { usage }), ...(sources === undefined ? {} : { sources }) };
  }

  /** Starts the first part, for every course of the schedule or for `only` some. It waits while a course has no confirmed plan. */
  private begin(goalId: number, only?: readonly string[]): void {
    const goal = this.goal(goalId);
    const row = this.row(goalId);
    if (goal === null || row === null) return;
    const { db } = this.o;
    const deps = this.coversDeps();
    if (goal.subjects.some((s) => !planned(db, s))) this.patch(goalId, { state: "waiting" });
    else {
      const courses = (only ?? goal.subjects).filter((s) => this.blocked(s) === null);
      if (!hasWords(deps, goal, row.sheet)) {
        for (const s of courses) saveCovers(db, goalId, s, ALL_OF_IT);
        this.patch(goalId, { state: "look", covers_read: null });
      } else if (this.running.has(goalId)) this.after.add(goalId);
      else {
        this.patch(goalId, { state: "reading" });
        this.run(goalId, READING, async () => {
          const asked = { ...goal, subjects: courses };
          const { scopes, read } = this.o.fakeWaitMs === undefined ? await readCovers(deps, asked, row.sheet) : await fakeCovers(db, asked, this.o.fakeWaitMs);
          // The user may have removed it, or changed what they said, while it was read. Then the new words are read next.
          const now = this.goal(goalId);
          const nowRow = this.row(goalId);
          if (now === null || nowRow === null || nowRow.state !== "reading") return;
          if (this.after.has(goalId)) return;
          for (const [s, scope] of scopes) if (now.subjects.includes(s)) saveCovers(db, goalId, s, scope);
          this.patch(goalId, { state: "look", covers_read: JSON.stringify(read) });
          this.dropToday(goalId);
        });
      }
    }
    this.o.onChange();
  }

  /** Something to prepare for that was described where a course is made: it gets its schedule, which waits for the course's plan. */
  adopt(): void {
    const { db } = this.o;
    const today = studyDayOf(this.clock());
    for (const goal of readGoals(db)) {
      if (goal.done || this.row(goal.id) !== null) continue;
      db.prepare("INSERT INTO practice_schedules (goal_id, state, shown, made_at, color) VALUES (?, 'waiting', 0, ?, ?)").run(goal.id, timestamp(this.clock()), this.newColor(today));
      // One whose skills are ticked already has nothing to read.
      if ([...goal.scopes.values()].some((s) => s.kind === "part")) this.patch(goal.id, { state: "look" });
      else this.begin(goal.id);
    }
  }

  /** A course's plan was confirmed: a schedule that waited for it goes on. */
  coursesChanged(): void {
    for (const r of this.rows()) if (r.state === "waiting" && (this.goal(r.goalId)?.subjects ?? []).every((s) => planned(this.o.db, s))) this.begin(r.goalId);
  }

  /** What the schedule covers in each of its courses, with the course's skills to tick. */
  private coursesOf(goal: GoalSetting): ScheduleCourse[] {
    const names = new Map(readSubjects(this.o.db).map((s) => [s.code, s.name]));
    const practised = new Set(allEntries(this.o.db).flatMap((e) => e.courses.map((c) => c.subject)));
    return goal.subjects.map((code) => ({
      code,
      name: names.get(code) ?? code,
      sections: planned(this.o.db, code) ? skillSections(this.o.db, code).sections : [],
      scope: goal.scopes.get(code) ?? ALL_OF_IT,
      practice: practised.has(code),
    }));
  }

  /** Why the skills cannot be planned yet, in plain words; null when they can. */
  private planBlocked(courses: readonly ScheduleCourse[]): string | null {
    const ticked = courses.filter((c) => coveredKeysOf(c.sections, c.scope).size > 0);
    if (ticked.length === 0) return "Tick at least one skill.";
    const without = ticked.filter((c) => !c.practice).map((c) => c.name);
    if (without.length > 0) return `Set up Practice for ${without.join(" and ")} first.`;
    return null;
  }

  // ---- The plan's settings ---------------------------------------------------------------------------------------------------

  /** Changes how well prepared the user wants to be (the goal's level too); the minutes go back to the level's recommendation. */
  setLevel(goalId: number, level: GoalLevel): ScheduleResult {
    if (this.row(goalId) === null || this.goal(goalId) === null) return { ok: false, reason: GONE };
    if (!(GOAL_LEVELS as readonly unknown[]).includes(level)) return { ok: false, reason: "Choose how well prepared you want to be." };
    updateGoal(this.o.db, goalId, { level }, this.clock);
    this.patch(goalId, { minutes: null });
    this.dropToday(goalId);
    this.o.onChange();
    return { ok: true };
  }

  /** The user's own minutes a day; null goes back to the recommendation. */
  setMinutes(goalId: number, minutes: number | null): ScheduleResult {
    if (this.row(goalId) === null) return { ok: false, reason: GONE };
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < SCHEDULE_MINUTES_MIN || minutes > SCHEDULE_MINUTES_MAX))
      return { ok: false, reason: `Type a whole number of minutes from ${SCHEDULE_MINUTES_MIN} to ${SCHEDULE_MINUTES_MAX}.` };
    this.patch(goalId, { minutes });
    this.dropToday(goalId);
    this.o.onChange();
    return { ok: true };
  }

  /** A colour for a new schedule, at random: one that no current schedule has, while there is one. */
  private newColor(today: string): ScheduleColor {
    const goals = readGoals(this.o.db);
    const used = new Set(
      this.rows()
        .filter((r) => {
          const goal = goals.find((g) => g.id === r.goalId);
          return goal !== undefined && !ended(goal, today);
        })
        .map((r) => r.color),
    );
    const free = SCHEDULE_COLORS.filter((c) => !used.has(c));
    const pool = free.length > 0 ? free : SCHEDULE_COLORS;
    const pick = Math.floor((this.o.random ?? Math.random)() * pool.length);
    return pool[Math.min(pick, pool.length - 1)] as ScheduleColor;
  }

  /** The schedule's colour, chosen on its page. */
  setColor(goalId: number, color: ScheduleColor): ScheduleResult {
    if (this.row(goalId) === null) return { ok: false, reason: GONE };
    if (!(SCHEDULE_COLORS as readonly string[]).includes(color)) return { ok: false, reason: "Choose one of the colours." };
    this.patch(goalId, { color });
    this.o.onChange();
    return { ok: true };
  }

  /** Shows one schedule on the Practice page, or none. A schedule whose day has come is in the archive, and is not shown. */
  show(goalId: number | null): ScheduleResult {
    if (goalId !== null && this.row(goalId) === null) return { ok: false, reason: GONE };
    const goal = goalId === null ? null : this.goal(goalId);
    if (goal !== null && ended(goal, studyDayOf(this.clock()))) return { ok: false, reason: `"${goal.name}" has ended, so its schedule is in the archive.` };
    this.o.db.prepare("UPDATE practice_schedules SET shown = CASE WHEN goal_id = ? THEN 1 ELSE 0 END").run(goalId ?? -1);
    this.o.onChange();
    return { ok: true };
  }

  /** Removes a schedule for good, with what it was for. The skills and what the user did on them stay. */
  remove(goalId: number): ScheduleResult {
    if (this.goal(goalId) === null) return { ok: false, reason: GONE };
    removeGoal(this.o.db, goalId);
    logEvent(this.o.db, "schedule_removed", { goalId }, this.clock);
    this.o.onChange();
    return { ok: true };
  }

  // ---- Planning ---------------------------------------------------------------------------------------------------

  /** Asks the Practice planner for the goal's missing ladders, then goes on to the call once none is still being planned. */
  private startPlanning(goalId: number): void {
    const goal = this.goal(goalId);
    if (goal === null) return;
    const asked = new Set<string>();
    this.asking.add(goalId);
    try {
      for (const e of this.entriesOf(goal)) {
        if (e.subject === null || e.section === null || rungsOf(this.o.db, e.id).length >= (e.target ?? 1)) continue;
        const id = courseKey(e.subject, e.section);
        if (asked.has(id)) continue;
        asked.add(id);
        const run = sectionRun(this.o.db, e.subject, e.section);
        if (run === null || (run.status !== "waiting" && run.status !== "planning")) this.o.planSection(e.subject, e.section);
      }
    } finally {
      this.asking.delete(goalId);
    }
    this.o.onChange();
    this.check(goalId);
  }

  /** The Practice planner changed something: a schedule waiting for its ladders may go on. */
  laddersChanged(): void {
    for (const r of this.rows()) if (r.state === "ladders") this.check(r.goalId);
  }

  private check(goalId: number): void {
    if (this.stopped || this.running.has(goalId) || this.asking.has(goalId)) return;
    const row = this.row(goalId);
    const goal = this.goal(goalId);
    if (row === null || goal === null || row.state !== "ladders") return;
    if (this.sectionsWaiting(this.entriesOf(goal)).length > 0) return;
    this.patch(goalId, { state: "planning" });
    this.o.onChange();
    this.run(goalId, PLANNING, () => this.plan(goalId));
  }

  /** Runs one call of a schedule. A program error is shown on the schedule with a way to try again; the app goes on. */
  private run(goalId: number, what: string, work: () => Promise<void>): void {
    this.running.add(goalId);
    const job = work()
      .catch((e: unknown) => {
        const reason = e instanceof Error ? e.message : String(e);
        const problem = programErrorText(e, what);
        if (this.row(goalId) !== null)
          this.patch(goalId, what === READING ? { state: "look", covers_read: JSON.stringify({ ...NOTHING_READ, problem }) } : { state: "failed", failure: problem });
        logEvent(this.o.db, "schedule_failed", { goalId, error: reason }, this.clock);
      })
      .finally(() => {
        this.running.delete(goalId);
        this.pending.delete(job);
        if (this.after.delete(goalId) && !this.stopped) this.begin(goalId);
        this.o.onChange();
      });
    this.pending.add(job);
  }

  /** The scheduler's input for a goal: its entries that have ladders, each with where the user stands. */
  private input(goal: GoalSetting, entries: readonly PracticeWork[]): SchedulerInput {
    const db = this.o.db;
    const today = studyDayOf(this.clock());
    const learner = learnerContext(db);
    const names = new Map((learner?.subjects ?? []).map((s) => [s.code, s.name]));
    const preparation = preparationFor(db, goal, today);
    const siteName = siteNames(db);
    const ideas = new Map<string, string>();
    // Studied before: a skill by its concept's tick; a capstone, which has no concept of its own, by its section's mark.
    const studiedConcepts = new Map<string, Set<string>>();
    const studiedSections = new Map<string, Set<string>>();
    for (const code of goal.subjects) {
      for (const c of conceptRows(db, code)) ideas.set(courseKey(code, c.key), c.entry.idea);
      studiedConcepts.set(code, studiedConceptKeys(db, code));
      studiedSections.set(code, studiedSectionTitles(db, code));
    }
    const withLadders = entries.filter((e) => rungsOf(db, e.id).length > 0);
    const needsOf = capstoneNeeds(db, allEntries(db));
    const planned = new Set(withLadders.map((e) => e.id));
    const out: SchedulerEntry[] = withLadders.map((e) => {
      const before = preparation(e);
      const supplier = before?.kind === "lesson" ? before.subject : before?.topic.subject;
      const course = e.courses.find((c) => supplier === undefined ? covered(goal, c) : c.subject === supplier) ?? e;
      const subject = course.subject as string;
      const rungs = rungsOf(db, e.id).slice(0, e.target ?? undefined);
      const attempts = attemptsOf(db, e.id);
      return {
        entryId: e.id,
        kind: e.kind === "capstone" ? "capstone" : "skill",
        subjectName: courseNames(e, names),
        section: course.section ?? "",
        title: e.title,
        idea: course.conceptKey === null ? "" : (ideas.get(courseKey(subject, course.conceptKey)) ?? ""),
        needs: needsOf({ subject, needs: e.needs }).map((n) => ({ key: n.key, title: n.title, entryId: n.skill !== null && planned.has(n.skill.id) ? n.skill.id : null, target: n.skill?.target ?? null, mastered: n.met })),
        studiedBefore: course.conceptKey !== null ? (studiedConcepts.get(subject)?.has(course.conceptKey) ?? false) : e.section !== null && (studiedSections.get(subject)?.has(e.section) ?? false),
        lesson: before?.kind === "lesson" ? before : null,
        ...(before?.kind === "class" ? { classDay: before.topic.day } : {}),
        phase: reached(e) ? "mastered" : e.phase,
        rung: Math.min(e.rung, rungs.length),
        rungs: rungs.map((r) => {
          const first = r.items[0];
          const what = first === undefined ? "" : (first.origin === "written" ? (first.like ?? "") : (first.name ?? first.bank ?? "")).trim();
          return {
            number: r.number,
            kind: r.kind,
            items: r.items.length,
            where: first === undefined ? "in the app" : whereText(first.workspace, first.url, siteName(subject)),
            first: [what, first === undefined ? "" : `Insight: ${first.insight}`].filter((x) => x !== "").join(" "),
          };
        }),
        passes: attempts.filter((a) => a.countedAs === "pass" || a.countedAs === "assisted").length,
        misses: attempts.filter((a) => a.countedAs === "miss").length,
      };
    });
    return {
      goal: { name: goal.name, description: goal.description, kind: KIND_PRESETS[goal.kind].label, level: goal.level },
      aboutMe: learner?.aboutMe ?? "",
      files: goal.subjects.flatMap((code) => fileSourcesOf(db, code).filter((f) => f.ticked).map((f) => f.fileName)),
      entries: out,
    };
  }

  private async plan(goalId: number): Promise<void> {
    const db = this.o.db;
    const goal = this.goal(goalId);
    if (goal === null) return;
    const entries = this.entriesOf(goal);
    const input = this.input(goal, entries);
    if (input.entries.length === 0) {
      this.patch(goalId, { state: "failed", failure: `None of the skills "${goal.name}" covers has a Practice ladder yet, so there is nothing to schedule. Plan their ladders on the course's Practice page first.` });
      return;
    }
    const callDeps: CallDeps = { ...this.o.call, db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) };
    let answer: ScheduleAnswer;
    let callId: number | null = null;
    if (this.o.fakeWaitMs !== undefined) {
      await new Promise((resolve) => setTimeout(resolve, this.o.fakeWaitMs));
      answer = fakeScheduleAnswer(input.entries);
    } else {
      const result = await runScheduleCall({ call: callDeps }, input);
      if (this.row(goalId) === null) return;
      if (!result.ok) {
        this.patch(goalId, { state: "failed", failure: failureText(result, PLANNING), call_id: result.callId });
        logEvent(db, "schedule_failed", { goalId, outcome: result.outcome, callId: result.callId }, this.clock);
        return;
      }
      answer = result.value;
      callId = result.callId;
    }
    if (this.row(goalId) === null) return;
    const plan: StoredPlan = { summary: answer.summary.trim(), topics: answer.topics };
    this.patch(goalId, { state: "ready", failure: null, plan: JSON.stringify(plan), entries_key: this.entriesKey(entries), call_id: callId, planned_at: timestamp(this.clock()) });
    this.dropToday(goalId);
    logEvent(db, "schedule_planned", { goalId, entries: plan.topics.length, callId }, this.clock);
  }

  // ---- The view ------------------------------------------------------------------------------------------------------

  /** The plan's entries at a level, with where the user stands on each now. Entries the plan names that are gone are left out. */
  private fitEntries(plan: StoredPlan, goal: GoalSetting, today: string, entries: readonly PracticeWork[]): PlannedEntry[] {
    const db = this.o.db;
    const names = new Map((learnerContext(db)?.subjects ?? []).map((s) => [s.code, s.name]));
    const preparation = preparationFor(db, goal, today);
    const byId = new Map(entries.map((e) => [e.id, e]));
    const byKey = workByKey(entries);
    const byWork = new Map<number, PlannedEntry>();
    for (const t of plan.topics) {
      const e = byId.get(t.entry);
      if (e === undefined || e.subject === null) continue;
      const rungCount = Math.min(e.target ?? Infinity, topRung(rungsOf(db, e.id)));
      if (rungCount === 0) continue;
      const before = preparation(e);
      const wait = before?.kind === "class" ? before.topic : null;
      // The scheduler puts each capstone after its skills. Those skills can now move
      // to later days while other, independent work goes ahead.
      const needs = e.needs.flatMap((key) => {
        const skill = byKey(e.subject, key);
        return skill && !reached(skill) ? [skill.id] : [];
      });
      const availableFrom = wait ? dayNumber(wait.day) - dayNumber(today) : Math.max(0, ...needs.map((id) => byWork.get(id)?.availableFrom ?? 0));
      byWork.set(e.id, {
        entryId: e.id,
        kind: e.kind === "capstone" ? "capstone" : "skill",
        title: e.title,
        subjectName: courseNames(e, names),
        section: e.section ?? "",
        why: t.why,
        rungCount,
        at: e.phase === "mastered" ? rungCount + 1 : e.rung,
        target: Math.min(t[goal.level], rungCount),
        targets: { good: Math.min(t.good, rungCount), strong: Math.min(t.strong, rungCount), amazing: Math.min(t.amazing, rungCount) },
        rungMinutes: t.rungMinutes,
        lesson: before?.kind === "lesson" ? { noteId: before.noteId, depth: before.depth, subject: before.subject, minutes: t.lessonMinutes ?? LESSON_MINUTES_FALLBACK } : null,
        wait,
        availableFrom,
        needs,
      });
    }
    return [...byWork.values()];
  }

  /**
   * Today's list and minutes as they were first shown. A change to the plan, goal or class dates
   * refits today. Ordinary progress leaves the list and its recommended minutes in place.
   */
  private keptToday(goalId: number, today: string, basis: string): KeptDay | null {
    const r = this.o.db.prepare("SELECT topics FROM practice_schedule_days WHERE goal_id = ? AND day = ?").get(goalId, today) as { topics: string } | undefined;
    if (r === undefined) return null;
    const kept = JSON.parse(r.topics) as KeptDay;
    return kept.basis === basis ? kept : null;
  }

  private keepToday(goalId: number, today: string, kept: KeptDay): void {
    this.o.db.prepare("DELETE FROM practice_schedule_days WHERE goal_id = ? AND day < ?").run(goalId, today);
    const row: KeptDay = { ...kept, topics: kept.topics.map((t) => ({ ...t, done: false })) };
    this.o.db.prepare("INSERT OR REPLACE INTO practice_schedule_days (goal_id, day, topics) VALUES (?, ?, ?)").run(goalId, today, JSON.stringify(row));
  }

  /** Lines on the goal's entries the schedule cannot plan: those whose sections have no ladders. */
  private leftOut(entries: readonly EntryRow[]): string[] {
    const bySection = new Map<string, { section: string; count: number; note: string | null }>();
    for (const e of entries) {
      if (e.subject === null || rungsOf(this.o.db, e.id).length >= (e.target ?? 1)) continue;
      const id = courseKey(e.subject, e.section ?? "");
      const run = sectionRun(this.o.db, e.subject, e.section ?? "");
      const g = bySection.get(id) ?? { section: e.section ?? "", count: 0, note: run?.status === "failed" ? run.note : null };
      g.count += 1;
      bySection.set(id, g);
    }
    return [...bySection.values()].map(
      (g) => `"${g.section}" has no Practice ladders yet, so its ${g.count === 1 ? "entry is" : `${g.count} entries are`} left out.${g.note === null ? "" : ` ${g.note}`} Once they are planned, press Plan again.`,
    );
  }

  private viewOf(row: ScheduleRow, goal: GoalSetting, today: string): PracticeScheduleView {
    const entries = this.entriesOf(goal);
    const days = goal.dueDate === null ? [] : studyDaysBefore(today, goal.dueDate);
    const courses = this.coursesOf(goal);
    const base: PracticeScheduleView = {
      goalId: goal.id,
      goalName: goal.name,
      dueDate: goal.dueDate ?? "",
      kind: goal.kind,
      description: goal.description,
      sheet: row.sheet,
      courses,
      skillCount: courses.reduce((n, c) => n + coveredKeysOf(c.sections, c.scope).size, 0),
      read: row.read,
      waitingCourses: row.state === "waiting" ? courses.filter((c) => !planned(this.o.db, c.code)).map(({ code, name }) => ({ code, name })) : [],
      planBlocked: this.planBlocked(courses),
      color: row.color,
      state: row.state,
      waitingSections: row.state === "ladders" ? this.sectionsWaiting(entries).map((s) => s.section) : [],
      failure: row.state === "failed" ? row.failure : null,
      replanning: (row.state === "ladders" || row.state === "planning") && row.plan !== null,
      level: goal.level,
      recommended: null,
      unreachable: [],
      waitingForClass: [],
      minutesPerDay: row.minutes,
      minutesChanged: row.minutes !== null,
      summary: row.plan?.summary ?? "",
      days: [],
      order: [],
      todayDone: false,
      todayProgress: null,
      next: null,
      wontFit: [],
      leftOut: [],
      stale: false,
      shown: row.shown,
      entryIds: [],
    };
    if (row.plan === null) return base;
    const plan = row.plan;
    const fit = this.fitEntries(plan, goal, today, entries);
    const current = new Map(fit.map((e) => [e.entryId, e]));
    const waitingForClass = fit.flatMap((e) => (e.wait && e.at <= e.target ? [{ entryId: e.entryId, title: e.title, topic: e.wait }] : []));
    const leftOut = row.state === "ladders" ? [] : this.leftOut(entries);
    const stale = row.state === "ready" && row.entriesKey !== this.entriesKey(entries);
    const entryIds = fit.map((e) => e.entryId);
    if (goal.dueDate === null) {
      // No day to be ready by: everything still to do, in order, and the first of it is next.
      const order = fitDays(fit, [today], Number.POSITIVE_INFINITY, null).days[0]?.topics ?? [];
      return { ...base, order, next: order[0] === undefined ? null : nextOf(order[0], order[0].fromRung), waitingForClass, leftOut, stale, entryIds };
    }
    // A class moving or starting early can change today's work and all three recommendations.
    // Passing a rung or taking the scheduled lesson still just ticks off today's list.
    const basis = JSON.stringify([goal.level, row.minutes, goal.dueDate, fit.map((e) => [e.entryId, e.availableFrom, e.target])]);
    const lessons = [...new Set(fit.flatMap(({ lesson }) => lesson ? [JSON.stringify([lesson.noteId, lesson.subject, lesson.depth])] : []))];
    let kept = days.length === 0 ? null : this.keptToday(goal.id, today, basis);
    if (kept) {
      const planned = new Set(kept.lessons);
      if (lessons.some((key) => !planned.has(key))) kept = null;
      else for (const topic of kept.topics) topic.subjectName = current.get(topic.entryId)!.subjectName;
    }
    if (kept === null) {
      const costs = recommendations(fit, days.length);
      const fresh = fitDays(fit, days, row.minutes ?? costs.recommended[goal.level], null);
      kept = { basis, lessons, ...costs, topics: fresh.days[0]?.topics ?? [] };
      if (days.length > 0) this.keepToday(goal.id, today, kept);
    }
    const recommended = kept.recommended;
    const minutesPerDay = row.minutes ?? recommended[goal.level];
    const fitted = fitDays(fit, days, minutesPerDay, days.length === 0 ? null : kept.topics);
    const todayTopics = fitted.days[0]?.topics ?? [];
    const todayDone = todayTopics.length > 0 && todayTopics.every((t) => t.done);
    const todayMinutes = todayTopics.reduce((sum, t) => sum + t.minutes, 0);
    const todayProgress =
      fitted.days[0]?.day !== today || todayMinutes === 0
        ? null
        : { minutesDone: todayDone ? todayMinutes : minutesDone(todayTopics, current), minutes: todayMinutes };
    const nextTopic = todayTopics.find((t) => !t.done) ?? fitted.days.slice(1).flatMap((d) => d.topics).find((t) => !current.get(t.entryId)?.availableFrom);
    const next = nextTopic === undefined ? null : nextOf(nextTopic, nextTopic.toRung);
    return {
      ...base,
      recommended,
      unreachable: kept.unreachable,
      waitingForClass,
      minutesPerDay,
      days: fitted.days,
      todayDone,
      todayProgress,
      next,
      wontFit: wontFitLines(fitted.left),
      leftOut,
      stale,
      entryIds,
    };
  }

  /** A schedule in the archive: how many of the plan's entries reached the rung the goal's level asked for. */
  private archivedOf(row: ScheduleRow, goal: GoalSetting, today: string): ArchivedSchedule {
    const asked = row.plan === null ? [] : this.fitEntries(row.plan, goal, today, this.entriesOf(goal)).filter((e) => e.target > 0);
    return {
      goalId: goal.id,
      goalName: goal.name,
      dueDate: goal.dueDate ?? "",
      color: row.color,
      level: goal.level,
      canBringBack: goal.done && (goal.dueDate === null || goal.dueDate > today),
      reached: asked.filter((e) => e.lesson === null && e.at > e.target).length,
      total: asked.length,
    };
  }

  /** The courses a schedule can be for, each with its files for the one that says what an exam covers. */
  private courseChoices(): ScheduleCourseChoice[] {
    return readSubjects(this.o.db).map((s) => ({
      code: s.code,
      name: s.name,
      files: (this.o.sources?.forSubject(s.code) ?? []).filter((f) => f.kind === "yours").map((f) => ({ id: f.id, name: f.fileName ?? f.title })),
      blocked: this.blocked(s.code),
    }));
  }

  view(): PracticeSchedulesView {
    const today = studyDayOf(this.clock());
    const goals = readGoals(this.o.db);
    const rows = this.rows();
    const schedules: PracticeScheduleView[] = [];
    const archived: ArchivedSchedule[] = [];
    let shownGoalId: number | null = null;
    for (const r of rows) {
      const goal = goals.find((g) => g.id === r.goalId);
      if (goal === undefined) continue;
      if (ended(goal, today)) {
        archived.push(this.archivedOf(r, goal, today));
        continue;
      }
      schedules.push(this.viewOf(r, goal, today));
      if (r.shown) shownGoalId = r.goalId;
    }
    archived.sort((a, b) => b.dueDate.localeCompare(a.dueDate) || a.goalName.localeCompare(b.goalName));
    return { today, schedules, archived, courses: this.courseChoices(), shownGoalId };
  }

  // ---- The app's start and end ---------------------------------------------------------------------------------------

  /** A schedule that was being planned when the app last closed is shown as stopped, with Plan again. */
  start(): void {
    for (const r of this.rows()) {
      if (r.state === "planning" || r.state === "ladders")
        this.patch(r.goalId, { state: "failed", failure: "The app was closed while this schedule was being planned, so it stopped." });
      else if (r.state === "reading") this.patch(r.goalId, { state: "look", covers_read: JSON.stringify({ ...NOTHING_READ, problem: "The app was closed while it read what this schedule covers." }) });
    }
    this.coursesChanged();
  }

  stop(): void {
    this.stopped = true;
  }

  /** Waits for the calls under way (tests). */
  async settle(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }
}

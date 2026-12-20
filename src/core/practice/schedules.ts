// Practice schedules (M29.7): one for a goal with a date, made on the Practice page. Making one goes in two steps. First the goal's
// sections that have no Practice ladders yet are planned by the Practice planner (the scheduler needs each ladder's rungs); then the
// practice scheduler (schedule-call.ts) orders the goal's entries and sets the rung each should reach at each level. The days are not
// stored: they are fitted by code (schedule-fit.ts) each time the page asks, from where the user stands now, so a new study day is
// planned again from what they did. Today's list is kept as it was first shown, so it does not shift under the user during the day.
//
// The level is the goal's own (Good, Strong, Amazing): picking one here changes the goal's level, as the Goals page would. The minutes a
// day follow the level's recommendation (the fewest minutes that fit everything before the date) until the user sets their own.
//
// Each schedule has a colour (picked at random when it is made, changed on its page). Once the goal's day comes, no study days are
// left: the schedule leaves the Practice page by itself and is listed in the archive, with how far it got.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { classCourses, learnerContext } from "../learner.ts";
import { studiedConceptKeys, studiedSectionTitles } from "../librarian/studied.ts";
import { conceptRows } from "../librarian/state.ts";
import { goalCovers, readGoals, type GoalSetting } from "../review/inputs.ts";
import { updateGoal } from "../review/goals.ts";
import { studyDayOf } from "../study-day.ts";
import { LESSON_MINUTES } from "../../shared/courses.ts";
import { KIND_PRESETS } from "../../shared/goals.ts";
import {
  SCHEDULE_COLORS,
  SCHEDULE_MINUTES_MAX,
  SCHEDULE_MINUTES_MIN,
  type ArchivedSchedule,
  type PracticeScheduleView,
  type PracticeSchedulesView,
  type ScheduleNext,
  type ScheduleColor,
  type ScheduleResult,
  type ScheduleState,
  type ScheduleTopic,
} from "../../shared/practice-schedule.ts";
import { GOAL_LEVELS, type GoalLevel } from "../../shared/review.ts";
import { failureText } from "./failure.ts";
import { fileSourcesOf } from "./files-store.ts";
import { entryConceptKeys } from "./goal-scope.ts";
import { attemptsOf } from "./items.ts";
import { topRung } from "./ladder.ts";
import { whereText, siteNames } from "./lists.ts";
import { fakeScheduleAnswer, runScheduleCall, type ScheduleAnswer, type SchedulerEntry, type SchedulerInput } from "./schedule-call.ts";
import { fewestMinutes, fitDays, minutesDone, studyDaysBefore, unitsOf, wontFitLines, type FitEntry } from "./schedule-fit.ts";
import { allEntries, courseNames, rungsOf, sectionRun, skillOpening, workByKey, type EntryRow, type PracticeWork } from "./store.ts";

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
});

/** A schedule whose goal's day has come (or that lost its date): it has no study days left, so it belongs in the archive. */
const ended = (goal: GoalSetting, today: string): boolean => goal.dueDate === null || goal.dueDate <= today;

const sectionId = (subject: string, section: string): string => `${subject}\u0000${section}`;

const covered = (goal: GoalSetting, course: EntryRow): boolean => course.subject !== null && goalCovers(goal, course.subject, entryConceptKeys(course));

function needsLesson(e: PracticeWork, opening: ReturnType<typeof skillOpening>, inClass: ReadonlySet<string>): boolean {
  return e.kind === "skill" && e.phase === "new" && e.courses.every((c) => c.noteId !== null && c.subject !== null && !inClass.has(c.subject) && opening(c.subject, c.noteId) === null);
}

/** Today's list as it was first shown, with the numbers it was fitted at. */
interface KeptDay {
  basis: string;
  recommended: Record<GoalLevel, number>;
  topics: ScheduleTopic[];
}

export class PracticeSchedules {
  private readonly clock: Clock;
  private stopped = false;
  private readonly running = new Set<number>();
  /** Goals whose sections are being asked for now: the planner's change message must not start the call before every section was asked. */
  private readonly asking = new Set<number>();
  private readonly pending = new Set<Promise<void>>();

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
    return allEntries(this.o.db).filter((e) => e.courses.some((c) => covered(goal, c)));
  }

  /** How many sections of the goal's entries have an entry with no ladder: the sections a schedule for it plans first. */
  private sectionsToPlan(goal: GoalSetting): number {
    return new Set(this.entriesOf(goal).flatMap((e) => (e.subject === null || e.section === null || rungsOf(this.o.db, e.id).length > 0 ? [] : [sectionId(e.subject, e.section)]))).size;
  }

  /** The entries and the sizes of their ladders, to tell when a plan no longer matches the goal. */
  private entriesKey(entries: readonly EntryRow[]): string {
    return entries
      .map((e) => `${e.id}:${topRung(rungsOf(this.o.db, e.id))}`)
      .sort()
      .join(",");
  }

  /** The goal's sections whose missing ladders the Practice planner is planning or will plan next. */
  private sectionsWaiting(entries: readonly EntryRow[]): { subject: string; section: string }[] {
    const seen = new Set<string>();
    const out: { subject: string; section: string }[] = [];
    for (const e of entries) {
      if (e.subject === null || e.section === null || rungsOf(this.o.db, e.id).length > 0) continue;
      const id = sectionId(e.subject, e.section);
      if (seen.has(id)) continue;
      seen.add(id);
      const run = sectionRun(this.o.db, e.subject, e.section);
      if (run !== null && (run.status === "waiting" || run.status === "planning")) out.push({ subject: e.subject, section: e.section });
    }
    return out;
  }

  // ---- What the window asks ---------------------------------------------------------------------------------

  /** Makes a goal's schedule at a level, which becomes the goal's level, and shows it. */
  make(goalId: number, level: GoalLevel): ScheduleResult {
    const goal = this.goal(goalId);
    const today = studyDayOf(this.clock());
    if (goal === null || goal.done) return { ok: false, reason: "That goal is not there any more." };
    if (goal.dueDate === null) return { ok: false, reason: `"${goal.name}" has no date, so there are no days to plan. Give it a date on the Goals page first.` };
    if (goal.dueDate <= today) return { ok: false, reason: `"${goal.name}" is today or has passed, so there are no days left to plan.` };
    if (this.row(goalId) !== null) return { ok: false, reason: `"${goal.name}" already has a schedule.` };
    if (!(GOAL_LEVELS as readonly unknown[]).includes(level)) return { ok: false, reason: "Choose how well prepared you want to be." };
    if (this.entriesOf(goal).length === 0)
      return { ok: false, reason: `"${goal.name}" covers no skills that Practice has. Set up Practice for its course first, in the Library.` };
    if (goal.level !== level) updateGoal(this.o.db, goalId, { level }, this.clock);
    const color = this.newColor(today);
    this.o.db.prepare("UPDATE practice_schedules SET shown = 0").run();
    this.o.db.prepare("INSERT INTO practice_schedules (goal_id, state, shown, made_at, color) VALUES (?, 'ladders', 1, ?, ?)").run(goalId, timestamp(this.clock()), color);
    logEvent(this.o.db, "schedule_made", { goalId, level, color }, this.clock);
    this.startPlanning(goalId);
    return { ok: true };
  }

  /** Makes the plan again from the goal as it is now; the old plan stays shown until the new one is ready. */
  planAgain(goalId: number): ScheduleResult {
    const row = this.row(goalId);
    const goal = this.goal(goalId);
    if (row === null || goal === null) return { ok: false, reason: "That schedule is not there any more." };
    if (row.state === "ladders" || row.state === "planning") return { ok: true };
    if (goal.dueDate === null || goal.dueDate <= studyDayOf(this.clock())) return { ok: false, reason: `"${goal.name}" has no days left to plan.` };
    this.patch(goalId, { state: "ladders", failure: null });
    this.startPlanning(goalId);
    return { ok: true };
  }

  /** Changes how well prepared the user wants to be (the goal's level too); the minutes go back to the level's recommendation. */
  setLevel(goalId: number, level: GoalLevel): ScheduleResult {
    if (this.row(goalId) === null || this.goal(goalId) === null) return { ok: false, reason: "That schedule is not there any more." };
    if (!(GOAL_LEVELS as readonly unknown[]).includes(level)) return { ok: false, reason: "Choose how well prepared you want to be." };
    updateGoal(this.o.db, goalId, { level }, this.clock);
    this.patch(goalId, { minutes: null });
    this.dropToday(goalId);
    this.o.onChange();
    return { ok: true };
  }

  /** The user's own minutes a day; null goes back to the recommendation. */
  setMinutes(goalId: number, minutes: number | null): ScheduleResult {
    if (this.row(goalId) === null) return { ok: false, reason: "That schedule is not there any more." };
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
    if (this.row(goalId) === null) return { ok: false, reason: "That schedule is not there any more." };
    if (!(SCHEDULE_COLORS as readonly string[]).includes(color)) return { ok: false, reason: "Choose one of the colours." };
    this.patch(goalId, { color });
    this.o.onChange();
    return { ok: true };
  }

  /** Shows one schedule on the Practice page, or none. A schedule whose day has come is in the archive, and is not shown. */
  show(goalId: number | null): ScheduleResult {
    if (goalId !== null && this.row(goalId) === null) return { ok: false, reason: "That schedule is not there any more." };
    const goal = goalId === null ? null : this.goal(goalId);
    if (goal !== null && ended(goal, studyDayOf(this.clock()))) return { ok: false, reason: `The day of "${goal.name}" has come, so its schedule is in the archive.` };
    this.o.db.prepare("UPDATE practice_schedules SET shown = CASE WHEN goal_id = ? THEN 1 ELSE 0 END").run(goalId ?? -1);
    this.o.onChange();
    return { ok: true };
  }

  remove(goalId: number): ScheduleResult {
    this.o.db.prepare("DELETE FROM practice_schedules WHERE goal_id = ?").run(goalId);
    this.dropToday(goalId);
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
        if (e.subject === null || e.section === null || rungsOf(this.o.db, e.id).length > 0) continue;
        const id = sectionId(e.subject, e.section);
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
    this.running.add(goalId);
    const job = this.plan(goalId)
      .catch((e: unknown) => {
        // A program error is shown on the schedule with a way to try again; the app goes on.
        const reason = e instanceof Error ? e.message : String(e);
        if (this.row(goalId) !== null) this.patch(goalId, { state: "failed", failure: `The practice scheduler stopped by a program error: ${reason}. Press Plan again.` });
        logEvent(this.o.db, "schedule_failed", { goalId, error: reason }, this.clock);
      })
      .finally(() => {
        this.running.delete(goalId);
        this.pending.delete(job);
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
    const opening = skillOpening(db);
    const inClass = classCourses(db);
    const siteName = siteNames(db);
    const ideas = new Map<string, string>();
    // Studied before: a skill by its concept's tick; a capstone, which has no concept of its own, by its section's mark.
    const studiedConcepts = new Map<string, Set<string>>();
    const studiedSections = new Map<string, Set<string>>();
    for (const code of goal.subjects) {
      for (const c of conceptRows(db, code)) ideas.set(`${code}\u0000${c.key}`, c.entry.idea);
      studiedConcepts.set(code, studiedConceptKeys(db, code));
      studiedSections.set(code, studiedSectionTitles(db, code));
    }
    const withLadders = entries.filter((e) => rungsOf(db, e.id).length > 0);
    const byKey = workByKey(allEntries(db));
    const planned = new Set(withLadders.map((e) => e.id));
    const out: SchedulerEntry[] = withLadders.map((e) => {
      const course = e.courses.find((c) => covered(goal, c)) ?? e;
      const subject = course.subject as string;
      const rungs = rungsOf(db, e.id);
      const attempts = attemptsOf(db, e.id);
      return {
        entryId: e.id,
        kind: e.kind === "capstone" ? "capstone" : "skill",
        subjectName: courseNames(e, names),
        section: course.section ?? "",
        title: e.title,
        idea: course.conceptKey === null ? "" : (ideas.get(`${subject}\u0000${course.conceptKey}`) ?? ""),
        needs: e.needs.map((key) => {
          const need = byKey(subject, key);
          return { key, title: need?.title ?? key, entryId: need && planned.has(need.id) ? need.id : null, mastered: need?.phase === "mastered" };
        }),
        studiedBefore: course.conceptKey !== null ? (studiedConcepts.get(subject)?.has(course.conceptKey) ?? false) : e.section !== null && (studiedSections.get(subject)?.has(e.section) ?? false),
        // A skill waits for its lesson until it opens, a note taught at a shallower depth for another course for the lesson that takes it to
        // Apply. A course learned in class needs no lessons (the user, 2026-12-07).
        lessonNeeded: needsLesson(e, opening, inClass),
        phase: e.phase,
        rung: e.rung,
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
      today,
      days: studyDaysBefore(today, goal.dueDate as string),
      goal: { name: goal.name, description: goal.description, kind: KIND_PRESETS[goal.kind].label, dueDate: goal.dueDate as string, level: goal.level },
      aboutMe: learner?.aboutMe ?? "",
      files: goal.subjects.flatMap((code) => fileSourcesOf(db, code).filter((f) => f.ticked).map((f) => f.fileName)),
      entries: out,
    };
  }

  private async plan(goalId: number): Promise<void> {
    const db = this.o.db;
    const goal = this.goal(goalId);
    if (goal === null || goal.dueDate === null) return;
    const entries = this.entriesOf(goal);
    const input = this.input(goal, entries);
    if (input.entries.length === 0) {
      this.patch(goalId, { state: "failed", failure: `None of the skills "${goal.name}" covers has a Practice ladder yet, so there is nothing to schedule. Plan their ladders on the course's Practice card, then press Plan again.` });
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
        this.patch(goalId, { state: "failed", failure: failureText(result, "The practice scheduler", "Plan again"), call_id: result.callId });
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
  private fitEntries(plan: StoredPlan, level: GoalLevel): FitEntry[] {
    const db = this.o.db;
    const names = new Map((learnerContext(db)?.subjects ?? []).map((s) => [s.code, s.name]));
    const opening = skillOpening(db);
    const inClass = classCourses(db);
    // A saved schedule can predate a join. Resolve its old ids too, and keep only one target per ladder.
    const byId = new Map(allEntries(db).flatMap((e) => e.courses.map((c) => [c.id, e] as const)));
    const byWork = new Map<number, FitEntry>();
    for (const t of plan.topics) {
      const e = byId.get(t.entry);
      if (e === undefined || e.subject === null) continue;
      const rungCount = topRung(rungsOf(db, e.id));
      if (rungCount === 0) continue;
      const lessonDue = needsLesson(e, opening, inClass);
      const earlier = byWork.get(e.id);
      if (earlier !== undefined) {
        earlier.target = Math.max(earlier.target, Math.min(t[level], rungCount));
        continue;
      }
      byWork.set(e.id, {
        entryId: e.id,
        kind: e.kind === "capstone" ? "capstone" : "skill",
        title: e.title,
        subjectName: courseNames(e, names),
        section: e.section ?? "",
        why: t.why,
        rungCount,
        at: e.phase === "mastered" ? rungCount + 1 : e.rung,
        target: Math.min(t[level], rungCount),
        rungMinutes: t.rungMinutes,
        lesson: lessonDue ? { noteId: e.noteId as string, minutes: t.lessonMinutes ?? LESSON_MINUTES_FALLBACK } : null,
      });
    }
    return [...byWork.values()];
  }

  /**
   * Today's list and minutes as they were first shown, or null before they have been. `basis` is the level and the user's own minutes
   * (or "auto"): a day kept at another level or other minutes (the level changed on the Goals page, say) is made again. The recommended
   * minutes are kept with the list, because they shrink as the user works through the day, and the day's numbers should not move under them.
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
      if (e.subject === null || rungsOf(this.o.db, e.id).length > 0) continue;
      const id = sectionId(e.subject, e.section ?? "");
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
    const base: PracticeScheduleView = {
      goalId: goal.id,
      goalName: goal.name,
      dueDate: goal.dueDate ?? "",
      color: row.color,
      state: row.state,
      waitingSections: row.state === "ladders" ? this.sectionsWaiting(entries).map((s) => s.section) : [],
      failure: row.state === "failed" ? row.failure : null,
      replanning: (row.state === "ladders" || row.state === "planning") && row.plan !== null,
      level: goal.level,
      recommended: null,
      minutesPerDay: row.minutes,
      minutesChanged: row.minutes !== null,
      summary: row.plan?.summary ?? "",
      days: [],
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
    const fit = this.fitEntries(plan, goal.level);
    // Keep today's assignments through a change of name. Only a change of work (two ids becoming one) needs new assignments.
    const basis = `${goal.level}:${row.minutes ?? "auto"}`;
    let kept = days.length === 0 ? null : this.keptToday(goal.id, today, basis);
    if (kept) {
      const current = new Map(fit.map((e) => [e.entryId, e]));
      if (kept.topics.some((t) => !current.has(t.entryId))) kept = null;
      else for (const topic of kept.topics) topic.subjectName = current.get(topic.entryId)!.subjectName;
    }
    if (kept === null) {
      const recommendedNow = Object.fromEntries(GOAL_LEVELS.map((l) => [l, fewestMinutes(unitsOf(this.fitEntries(plan, l)), days.length) ?? SCHEDULE_MINUTES_MAX])) as Record<GoalLevel, number>;
      const fresh = fitDays(fit, days, row.minutes ?? recommendedNow[goal.level], null);
      kept = { basis, recommended: recommendedNow, topics: fresh.days[0]?.topics ?? [] };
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
        : { minutesDone: todayDone ? todayMinutes : minutesDone(todayTopics, new Map(fit.map((e) => [e.entryId, e]))), minutes: todayMinutes };
    const nextTopic = todayTopics.find((t) => !t.done) ?? fitted.days.slice(1).flatMap((d) => d.topics)[0];
    const subjectOf = new Map(entries.map((e) => [e.id, e.courses.find((c) => covered(goal, c))?.subject ?? ""]));
    const next: ScheduleNext | null =
      nextTopic === undefined
        ? null
        : nextTopic.kind === "lesson"
          ? { kind: "lesson", entryId: nextTopic.entryId, noteId: nextTopic.noteId as string, title: nextTopic.title, subject: subjectOf.get(nextTopic.entryId) ?? "" }
          : { kind: "practice", entryId: nextTopic.entryId, title: nextTopic.title, targetRung: nextTopic.toRung };
    return {
      ...base,
      recommended,
      minutesPerDay,
      days: fitted.days,
      todayDone,
      todayProgress,
      next,
      wontFit: wontFitLines(fitted.left),
      leftOut: row.state === "ladders" ? [] : this.leftOut(entries),
      stale: row.state === "ready" && row.entriesKey !== this.entriesKey(entries),
      entryIds: fit.map((e) => e.entryId),
    };
  }

  /** A schedule in the archive: how many of the plan's entries reached the rung the goal's level asked for. */
  private archivedOf(row: ScheduleRow, goal: GoalSetting): ArchivedSchedule {
    const asked = row.plan === null ? [] : this.fitEntries(row.plan, goal.level).filter((e) => e.target > 0);
    return {
      goalId: goal.id,
      goalName: goal.name,
      dueDate: goal.dueDate ?? "",
      color: row.color,
      level: goal.level,
      reached: asked.filter((e) => e.lesson === null && e.at > e.target).length,
      total: asked.length,
    };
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
        archived.push(this.archivedOf(r, goal));
        continue;
      }
      schedules.push(this.viewOf(r, goal, today));
      if (r.shown) shownGoalId = r.goalId;
    }
    archived.sort((a, b) => b.dueDate.localeCompare(a.dueDate) || a.goalName.localeCompare(b.goalName));
    const goalsWithout = goals
      .filter((g) => g.dueDate !== null && !g.done && g.dueDate > today && !rows.some((r) => r.goalId === g.id) && this.entriesOf(g).length > 0)
      .map((g) => ({ id: g.id, name: g.name, dueDate: g.dueDate as string, level: g.level, daysLeft: studyDaysBefore(today, g.dueDate as string).length, sectionsToPlan: this.sectionsToPlan(g) }));
    return { today, schedules, archived, goalsWithout, shownGoalId };
  }

  // ---- The app's start and end ---------------------------------------------------------------------------------------

  /** A schedule that was being planned when the app last closed is shown as stopped, with Plan again. */
  start(): void {
    for (const r of this.rows()) {
      if (r.state === "planning" || r.state === "ladders")
        this.patch(r.goalId, { state: "failed", failure: "The app was closed while this schedule was being planned, so it stopped. Press Plan again." });
    }
  }

  stop(): void {
    this.stopped = true;
  }

  /** Waits for the calls under way (tests). */
  async settle(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }
}

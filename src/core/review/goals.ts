// What the Goals page changes (RD-46, RD-53 to RD-55): the goals, the subjects' priorities and ranks,
// and the minutes for each weekday. Each change is saved at once, in one transaction. What the plan reads is in
// `inputs.ts`; the plan's stamp (plan.ts) sees every change here, so the next Review opening plans again (RD-17).
//
// Every function checks what it is given: the window is not trusted to send only what the page offers. A refusal
// is a `GoalsRefused` with a reason in plain words.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import { GOAL_MAX, GOALS_MAX } from "../../shared/input-caps.ts";
import { GOAL_LEVELS, PRIORITIES, type Priority } from "../../shared/review.ts";
import { courseSections } from "../librarian/sections.ts";
import { ALL_OF_IT, scopeProblem, type SubjectScope } from "../../shared/goal-scope.ts";
import { isGoalKind, type AfterDateGoal, type ConceptSkip, type GoalChange, type GoalFields, type GoalsPage, type NewGoalInput } from "../../shared/goals.ts";
import { goalsCovering, readGoals, readStudyTime, readSubjects, type GoalSetting } from "./inputs.ts";
import { dropScopes, writeScope } from "./scope.ts";
import { unlinkGoal } from "../timetable/store.ts";
import { baseTarget, effectiveTarget, skipOffset, subjectTarget } from "./targets.ts";

export class GoalsRefused extends Error {}

function refuse(reason: string): never {
  throw new GoalsRefused(reason);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real "YYYY-MM-DD" date. */
function isDay(value: unknown): value is string {
  return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** A day of the week's minutes is a whole number from 0 to the minutes a day has (a guard against a broken message: 24 hours is 1,440 minutes). */
export const MINUTES_IN_A_DAY = 1440;

// ---- Reading the page -----------------------------------------------------------------

/** The subjects in the order the page shows them: the priority groups from Max to Off, and inside each its rank (RD-46). */
export function orderedSubjects<T extends { priority: Priority; rank: number }>(subjects: readonly T[]): T[] {
  return [...subjects].sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.rank - b.rank);
}

export function goalsPage(db: StudyDb, today: string): GoalsPage {
  const goals = readGoals(db);
  const view = (g: GoalSetting): GoalFields & { kind: GoalSetting["kind"]; id: number; subjects: string[]; scopes: Record<string, SubjectScope> } => ({
    id: g.id,
    name: g.name,
    description: g.description,
    dueDate: g.dueDate,
    level: g.level,
    putFirst: g.putFirst,
    kind: g.kind,
    subjects: g.subjects,
    scopes: Object.fromEntries(g.subjects.map((code) => [code, g.scopes.get(code) ?? ALL_OF_IT])),
  });
  const done = db.prepare("SELECT id FROM goals WHERE done_at IS NOT NULL ORDER BY done_at DESC, id DESC").all() as { id: number }[];
  const byId = new Map(goals.map((g) => [g.id, g]));
  return {
    today,
    goals: goals.filter((g) => !g.done).map((g) => ({ ...view(g), passed: g.dueDate !== null && g.dueDate < today })),
    pastGoals: done.map((d) => view(byId.get(d.id) as GoalSetting)),
    subjects: orderedSubjects(readSubjects(db)).map((s) => ({ code: s.code, name: s.name, priority: s.priority })),
    minutes: readStudyTime(db),
    // Each subject's plan as the picker shows it; a subject with no approved plan has no sections, so its goals can only cover all of it.
    courses: readSubjects(db).flatMap((s) => {
      const sections = courseSections(db, s.code);
      return sections.length === 0 ? [] : [{ code: s.code, sections }];
    }),
  };
}

/** The dated goals whose day has passed and that are not Done: Home asks what now (RD-55). */
export function goalsAfterDate(db: StudyDb, today: string): AfterDateGoal[] {
  const subjects = new Map(readSubjects(db).map((s) => [s.code, s]));
  return readGoals(db)
    .filter((g) => !g.done && g.dueDate !== null && g.dueDate < today)
    .map((g) => ({
      id: g.id,
      name: g.name,
      kind: g.kind,
      dueDate: g.dueDate as string,
      subjects: g.subjects.flatMap((code) => {
        const s = subjects.get(code);
        return s === undefined ? [] : [{ code, name: s.name, priority: s.priority }];
      }),
    }));
}

// ---- Checks ---------------------------------------------------------------------------

/** Why a goal's fields cannot be saved, in plain words; null when they can. A date is checked only when it is given (an existing goal keeps a date that has passed). */
export function goalFieldsProblem(fields: GoalFields, today: string, checkDate = true): string | null {
  if (typeof fields.name !== "string" || fields.name.trim() === "") return "A goal needs a name.";
  if (fields.name.trim().length > GOAL_MAX) return `A goal's name can have at most ${GOAL_MAX} characters. Please shorten it.`;
  if (typeof fields.description !== "string") return "A goal's description could not be read.";
  if (fields.description.trim().length > GOAL_MAX) return `A goal's description can have at most ${GOAL_MAX} characters. Please shorten it.`;
  if (fields.dueDate !== null) {
    if (!isDay(fields.dueDate)) return "Pick a real date for the goal, or clear it.";
    if (checkDate && fields.dueDate < today) return "That date has already passed. Pick today or a later day.";
  }
  if (!(GOAL_LEVELS as readonly string[]).includes(fields.level)) return "Choose how well you want to know it by the date.";
  if (typeof fields.putFirst !== "boolean") return "Say whether to put the goal first each day.";
  if (fields.kind !== undefined && !isGoalKind(fields.kind)) return "Choose Exam, Interview or Other.";
  return null;
}

function checkSubjects(db: StudyDb, codes: unknown): string[] {
  if (!Array.isArray(codes) || codes.some((c) => typeof c !== "string")) return refuse("The goal's courses are not a list.");
  const known = new Set(readSubjects(db).map((s) => s.code));
  const wanted = [...new Set(codes as string[])];
  const missing = wanted.find((c) => !known.has(c));
  if (missing !== undefined) refuse("A course of this goal is not in your list.");
  return wanted;
}

/**
 * The scopes the window sent, checked against each subject's course plan: the subject must be one the goal serves, and every section and
 * concept a scope names must be in the plan.
 */
function checkScopes(db: StudyDb, scopes: unknown, serves: readonly string[]): Map<string, SubjectScope> {
  const out = new Map<string, SubjectScope>();
  if (scopes === undefined) return out;
  if (scopes === null || typeof scopes !== "object" || Array.isArray(scopes)) return refuse("What the goal covers could not be read.");
  for (const [code, scope] of Object.entries(scopes as Record<string, SubjectScope>)) {
    if (!serves.includes(code)) refuse("A goal can only cover part of a course it serves. Tick the course first.");
    const problem = scopeProblem(courseSections(db, code), scope);
    if (problem !== null) refuse(problem);
    out.set(code, scope);
  }
  return out;
}

function goalCount(db: StudyDb): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM goals").get() as { n: number }).n;
}

function nextPosition(db: StudyDb): number {
  return (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS n FROM goals").get() as { n: number }).n;
}

function goalRow(db: StudyDb, id: unknown): { id: number; done_at: string | null } {
  const row = typeof id === "number" ? (db.prepare("SELECT id, done_at FROM goals WHERE id = ?").get(id) as { id: number; done_at: string | null } | undefined) : undefined;
  return row ?? refuse("That goal is not there any more.");
}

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

// ---- Goals ----------------------------------------------------------------------------

/**
 * Saves a goal at the end of the list. Run it inside a transaction: "Add a subject" saves its new goals together with
 * the subject. The caller has checked the fields (`goalFieldsProblem`) and the subjects.
 */
export function insertGoal(db: StudyDb, goal: GoalFields, subjects: readonly string[], now: string, scopes: ReadonlyMap<string, SubjectScope> = new Map()): number {
  const saved = db
    .prepare("INSERT INTO goals (position, name, description, due_date, created_at, level, put_first, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(nextPosition(db), goal.name.trim(), goal.description.trim(), goal.dueDate, now, goal.level, goal.putFirst ? 1 : 0, goal.kind ?? "other");
  const id = Number(saved.lastInsertRowid);
  const link = db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, ?)");
  for (const code of subjects) link.run(id, code);
  for (const [code, scope] of scopes) writeScope(db, id, code, scope, courseSections(db, code));
  return id;
}

/** The guard on how many goals there are (set 2026-11-27, with 2 goals in real use). A reason in plain words, or null when `more` more fit. */
export function tooManyGoals(db: StudyDb, more: number): string | null {
  return goalCount(db) + more > GOALS_MAX ? `There can be at most ${GOALS_MAX} goals. Please remove one first.` : null;
}

export function addGoal(db: StudyDb, goal: NewGoalInput, clock: Clock = systemClock): number {
  const at = clock();
  const problem = goalFieldsProblem(goal, studyDayOf(at)) ?? tooManyGoals(db, 1);
  if (problem !== null) refuse(problem);
  const subjects = checkSubjects(db, goal.subjects);
  const scopes = checkScopes(db, goal.scopes, subjects);
  let id = 0;
  atomically(db, () => {
    id = insertGoal(db, goal, subjects, timestamp(at), scopes);
  });
  return id;
}

/** Changes the given parts of a goal; the others stay. */
export function updateGoal(db: StudyDb, id: number, change: GoalChange, clock: Clock = systemClock): void {
  const row = goalRow(db, id);
  const current = readGoals(db).find((g) => g.id === row.id) as GoalSetting;
  const next: GoalFields = {
    name: change.name ?? current.name,
    description: change.description ?? current.description,
    dueDate: change.dueDate === undefined ? current.dueDate : change.dueDate,
    level: change.level ?? current.level,
    putFirst: change.putFirst ?? current.putFirst,
    kind: change.kind ?? current.kind,
  };
  // A date that is already the goal's stays, even when its day has passed; a date the user picks must not be in the past.
  const problem = goalFieldsProblem(next, studyDayOf(clock()), next.dueDate !== current.dueDate);
  if (problem !== null) refuse(problem);
  const subjects = change.subjects === undefined ? null : checkSubjects(db, change.subjects);
  const scopes = checkScopes(db, change.scopes, subjects ?? current.subjects);
  atomically(db, () => {
    db.prepare("UPDATE goals SET name = ?, description = ?, due_date = ?, level = ?, put_first = ?, kind = ? WHERE id = ?").run(next.name.trim(), next.description.trim(), next.dueDate, next.level, next.putFirst ? 1 : 0, next.kind ?? current.kind, id);
    if (subjects !== null) {
      // A subject the goal still serves keeps what the goal covers in it; one it stops serving takes its scope with it.
      dropScopes(db, id, subjects);
      for (const code of current.subjects) if (!subjects.includes(code)) db.prepare("DELETE FROM goal_subjects WHERE goal_id = ? AND subject_code = ?").run(id, code);
      const link = db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, ?)");
      for (const code of subjects) if (!current.subjects.includes(code)) link.run(id, code);
    }
    for (const [code, scope] of scopes) writeScope(db, id, code, scope, courseSections(db, code));
  });
}

/** Removes a goal for good, the last one too (zero goals are allowed). */
export function removeGoal(db: StudyDb, id: number): void {
  goalRow(db, id);
  atomically(db, () => {
    dropScopes(db, id);
    db.prepare("DELETE FROM goal_subjects WHERE goal_id = ?").run(id);
    db.prepare("UPDATE subjects SET goal_id = NULL WHERE goal_id = ?").run(id);
    // A goal's practice schedule (M29.7) goes with it.
    db.prepare("DELETE FROM practice_schedules WHERE goal_id = ?").run(id);
    db.prepare("DELETE FROM practice_schedule_days WHERE goal_id = ?").run(id);
    // An exam of a course's timetable that was linked to the goal is no goal any more (timetable/store.ts).
    unlinkGoal(db, id);
    db.prepare("DELETE FROM goals WHERE id = ?").run(id);
  });
}

/** Puts the goals not marked Done in the given order; it must name every one of them. The Done goals keep their order after them. */
export function reorderGoals(db: StudyDb, ids: unknown): void {
  const active = (db.prepare("SELECT id FROM goals WHERE done_at IS NULL ORDER BY position, id").all() as { id: number }[]).map((r) => r.id);
  if (!Array.isArray(ids) || ids.length !== active.length || new Set(ids).size !== ids.length || ids.some((i) => !active.includes(i as number))) refuse("The goals changed under you. Open the page again.");
  const done = (db.prepare("SELECT id FROM goals WHERE done_at IS NOT NULL ORDER BY position, id").all() as { id: number }[]).map((r) => r.id);
  atomically(db, () => {
    const set = db.prepare("UPDATE goals SET position = ? WHERE id = ?");
    [...(ids as number[]), ...done].forEach((goalId, i) => set.run(i + 1, goalId));
  });
}

/** Done: the goal moves to Past goals. It stops shaping plans and lessons, and its subjects keep their priorities (RD-55). */
export function finishGoal(db: StudyDb, id: number, clock: Clock = systemClock): void {
  const row = goalRow(db, id);
  if (row.done_at === null) db.prepare("UPDATE goals SET done_at = ? WHERE id = ?").run(timestamp(clock()), id);
}

/** Bring back: a goal from Past goals is a goal again, at the end of the list. */
export function bringBackGoal(db: StudyDb, id: number): void {
  const row = goalRow(db, id);
  if (row.done_at === null) return;
  db.prepare("UPDATE goals SET done_at = NULL, position = ? WHERE id = ?").run(nextPosition(db), id);
}

// ---- Subjects -------------------------------------------------------------------------

/** Numbers the subjects' ranks 1, 2, 3 in the order given, changing only the ranks that differ. */
function renumber(db: StudyDb, codes: readonly string[]): void {
  const set = db.prepare("UPDATE subjects SET rank = ? WHERE code = ? AND rank <> ?");
  codes.forEach((code, i) => set.run(i + 1, code, i + 1));
}

function checkPriority(priority: unknown): Priority {
  return (PRIORITIES as readonly unknown[]).includes(priority) ? (priority as Priority) : refuse("Choose one of the six priorities.");
}

/**
 * A subject's priority sets its concepts' retention target and its weight on a full day (RD-8). The subject
 * goes to the end of its new group; the ranks are numbered again so that they follow the list as shown, and a
 * subject in a higher group ranks above one in a lower group.
 */
export function setSubjectPriority(db: StudyDb, code: string, priority: unknown): void {
  const wanted = checkPriority(priority);
  const subjects = readSubjects(db);
  const subject = subjects.find((s) => s.code === code) ?? refuse("That course is not there any more.");
  if (subject.priority === wanted) return;
  atomically(db, () => {
    db.prepare("UPDATE subjects SET priority = ? WHERE code = ?").run(wanted, code);
    const moved = subjects.map((s) => (s.code === code ? { ...s, priority: wanted, rank: Number.POSITIVE_INFINITY } : s));
    renumber(db, orderedSubjects(moved).map((s) => s.code));
  });
}

/** Puts the subjects of one priority group in the given order; it must name every one of them. */
export function reorderSubjects(db: StudyDb, priority: unknown, codes: unknown): void {
  const group = checkPriority(priority);
  const subjects = readSubjects(db);
  const inGroup = orderedSubjects(subjects.filter((s) => s.priority === group)).map((s) => s.code);
  if (!Array.isArray(codes) || codes.length !== inGroup.length || new Set(codes).size !== codes.length || codes.some((c) => !inGroup.includes(c as string))) refuse("The courses changed under you. Open the page again.");
  const order = new Map((codes as string[]).map((c, i) => [c, i] as const));
  const next = subjects.map((s) => (s.priority === group ? { ...s, rank: order.get(s.code) as number } : s));
  atomically(db, () => renumber(db, orderedSubjects(next).map((s) => s.code)));
}

// ---- Daily review time -----------------------------------------------------------------------

/**
 * Sets one weekday's minutes (0 = Sunday). The first time any are set, every other weekday is saved as 0, so there is a row
 * for each day the plan reads (RD-13): with no rows at all Review has no plan. The app sets all seven days at once
 * (`setStudyMinutesAll`); tests use this one to give days different minutes.
 */
export function setStudyMinutes(db: StudyDb, weekday: unknown, minutes: unknown): void {
  if (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) refuse("Pick a day of the week.");
  checkMinutes(minutes);
  atomically(db, () => {
    if (readStudyTime(db) === null) for (let d = 0; d <= 6; d++) db.prepare("INSERT INTO study_time (weekday, minutes) VALUES (?, 0)").run(d);
    db.prepare("UPDATE study_time SET minutes = ? WHERE weekday = ?").run(minutes, weekday);
  });
}

/** Sets the same minutes for all seven weekdays in one transaction: the daily review time, set in Review's settings. */
export function setStudyMinutesAll(db: StudyDb, minutes: unknown): void {
  checkMinutes(minutes);
  atomically(db, () => writeStudyMinutesAll(db, minutes));
}

/** Writes the same minutes for all seven weekdays. Run it inside a transaction, with minutes that `minutesProblem` passes. */
export function writeStudyMinutesAll(db: StudyDb, minutes: number): void {
  for (let d = 0; d <= 6; d++) db.prepare("INSERT INTO study_time (weekday, minutes) VALUES (?, ?) ON CONFLICT (weekday) DO UPDATE SET minutes = excluded.minutes").run(d, minutes);
}

/** Why a day's minutes cannot be saved, in plain words; null when they can. */
export function minutesProblem(minutes: unknown): string | null {
  return typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0 || minutes > MINUTES_IN_A_DAY ? `Minutes are a whole number from 0 to ${MINUTES_IN_A_DAY.toLocaleString("en-US")}.` : null;
}

function checkMinutes(minutes: unknown): asserts minutes is number {
  const problem = minutesProblem(minutes);
  if (problem !== null) refuse(problem);
}

// ---- A concept's skip (RD-57) ---------------------------------------------------------

/**
 * A skipped concept's target now and what "Back to normal schedule" returns it to, for its note page; null when the
 * concept has no skip, or its subject is not scheduled. The note's subject is the prefix of its id.
 */
export function conceptSkip(db: StudyDb, noteId: string, today: string): ConceptSkip | null {
  const offset = skipOffset(db, noteId);
  if (offset <= 0) return null;
  const code = noteId.replace(/-\d+$/, "");
  const subject = readSubjects(db).find((s) => s.code === code);
  if (subject === undefined) return null;
  // The concept's plan key in its subject: a goal that covers only part of the subject lifts the concept only when it ticks it (PD-41).
  const row = db.prepare("SELECT key FROM plan_concepts WHERE subject_code = ? AND note_id = ?").get(code, noteId) as { key: string } | undefined;
  const normal = baseTarget(subject.priority, goalsCovering(readGoals(db), code, row === undefined ? null : [row.key], today));
  if (normal === null) return null;
  const own = subjectTarget(subject.priority);
  return { subjectName: subject.name, target: effectiveTarget(normal, offset), normalTarget: normal, liftedByGoal: own !== null && normal > own };
}

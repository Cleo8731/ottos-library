// The learner: About me, the goals and the subjects (M2, M3, M5, M6, M27), saved at the
// first run (more subjects can be added later, a subject renamed, and About me changed in
// Settings > About you).
// The Librarian reads them to plan courses, and the Teacher to write lessons; `learnerContext`
// is the one small read function for both.
import type { StudyDb } from "./db.ts";
import { systemClock, timestamp, type Clock } from "./clock.ts";
import { studyDayOf } from "./study-day.ts";
import { COURSE_MODES, type FirstRunGoal, type FirstRunInput, type NewSubject, type SubjectGoals, type SubjectMode } from "../shared/first-run.ts";
import { goalFieldsProblem, insertGoal, minutesProblem, tooManyGoals, writeStudyMinutesAll } from "./review/goals.ts";
import { coverageWords } from "./review/scope.ts";
import type { GoalFields, GoalKind } from "../shared/goals.ts";
import { GENERAL_NOTE_PREFIX, SUBJECT_CODE } from "../shared/subject-codes.ts";

export interface LearnerGoal {
  id: number;
  name: string;
  /** What the goal is for or covers, in the user's words; empty when they wrote none. */
  description: string;
  /** The user's date for it, "YYYY-MM-DD", or null. */
  dueDate: string | null;
  /** Exam, Interview or Other (PD-40): the writers are told it. */
  kind: GoalKind;
  /** In words, what part of a subject the goal covers when it covers only part (PD-41); null when it covers all of each subject it serves. */
  covers: string | null;
  /** The codes of the subjects the user tied it to (its course ticks, RD-53); a planner of one of them marks it (`goalsForCourse`). */
  subjects: string[];
}

export interface LearnerSubject {
  code: string;
  name: string;
  mode: SubjectMode;
}

export interface LearnerContext {
  /** The user's own words, as written. */
  aboutMe: string;
  /** The goals in the user's order. */
  goals: LearnerGoal[];
  subjects: LearnerSubject[];
}

/** What the user told the app, or null before the first run is done. The goals are the ones not marked Done: a Done goal stops shaping plans and lessons (RD-55). */
export function learnerContext(db: StudyDb): LearnerContext | null {
  const learner = db.prepare("SELECT about_me FROM learner WHERE id = 1").get() as { about_me: string } | undefined;
  if (learner === undefined) return null;
  const goals = db.prepare("SELECT id, name, description, due_date, kind FROM goals WHERE done_at IS NULL ORDER BY position").all() as { id: number; name: string; description: string; due_date: string | null; kind: GoalKind }[];
  const covers = coverageWords(db);
  const tied = new Map<number, string[]>();
  for (const l of db.prepare("SELECT goal_id, subject_code FROM goal_subjects ORDER BY subject_code").all() as { goal_id: number; subject_code: string }[]) {
    tied.set(l.goal_id, [...(tied.get(l.goal_id) ?? []), l.subject_code]);
  }
  const subjects = db.prepare("SELECT code, name, mode FROM subjects ORDER BY position").all() as { code: string; name: string; mode: SubjectMode }[];
  return {
    aboutMe: learner.about_me,
    goals: goals.map((g) => ({ id: g.id, name: g.name, description: g.description, dueDate: g.due_date, kind: g.kind, covers: covers.get(g.id) ?? null, subjects: tied.get(g.id) ?? [] })),
    subjects: subjects.map((s) => ({ code: s.code, name: s.name, mode: s.mode })),
  };
}

/**
 * The codes of the courses learned in class: made from the user's pages, and taught by their class, not the app (kind "class", M27).
 * They need no lessons: a concept starts when its note is written, and Learn writes none of their lessons ahead unless the user asks
 * (the user, 2026-12-07).
 */
export function classCourses(db: StudyDb): Set<string> {
  return new Set((db.prepare("SELECT code FROM subjects WHERE in_class = 1").all() as { code: string }[]).map((r) => r.code));
}

/** The first run has been done once About me is saved. */
export function firstRunDone(db: StudyDb): boolean {
  return db.prepare("SELECT 1 FROM learner WHERE id = 1").get() !== undefined;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NAME_MAX = 60;

/** Why a subject cannot be added, in plain words; null when it can. `taken` holds the codes and names the learner already has. */
export function subjectProblem(subject: NewSubject, taken: { codes: ReadonlySet<string>; names: ReadonlySet<string> }): string | null {
  const name = typeof subject?.name === "string" ? subject.name.trim() : "";
  if (name === "") return "Name every course.";
  if (name.length > NAME_MAX) return `A course's name has at most ${NAME_MAX} characters.`;
  if (typeof subject.code !== "string" || !SUBJECT_CODE.test(subject.code)) return `The course "${name}" has no usable code.`;
  if (subject.code === GENERAL_NOTE_PREFIX) return `The code "${GENERAL_NOTE_PREFIX}" is kept for notes that belong to no one course.`;
  if (taken.codes.has(subject.code) || taken.names.has(name.toLowerCase())) return `You already have a course called "${name}".`;
  if (!(COURSE_MODES as readonly string[]).includes(subject.mode)) return `Choose how ${name} is made.`;
  if (subject.inClass !== undefined && typeof subject.inClass !== "boolean") return `Choose how ${name} is made.`;
  return null;
}

/**
 * One goal of the first run as the window sent it. The window is not trusted to send only what the form offers, so the name, the
 * date and the subjects are read as text; the Goals page's other fields are passed on as they came, and `firstRunProblem` refuses
 * one that is not what the form offers.
 */
export function firstRunGoalOf(sent: Partial<FirstRunGoal> | null | undefined): FirstRunGoal {
  const goal: FirstRunGoal = { name: String(sent?.name ?? ""), dueDate: String(sent?.dueDate ?? ""), subjects: Array.isArray(sent?.subjects) ? sent.subjects.map(String) : [] };
  if (sent?.description !== undefined) goal.description = sent.description;
  if (sent?.kind !== undefined) goal.kind = sent.kind;
  if (sent?.level !== undefined) goal.level = sent.level;
  if (sent?.putFirst !== undefined) goal.putFirst = sent.putFirst;
  return goal;
}

/** The goals the user named, each with its fields as the Goals page keeps them: a goal left without a kind, level or "first" gets a new goal's defaults (RD-46). */
function filledGoals(input: FirstRunInput): (GoalFields & { subjects: string[] })[] {
  return input.goals
    .map((g) => ({
      name: g.name.trim(),
      description: typeof g.description === "string" ? g.description.trim() : "",
      dueDate: g.dueDate === "" ? null : g.dueDate,
      level: g.level ?? "strong",
      putFirst: g.putFirst ?? false,
      kind: g.kind ?? "other",
      subjects: Array.isArray(g.subjects) ? [...new Set(g.subjects)] : [],
    }))
    .filter((g) => g.name !== "");
}

/**
 * Why the first-run input cannot be saved, in plain words; null when it can. `pagesOf` says how
 * many of the user's pages a subject has been given; when it is passed, a subject made from the
 * user's pages needs at least one.
 */
export function firstRunProblem(input: FirstRunInput, today: string, pagesOf?: (code: string) => number): string | null {
  if (typeof input?.aboutMe !== "string" || !Array.isArray(input.goals) || !Array.isArray(input.subjects)) return "The first-run form is not complete.";
  if (input.goals.some((g) => typeof g?.name !== "string" || typeof g.dueDate !== "string")) return "The first-run form is not complete.";
  const goals = filledGoals(input);
  // Goals are optional (RD-53): with none, each subject is scheduled by its priority alone.
  const codes = new Set(input.subjects.map((s) => s?.code));
  for (const g of goals) {
    if (g.subjects.some((code) => typeof code !== "string" || !codes.has(code))) return "A goal names a course that is not in your list.";
    if (g.dueDate !== null && (!DATE.test(g.dueDate) || Number.isNaN(Date.parse(`${g.dueDate}T00:00:00Z`)))) return "Pick a real date for each goal that has one, or clear it.";
    if (g.dueDate !== null && g.dueDate < today) return "A goal's date has already passed. Pick a later date or clear it.";
    const problem = goalFieldsProblem(g, today);
    if (problem !== null) return `${g.name}: ${problem}`;
  }
  if (input.minutes !== undefined && input.minutes !== null) {
    const problem = minutesProblem(input.minutes);
    if (problem !== null) return problem;
  }
  if (input.subjects.length === 0) return "Add at least one course.";
  const taken = { codes: new Set<string>(), names: new Set<string>() };
  for (const s of input.subjects) {
    const problem = subjectProblem(s, taken);
    if (problem !== null) return problem;
    taken.codes.add(s.code);
    taken.names.add(s.name.trim().toLowerCase());
    if (s.mode === "course" && pagesOf !== undefined && pagesOf(s.code) === 0) return `Give ${s.name.trim()} at least one of your pages, or let the app plan it.`;
  }
  return null;
}

/** Saves a subject and queues its course plan. Run it inside a transaction. The goals it serves are linked by the caller. */
function saveSubject(db: StudyDb, subject: NewSubject, position: number, now: string): void {
  // The goals a subject serves are in goal_subjects (RD-11); the old goal_id column stays empty.
  // Only a course made from the user's pages can be learned in class; a taught course is the app's to teach.
  const inClass = subject.mode === "course" && subject.inClass === true ? 1 : 0;
  db.prepare("INSERT INTO subjects (code, name, mode, in_class, goal_id, position, rank, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)").run(subject.code, subject.name.trim(), subject.mode, inClass, position, position, now);
  db.prepare("INSERT INTO course_plans (subject_code, status) VALUES (?, 'queued')").run(subject.code);
}

/** The user's About me as saved; empty before the first run, or when they wrote none. */
export function aboutMe(db: StudyDb): string {
  const row = db.prepare("SELECT about_me FROM learner WHERE id = 1").get() as { about_me: string } | undefined;
  return row?.about_me ?? "";
}

/**
 * Saves new words for About me (Settings > About you). Every call made from then on reads them; what is already written
 * (a plan, a note, a lesson, a question) stays as it is, and no call starts because of the change. Does nothing before
 * the first run, which is what makes the learner's row.
 */
export function setAboutMe(db: StudyDb, text: string): void {
  db.prepare("UPDATE learner SET about_me = ? WHERE id = 1").run(text.trim());
}

export type RenameResult = { ok: true; changed: boolean } | { ok: false; reason: string };

/**
 * Gives a course a new name. Only the name changes: the course keeps its code, so its notes keep their ids and nothing of its
 * history moves. Every page reads the name from here, and every call made from then on is given the new one. What is already
 * written (a plan, a note, a lesson, a question) stays as it is, and no call starts because of the change. A name another
 * course has is refused, as when a course is added.
 */
export function renameSubject(db: StudyDb, code: string, name: string): RenameResult {
  const wanted = name.trim();
  const subjects = db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[];
  const subject = subjects.find((s) => s.code === code);
  if (subject === undefined) return { ok: false, reason: "That course is not there any more." };
  if (wanted === "") return { ok: false, reason: "A course needs a name." };
  if (wanted.length > NAME_MAX) return { ok: false, reason: `A course's name has at most ${NAME_MAX} characters.` };
  if (subjects.some((s) => s.code !== code && s.name.trim().toLowerCase() === wanted.toLowerCase())) return { ok: false, reason: `You already have a course called "${wanted}".` };
  if (wanted === subject.name) return { ok: true, changed: false };
  db.prepare("UPDATE subjects SET name = ? WHERE code = ?").run(wanted, code);
  return { ok: true, changed: true };
}

/**
 * Saves About me, the goals and the subjects (each Taught or made from the user's pages, as the
 * user chose), and queues a course plan for each subject. All of it is one transaction, so a
 * closed app never leaves half of it. The app starts with nothing of its own: every goal and
 * subject is what the user wrote (M5).
 */
export function completeFirstRun(db: StudyDb, input: FirstRunInput, clock: Clock = systemClock): void {
  const problem = firstRunProblem(input, studyDayOf(clock()));
  if (problem !== null) throw new Error(problem);
  const now = timestamp(clock());
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, ?, ?)").run(input.aboutMe.trim(), now);
    input.subjects.forEach((s, i) => saveSubject(db, s, i + 1, now));
    // Each goal serves the subjects the user ticked for it (RD-53).
    for (const { subjects, ...fields } of filledGoals(input)) insertGoal(db, fields, subjects, now);
    if (input.minutes !== undefined && input.minutes !== null) writeStudyMinutesAll(db, input.minutes);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/**
 * Adds a subject after the first run (M28: "at the first run, or later") and queues its course
 * plan. The caller checks that a subject made from the user's pages has one before this. `goals` are the
 * goals it serves (RD-53): the user's ticked ones, and "New goal"s that are saved only now, with the subject.
 */
export function addSubject(db: StudyDb, subject: NewSubject, goals: SubjectGoals = { goalIds: [], newGoals: [] }, clock: Clock = systemClock): void {
  if (!firstRunDone(db)) throw new Error("The first run is not done.");
  const existing = db.prepare("SELECT code, name, position FROM subjects").all() as { code: string; name: string; position: number }[];
  const problem = subjectProblem(subject, { codes: new Set(existing.map((s) => s.code)), names: new Set(existing.map((s) => s.name.trim().toLowerCase())) });
  if (problem !== null) throw new Error(problem);
  const at = clock();
  const ticked = [...new Set(goals.goalIds)];
  const open = new Set((db.prepare("SELECT id FROM goals WHERE done_at IS NULL").all() as { id: number }[]).map((g) => g.id));
  if (ticked.some((id) => !open.has(id))) throw new Error("A goal you ticked is not there any more.");
  const badGoal = goals.newGoals.map((g) => goalFieldsProblem(g, studyDayOf(at))).find((p) => p !== null) ?? tooManyGoals(db, goals.newGoals.length);
  if (badGoal !== null && badGoal !== undefined) throw new Error(badGoal);
  db.exec("BEGIN");
  try {
    const now = timestamp(at);
    saveSubject(db, subject, Math.max(0, ...existing.map((s) => s.position)) + 1, now);
    const link = db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, ?)");
    for (const id of ticked) link.run(id, subject.code);
    for (const g of goals.newGoals) insertGoal(db, g, [subject.code], now);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

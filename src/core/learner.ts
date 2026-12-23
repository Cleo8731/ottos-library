// The learner: their background and their subjects (M2, M5, M6, M27), saved at the first run (more subjects can be added later, a subject
// renamed, and the background changed on its page).
// The Librarian reads them to plan courses, and the Teacher to write lessons; `learnerContext`
// is the one small read function for both.
import type { StudyDb } from "./db.ts";
import { systemClock, timestamp, type Clock } from "./clock.ts";
import { studyDayOf } from "./study-day.ts";
import { COURSE_MODES, purposeProblem, type FirstRunGoal, type FirstRunInput, type NewSubject, type SubjectMode } from "../shared/first-run.ts";
import { goalFieldsProblem, insertGoal, minutesProblem, tooManyGoals, writeStudyMinutesAll } from "./review/goals.ts";
import { whoTheyAre, type Background } from "../shared/background.ts";
import type { GoalFields } from "../shared/goals.ts";
import { GENERAL_NOTE_PREFIX, SUBJECT_CODE } from "../shared/subject-codes.ts";

export interface LearnerSubject {
  code: string;
  name: string;
  mode: SubjectMode;
  /** The user takes the course in a class now (kind "class"); left out where nobody asked. */
  inClass?: boolean | undefined;
  /** What the user wants from the course, in their own words; empty for a course made before the app asked for them. */
  purpose?: string | undefined;
}

export interface LearnerContext {
  /** What the user knows already and how they like things explained, in their own words. */
  aboutMe: string;
  /** What they are working toward beyond any one course. Only the writers of lessons, questions and problems are given it. */
  toward: string;
  subjects: LearnerSubject[];
}

/** What the user told the app, or null before the first run is done. */
export function learnerContext(db: StudyDb): LearnerContext | null {
  if (!firstRunDone(db)) return null;
  const subjects = db.prepare("SELECT code, name, mode, in_class, purpose FROM subjects ORDER BY position").all() as { code: string; name: string; mode: SubjectMode; in_class: number; purpose: string }[];
  const said = background(db);
  return {
    aboutMe: whoTheyAre(said),
    toward: said.toward.trim(),
    subjects: subjects.map((s) => ({ code: s.code, name: s.name, mode: s.mode, inClass: s.in_class === 1, purpose: s.purpose })),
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
 * Saves new words on what the user wants from a course. Whatever the app writes for the course from then on follows them; what is written
 * or planned already stays as it is, and no call starts because of the change.
 */
export function setPurpose(db: StudyDb, code: string, words: string): { ok: true } | { ok: false; reason: string } {
  const subject = db.prepare("SELECT name FROM subjects WHERE code = ?").get(code) as { name: string } | undefined;
  if (subject === undefined) return { ok: false, reason: "That course is not there any more." };
  const problem = purposeProblem({ name: subject.name, purpose: words });
  if (problem !== null) return { ok: false, reason: problem };
  db.prepare("UPDATE subjects SET purpose = ? WHERE code = ?").run(words.trim(), code);
  return { ok: true };
}

/**
 * Something to prepare for, as the first run's window sent it. The window is not trusted to send only what the form offers, so the name, the
 * day and the subjects are read as text; the other fields are passed on as they came, and `firstRunProblem` refuses one that is not what the
 * form offers.
 */
export function firstRunGoalOf(sent: Partial<FirstRunGoal> | null | undefined): FirstRunGoal {
  const goal: FirstRunGoal = { name: String(sent?.name ?? ""), dueDate: String(sent?.dueDate ?? ""), subjects: Array.isArray(sent?.subjects) ? sent.subjects.map(String) : [] };
  if (sent?.description !== undefined) goal.description = sent.description;
  if (sent?.kind !== undefined) goal.kind = sent.kind;
  if (sent?.level !== undefined) goal.level = sent.level;
  return goal;
}

/** What the user prepares for, each with a schedule's fields: one left without a kind or a level gets a new schedule's defaults. */
function filledGoals(input: FirstRunInput): (GoalFields & { subjects: string[] })[] {
  return input.goals
    .map((g) => ({
      name: g.name.trim(),
      description: typeof g.description === "string" ? g.description.trim() : "",
      dueDate: g.dueDate === "" ? null : g.dueDate,
      level: g.level ?? "strong",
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
  if (typeof input?.background?.known !== "string" || typeof input.background.style !== "string" || typeof input.background.toward !== "string" || !Array.isArray(input.goals) || !Array.isArray(input.subjects)) return "The first-run form is not complete.";
  if (input.goals.some((g) => typeof g?.name !== "string" || typeof g.dueDate !== "string")) return "The first-run form is not complete.";
  const goals = filledGoals(input);
  // Nothing to prepare for is fine (RD-53): each subject is then scheduled by its priority alone.
  const codes = new Set(input.subjects.map((s) => s?.code));
  for (const g of goals) {
    if (g.subjects.some((code) => typeof code !== "string" || !codes.has(code))) return "A schedule names a course that is not in your list.";
    if (g.dueDate !== null && (!DATE.test(g.dueDate) || Number.isNaN(Date.parse(`${g.dueDate}T00:00:00Z`)))) return "Pick a real date for each schedule that has one, or clear it.";
    if (g.dueDate !== null && g.dueDate < today) return "A schedule's date has already passed. Pick a later date or clear it.";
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
  db.prepare("INSERT INTO subjects (code, name, mode, in_class, purpose, goal_id, position, rank, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)").run(subject.code, subject.name.trim(), subject.mode, inClass, (subject.purpose ?? "").trim(), position, position, now);
  db.prepare("INSERT INTO course_plans (subject_code, status) VALUES (?, 'queued')").run(subject.code);
}

/** What the user wrote on Background; empty texts before the first run, or where they wrote none. */
export function background(db: StudyDb): Background {
  const row = db.prepare("SELECT about_me, style, toward FROM learner WHERE id = 1").get() as { about_me: string; style: string; toward: string } | undefined;
  return { known: row?.about_me ?? "", style: row?.style ?? "", toward: row?.toward ?? "" };
}

/**
 * Saves the page Background. Every call made from then on reads the new words; what is already written (a plan, a note, a lesson, a
 * question) stays as it is, and no call starts because of the change. Does nothing before the first run, which is what makes the
 * learner's row.
 */
export function setBackground(db: StudyDb, b: Background): void {
  db.prepare("UPDATE learner SET about_me = ?, style = ?, toward = ? WHERE id = 1").run(b.known.trim(), b.style.trim(), b.toward.trim());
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
 * Saves the background, what the user prepares for and the subjects (each Taught or made from the user's pages, as the
 * user chose), and queues a course plan for each subject. All of it is one transaction, so a
 * closed app never leaves half of it. The app starts with nothing of its own: every
 * subject is what the user wrote (M5).
 */
export function completeFirstRun(db: StudyDb, input: FirstRunInput, clock: Clock = systemClock): void {
  const problem = firstRunProblem(input, studyDayOf(clock()));
  if (problem !== null) throw new Error(problem);
  const now = timestamp(clock());
  db.exec("BEGIN");
  try {
    const said = input.background;
    db.prepare("INSERT INTO learner (id, about_me, style, toward, created_at) VALUES (1, ?, ?, ?, ?)").run(said.known.trim(), said.style.trim(), said.toward.trim(), now);
    input.subjects.forEach((s, i) => saveSubject(db, s, i + 1, now));
    // What the user prepares for, for the subjects each names.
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
 * plan. The caller checks that a subject made from the user's pages has one before this, and that it says what
 * the user wants from it (`purposeProblem`). `prepares` is what the user prepares for in it; each is saved with the subject, and its
 * practice schedule waits for the course's plan (`PracticeSchedules.adopt`).
 */
export function addSubject(db: StudyDb, subject: NewSubject, prepares: readonly GoalFields[] = [], clock: Clock = systemClock): void {
  if (!firstRunDone(db)) throw new Error("The first run is not done.");
  const existing = db.prepare("SELECT code, name, position FROM subjects").all() as { code: string; name: string; position: number }[];
  const problem = subjectProblem(subject, { codes: new Set(existing.map((s) => s.code)), names: new Set(existing.map((s) => s.name.trim().toLowerCase())) });
  if (problem !== null) throw new Error(problem);
  const at = clock();
  const today = studyDayOf(at);
  const bad = prepares.map((g) => goalFieldsProblem(g, today)).find((p) => p !== null) ?? tooManyGoals(db, prepares.length, today);
  if (bad !== null && bad !== undefined) throw new Error(bad);
  db.exec("BEGIN");
  try {
    const now = timestamp(at);
    saveSubject(db, subject, Math.max(0, ...existing.map((s) => s.position)) + 1, now);
    for (const g of prepares) insertGoal(db, g, [subject.code], now);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

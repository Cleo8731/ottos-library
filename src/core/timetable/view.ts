// A course's timetable as the window shows it, and what it waits for. Everything here is read from the study record; nothing is
// changed and no model is called. Which day a row shows, and the rows' order, is days.ts.
import type { StudyDb } from "../db.ts";
import { classPace } from "../librarian/in-class.ts";
import { courseSections } from "../librarian/sections.ts";
import { conceptRows, planRow } from "../librarian/state.ts";
import { materialRows, usesInForce } from "../materials/uses.ts";
import { readGoals, type GoalSetting } from "../review/inputs.ts";
import type { SourceRecord, SourceStore } from "../sources/store.ts";
import { sectionState, tidyScope, type ScopeSection, type SubjectScope } from "../../shared/goal-scope.ts";
import { NO_TIMETABLE_NEEDS, type ExamState, type LinkableGoal, type TimetableExam, type TimetableNeeds, type TimetableRow, type TimetableTopic, type TimetableView } from "../../shared/timetable.ts";
import { dayRules, inOrder, shownDay, type DayRules } from "./days.ts";
import { entriesOf, timetableOf, type Entry } from "./store.ts";

/** A course's files of course facts (a syllabus, a schedule), oldest first: the files its timetable is read from. */
export function factsFiles(db: StudyDb, sources: SourceStore, subject: string): SourceRecord[] {
  const rows = materialRows(db, subject);
  return sources
    .forSubject(subject)
    .filter((r) => r.kind === "yours" && rows.has(r.id) && usesInForce(rows.get(r.id) ?? null).includes("facts"))
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt) || a.id.localeCompare(b.id));
}

/** The files a timetable is read from, as one text: when it differs from the one kept, the files changed and are read again. */
export function filesKeyOf(files: readonly SourceRecord[]): string {
  return files
    .map((f) => f.id)
    .sort()
    .join(",");
}

/** True once the course's plan has the user's yes: the timetable is matched to the plan's concepts, so it is read after it. */
export function planConfirmed(db: StudyDb, subject: string): boolean {
  return planRow(db, subject)?.status === "approved";
}

/** The goal an exam is linked to; null for a row with none, or whose goal is gone. */
function goalOf(entry: Entry, goals: ReadonlyMap<number, GoalSetting>): GoalSetting | null {
  return entry.answer === "goal" && entry.goalId !== null ? (goals.get(entry.goalId) ?? null) : null;
}

/** True while the user is asked whether the files' dates are their own class's: the files gave days or weeks, and they have not said. */
function asksOwn(record: DayRules, entries: readonly Entry[]): boolean {
  return record.own === null && entries.some((e) => e.sourceId !== null && (e.date !== null || e.week !== null));
}

/** True while the user is asked which day week 1 starts: a row has a week number and no day, and no row of the files has both. */
function asksWeekOne(record: DayRules, entries: readonly Entry[], goals: ReadonlyMap<number, GoalSetting>): boolean {
  return record.own === true && record.weekOne === null && entries.some((e) => e.date === null && e.week !== null && goalOf(e, goals) === null);
}

/** An exam's read coverage as the course's plan has it now; null when that is the whole course, or the file does not say. */
export function usableScope(scope: SubjectScope | null, sections: readonly ScopeSection[]): SubjectScope | null {
  if (scope === null || scope.kind === "all") return null;
  const titles = new Set(sections.map((s) => s.title));
  const keys = new Set(sections.flatMap((s) => s.concepts.map((c) => c.key)));
  const kept = tidyScope(sections, { kind: "part", sections: scope.sections.filter((t) => titles.has(t)), ticked: scope.ticked.filter((k) => keys.has(k)), unticked: scope.unticked.filter((k) => keys.has(k)) });
  return kept.sections.length === 0 && kept.ticked.length === 0 ? null : kept;
}

/** What a goal made from an exam covers, in words: the plan's sections by name, "part of" before one it covers in part. */
function goalCoversWords(scope: SubjectScope | null, sections: readonly ScopeSection[]): string {
  const part = usableScope(scope, sections);
  if (part === null) return "The whole course";
  const names = sections.flatMap((s) => {
    const state = sectionState(part, s);
    return state === "none" ? [] : [state === "all" ? s.title : `part of ${s.title}`];
  });
  return names.length === 0 ? "The whole course" : names.join(", ");
}

function examState(entry: Entry, day: string | null, goal: GoalSetting | null, today: string): ExamState {
  if (goal !== null) return "goal";
  if (entry.answer !== null) return "none";
  return day !== null && day < today ? "passed" : "ask";
}

export interface ViewDeps {
  db: StudyDb;
  sources: SourceStore;
  /** True while a call reads this course's files. */
  reading: (subject: string) => boolean;
}

/** A course's timetable for its page; null when there is no such course. */
export function timetableView(deps: ViewDeps, subject: string, today: string): TimetableView | null {
  const { db, sources } = deps;
  const course = db.prepare("SELECT name, in_class FROM subjects WHERE code = ?").get(subject) as { name: string; in_class: number } | undefined;
  if (course === undefined) return null;
  const record = timetableOf(db, subject);
  const files = factsFiles(db, sources, subject);
  const reading = deps.reading(subject);
  const entries = entriesOf(db, subject);
  const allGoals = readGoals(db);
  const goals = new Map(allGoals.map((g) => [g.id, g]));
  const state = dayRules(record ?? { own: null, weekOne: null }, entries);
  const sections = courseSections(db, subject);
  // In a course learned in class the topics say whether the class has covered them, and how many notes each starts.
  const pace = classPace(db, subject, today);
  const covered = new Map((pace?.topics ?? []).map((t) => [t.id, t.covered]));
  const inPlan = new Set(conceptRows(db, subject).filter((c) => c.status !== "dropped").map((c) => c.key));
  const linked = new Set(entries.flatMap((e) => (goalOf(e, goals) === null ? [] : [e.goalId as number])));
  const linkable: LinkableGoal[] = allGoals.filter((g) => !g.done && g.subjects.includes(subject) && !linked.has(g.id)).map((g) => ({ id: g.id, name: g.name, dueDate: g.dueDate }));
  const fileName = (id: string | null): string | null => {
    const r = id === null ? null : sources.record(id, subject);
    return r === null ? null : (r.fileName ?? r.title);
  };
  const row = (e: Entry): TimetableRow => {
    const day = shownDay(e, state, goalOf(e, goals));
    return { id: e.id, title: e.title, ...day, when: e.when, passage: e.passage, file: fileName(e.sourceId) };
  };
  const topic = (e: Entry): TimetableTopic => ({ ...row(e), covered: covered.get(e.id) ?? true, notes: e.concepts.filter((k) => inPlan.has(k)).length });
  const exams: TimetableExam[] = entries
    .filter((e) => e.kind === "exam")
    .map((e) => {
      const goal = goalOf(e, goals);
      const base = row(e);
      return {
        ...base,
        covers: e.covers,
        goalCovers: goalCoversWords(e.scope, sections),
        state: examState(e, base.date, goal, today),
        goal: goal === null ? null : { id: goal.id, name: goal.name },
        fileDate: goal === null ? null : e.fileDate,
        likely: base.date === null ? null : (linkable.find((g) => g.dueDate === base.date)?.id ?? null),
      };
    });
  return {
    subject,
    name: course.name,
    stage: record !== null || reading ? "made" : files.length === 0 ? "none" : planConfirmed(db, subject) ? "made" : "after-yes",
    reading,
    failure: record?.state === "failed" ? (record.failure ?? "The timetable could not be read.") : null,
    files: files.map((f) => ({ id: f.id, name: f.fileName ?? f.title })),
    own: state.own,
    askOwn: asksOwn(state, entries),
    weekOne: state.own === true && entries.some((e) => e.week !== null && e.date === null) ? state.weekOne : null,
    askWeekOne: asksWeekOne(state, entries, goals),
    today,
    inClass: course.in_class === 1,
    paced: pace !== null,
    shift: pace?.shift ?? 0,
    topics: inOrder(entries.filter((e) => e.kind === "topic").map(topic)),
    exams: inOrder(exams),
    goals: linkable,
  };
}

/** What a course's timetable waits for, for the course's banners. An exam is asked about only once the timetable itself is confirmed. */
export function timetableNeeds(db: StudyDb, subject: string, today: string): TimetableNeeds {
  const record = timetableOf(db, subject);
  if (record === null) return NO_TIMETABLE_NEEDS;
  const entries = entriesOf(db, subject);
  const rules = dayRules(record, entries);
  const goals = new Map(readGoals(db).map((g) => [g.id, g]));
  const confirm = asksOwn(rules, entries) || asksWeekOne(rules, entries, goals);
  const exams = entries.filter((e) => e.kind === "exam");
  return {
    confirm,
    exams: confirm ? 0 : exams.filter((e) => examState(e, shownDay(e, rules, goalOf(e, goals)).date, goalOf(e, goals), today) === "ask").length,
    dates: exams.filter((e) => goalOf(e, goals) !== null && e.fileDate !== null).length,
    failure: record.state === "failed" ? (record.failure ?? "The timetable could not be read.") : null,
  };
}

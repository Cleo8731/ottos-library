// The Learn mode's engine (M22): which concepts are ready to learn, writing a lesson with
// the Teacher, keeping it, and finishing it (which starts the concept).
//
// A lesson is a row in `lessons`. It is written once and kept as shown. A lesson the user
// has opened and not finished reopens where they left it, with no rewrite (M22.6), unless
// a claim it used has changed since: then a fresh lesson is written. A note is taught once, at the
// depth the course that asks the most of it needs. A course that asks more than the
// learner already knows gets a lesson that goes deeper.
import type { Clock } from "../clock.ts";
import { systemClock, timestamp } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { studyDayOf } from "../study-day.ts";
import { startedEarly } from "../librarian/in-class.ts";
import { noAnswerWords, runModelCall, type QueryFn } from "../calls/call.ts";
import { describeOutage, type Outage } from "../calls/outage.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import type { NoteStore } from "../notes/store.ts";
import { classCourses } from "../learner.ts";
import { bylineFromJson } from "../../shared/byline.ts";
import { isReady } from "../../shared/claims.ts";
import type { FinishLessonResult, LearnEntry, LearnEvent, LearnList, LessonStatus, LessonView, OpenLessonResult, WriteLessonResult } from "../../shared/learn.ts";
import { allAnswered, mergeAnswer, questionsOf, type Answers, type Lesson } from "../../shared/lesson.ts";
import type { Note } from "../../shared/notes.ts";
import type { LadderOfferPlace } from "../../shared/practice.ts";
import { aheadPicks, inCourse, isEligibleNew, nextAfterFinish, nextOfEachCourse } from "../../shared/learn-next.ts";
import { readClaims, readSourceText } from "./claims-io.ts";
import { FileValues } from "../file-values.ts";
import { claimsPath } from "../notes/paths.ts";
import { citedUses, noteVersions, refreshUses } from "./claim-uses.ts";
import { currentWork } from "./waiting-work.ts";
import { deepestTaught, type Taught } from "./taught.ts";
import { LessonAsks, lessonAsks, type AskedNotes } from "./lesson-asks.ts";
import { sourceFactsFor } from "./source-facts.ts";
import { openCodeTool, withCodeRules, type CodeChecking } from "../containers/code-tool.ts";
import { lessonLearner, type LessonLearner } from "./learner-context.ts";
import { deepestLens, isDeeper, lensesOf, type Lens } from "../librarian/lenses.ts";
import { notePlaces, placesIn, type NotePlace } from "../librarian/sections.ts";
import { unfinishedSplitIds } from "../librarian/state.ts";
import type { Depth } from "../../shared/courses.ts";
import { knownIdeas } from "./course-ideas.ts";
import { buildLesson, lessonShape, type EarlierLesson, type LessonContext, type LessonLens, type NoteContext } from "./lesson-shape.ts";
import { lessonPlans, planRanks, teachingOrder } from "./order.ts";
import { lessonPrompt } from "./prompt.ts";
import { TEACHER_SKILL } from "./skill.ts";
import { lessonFigures, withoutFigures } from "../../shared/figures.ts";
import { marksIn } from "../figures/asks.ts";
import type { TextFigures } from "../figures/figures.ts";
import { LESSON_FIGURE_ABOUT, lessonFigurePlaces, lessonFigureText } from "./lesson-figures.ts";

export interface LessonServiceDeps {
  db: StudyDb;
  studyDir: string;
  notes: NoteStore;
  clock?: Clock;
  /** The model query function; a test passes a fake (see the call layer). */
  query?: QueryFn;
  env?: Record<string, string>;
  tempRoot?: string;
  timeoutMs?: number;
  /**
   * The user's plan usage. With it, no lesson is written ahead while the usage stop holds (plan-usage.ts).
   * A lesson the user asks for (by opening it, or with Write lesson) is written even past the stop, because
   * the user pressed for it (the user, 2026-11-28); Claude's own limit still refuses it.
   */
  usage?: PlanUsage;
  /** Decides whether a lesson's call gets the `run_code` tool (RD-60); without it no lesson does. */
  codeChecking?: CodeChecking;
  /** What the lesson is told of the learner; by default what they saved. */
  learner?: () => LessonLearner;
  /** Told about progress while a lesson is written, and when the list changes. */
  onEvent?: (event: LearnEvent) => void;
  /** How many lessons to keep written ahead in the courses the app teaches (Settings > Advanced); `WRITE_AHEAD` when not given. */
  ahead?: () => number;
  /** How many to keep written ahead in courses learned in class (Settings > Advanced); `CLASS_WRITE_AHEAD` when not given. */
  aheadInClass?: () => number;
  /** Called once a lesson is finished and the concept is started; the app takes a backup here. */
  onFinished?: (info: { lessonId: number; noteId: string; title: string }) => void;
  /** Where the finished lesson's page offers to plan Practice ladders, for the lesson's course and concept (the Practice planner's `ladderOffer`). */
  ladderOffer?: (course: string, noteId: string) => LadderOfferPlace | null;
  /** The Librarian's side of "Write all": it brings forward the notes of lessons that cannot be written yet, and puts them back. */
  askedNotes?: AskedNotes;
  /** The figures service: with it a lesson may ask for figures, which are drawn after the lesson is kept. Without it no lesson has one. */
  figures?: TextFigures;
}

interface LessonRow {
  id: number;
  note_id: string;
  lesson: string;
  state: "written" | "finished" | "replaced";
  opened_at: string | null;
  answers: string;
  author: string;
  written_at: string;
  /** The code of the course the lesson was written for, and the depth that course asked; null for a note no plan held. */
  course: string | null;
  depth: Depth | null;
  opened_from: string | null;
  deeper_from: string | null;
}

const ROW_FIELDS = "id, note_id, lesson, state, opened_at, answers, author, written_at, course, depth, opened_from, deeper_from";

type Written = { ok: true; lessonId: number } | { ok: false; message: string; outage?: Outage };

/** What the learner knows, and the course that asks more. */
interface Owed {
  taught: Taught;
  lens: Lens;
}

/**
 * A course needs a Deeper lesson when it asks more than the learner knows, however the note started.
 */
export function deeperOwed(db: StudyDb, places?: ReturnType<typeof lessonPlans>["places"]): Map<string, Owed> {
  const owed = new Map<string, Owed>();
  for (const [noteId, taught] of deepestTaught(db)) {
    if (places && !places.get(noteId)?.some((p) => isDeeper(p.depth, taught.depth))) continue;
    const lens = deepestLens(lensesOf(db, noteId));
    if (lens !== undefined && isDeeper(lens.depth, taught.depth)) owed.set(noteId, { taught, lens });
  }
  return owed;
}

/** A course's name as the user sees it now, by its code; null when there is no such course. */
export function courseName(db: StudyDb, code: string | null): string | null {
  if (code === null) return null;
  return (db.prepare("SELECT name FROM subjects WHERE code = ?").get(code) as { name: string } | undefined)?.name ?? null;
}

/**
 * How many lessons ahead of the user the app keeps written by default: the one they will open, and the
 * one after. Each costs a call even if never taken (the user, 2026-11-27: keep 2). The user can change it
 * in Settings > Advanced, from 0 up (the user, 2026-11-28).
 */
export const WRITE_AHEAD = 2;

/**
 * The same for a course learned in class: none. The user's class teaches it, so its lessons are written only when asked (the user,
 * 2026-12-07). The user can change it in Settings > Advanced.
 */
export const CLASS_WRITE_AHEAD = 0;

/**
 * The notes, of `noteIds`, that belong to courses learned in class only: every course whose plan holds the note is learned in class (a note
 * with no plan belongs to the course its id's code names). A note a course the app teaches also holds is written ahead as that course's.
 */
export function inClassOnly(db: StudyDb, noteIds: readonly string[]): Set<string> {
  const inClass = classCourses(db);
  const coursesOf = new Map<string, string[]>();
  for (const r of db.prepare("SELECT note_id, subject_code FROM plan_concepts WHERE status <> 'dropped'").all() as { note_id: string; subject_code: string }[]) {
    coursesOf.set(r.note_id, [...(coursesOf.get(r.note_id) ?? []), r.subject_code]);
  }
  return new Set(noteIds.filter((id) => (coursesOf.get(id) ?? [id.slice(0, id.indexOf("-"))]).every((code) => inClass.has(code))));
}

export class LessonService {
  private readonly ready = new FileValues<boolean>();
  private readonly deps: LessonServiceDeps;
  private readonly clock: Clock;
  /** Lessons being written now, by note id: a second request for the same note waits for the first. */
  private readonly writing = new Map<string, Promise<Written>>();
  private preparing: Promise<void> | undefined;
  /** The lessons asked for together, with "Write all". */
  readonly asks: LessonAsks;

  constructor(deps: LessonServiceDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? systemClock;
    this.asks = new LessonAsks({
      db: deps.db,
      clock: this.clock,
      list: () => this.list(),
      write: (entry) => this.ensureLesson(entry),
      ...(deps.askedNotes === undefined ? {} : { notes: deps.askedNotes }),
      onChange: (noteId) => deps.onEvent?.({ kind: "changed", noteId }),
    });
  }

  // ---- The list ------------------------------------------------------------------

  /** Listing lessons only needs to know whether the claims are readable. Retry missing or unreadable files. */
  private claimsReady(id: string): boolean {
    const path = claimsPath(this.deps.studyDir, id);
    try {
      const ready = this.ready.get(path, () => isReady(readClaims(this.deps.studyDir, id)));
      if (!ready) this.ready.forget(path);
      return ready;
    } catch {
      return false;
    }
  }

  /**
   * The concepts ready to learn (M22), in teaching order, an unfinished lesson first (M22.6); and apart from them the concepts marked
   * Studied before, whose lessons are optional refreshers on Learn's second tab (the user, 2026-12-07). A concept whose finished
   * lesson a course now needs taken deeper is ready to learn again, as that course's (`deeperOwed`).
   */
  list(): LearnList {
    const db = this.deps.db;
    const unfinishedSplits = unfinishedSplitIds(db);
    const notes = this.deps.notes.list().filter((n) => !unfinishedSplits.has(n.id));
    const plan = lessonPlans(db, studyDayOf(this.clock()));
    const titles = new Map([...plan.titles, ...notes.map((n) => [n.id, n.title] as const)]);
    const codes = new Map([...plan.names].map(([code, name]) => [name, code]));
    const started = this.startedIds();
    const learned = this.learnedIds();
    const owed = deeperOwed(db, plan.places);
    const places = notePlaces(db, plan.concepts);
    const coursePlaces = new Map<string, Map<string, NotePlace>>();
    const placeOf = (id: string): NotePlace | undefined => {
      const course = owed.get(id)?.lens.subject;
      if (course === undefined) return places.get(id);
      if (!coursePlaces.has(course)) coursePlaces.set(course, placesIn(db, course));
      return coursePlaces.get(course)?.get(id);
    };
    // A new tick or class can meet the requirement while the learner is partway
    // through a Deeper lesson. The answers and the option to finish stay.
    const written = db.prepare("SELECT note_id, MAX(answers <> '{}') AS begun FROM lessons WHERE state = 'written' GROUP BY note_id").all() as { note_id: string; begun: number }[];
    const underWay = new Set(written.filter((r) => r.begun).map((r) => r.note_id));
    const ready = notes.filter((n) => (!learned.has(n.id) || owed.has(n.id) || underWay.has(n.id)) && this.claimsReady(n.id));
    const byId = new Map(ready.map((n) => [n.id, n] as const));
    // A plan can name a prerequisite even when another course has yet to write it.
    // Keep it in the order so Next can offer the actual writer's Write now action.
    const candidates = new Set(byId.keys());
    for (const [id, deps] of plan.needs) {
      if (plan.writers.has(id) && (deps.size > 0 || (plan.places.get(id)?.length ?? 0) > 1)) candidates.add(id);
    }
    const needs = new Map<string, string[]>();
    for (const id of candidates) {
      const deps = new Set([...(byId.get(id)?.prerequisites ?? []), ...(plan.needs.get(id) ?? [])]);
      const missing = [...deps].filter((p) => p !== id && !started.has(p));
      needs.set(id, missing);
      for (const p of missing) if (plan.writers.has(p)) candidates.add(p);
    }
    const ranks = planRanks(db, new Map([...owed].map(([id, o]) => [id, o.lens.subject] as const)));
    const order = teachingOrder([...candidates].map((id) => ({ id, prerequisites: needs.get(id) ?? [] })), ranks);
    const withoutLesson = this.startedWithoutLesson();
    const startedBy = new Map([...withoutLesson].filter(([id]) => !owed.has(id)));

    const rows = new Map<string, LessonRow>();
    for (const { note_id: id } of written) {
      if (!byId.has(id)) continue;
      const row = this.currentRow(id, owed.get(id)?.taught.depth);
      if (row !== undefined) rows.set(id, row);
    }
    // Unfinished lessons come first, the one opened earliest at the top (M22.6). A lesson counts
    // as unfinished once the user has answered a question in it: opening it to look, and leaving,
    // must not hold back the subject's other lessons (the lesson is kept, so it reopens just the same).
    const openedAt = (id: string): string => {
      const row = rows.get(id);
      return row !== undefined && row.answers !== "{}" ? (row.opened_at ?? "") : "";
    };
    const unfinished = order.filter((id) => openedAt(id) !== "").sort((a, b) => openedAt(a).localeCompare(openedAt(b)));
    const sorted = [...unfinished, ...order.filter((id) => !unfinished.includes(id))];
    // A Studied before lesson under way holds back no other lesson, and waits for none: the user knows the concept already, so the
    // lessons after it do not build on this lesson.
    const holding = unfinished.filter((id) => startedBy.get(id) !== "studied");

    // A lesson under way belongs to the course the learner was following, including when
    // the lesson itself was written for another course or is an outside prerequisite.
    const subjectOf = (id: string): string => {
      const row = rows.get(id);
      const followed = row?.opened_from != null && openedAt(id) !== "" ? plan.names.get(row.opened_from) : undefined;
      return followed ?? owed.get(id)?.lens.subjectName ?? byId.get(id)?.subject ?? plan.places.get(id)?.[0]?.subject ?? "";
    };
    const asks = lessonAsks(db);
    const entryOf = (id: string): LearnEntry => {
      const row = rows.get(id);
      const by = startedBy.get(id) ?? null;
      const deeper = owed.get(id);
      const subject = subjectOf(id);
      const courseCode = codes.get(subject);
      const noteToWrite = plan.writers.get(id);
      let status: LessonStatus = "none";
      if (this.writing.has(id)) status = "writing";
      else if (row !== undefined) status = unfinished.includes(id) ? "in_progress" : "written";
      const blocker = (name: string) => {
        const other = status === "in_progress" || by === "studied" ? undefined : holding.find((u) => subjectOf(u) === name);
        return { waitsFor: other === undefined ? null : (titles.get(other) ?? other), waitsForId: other ?? null };
      };
      const courses = plan.places.get(id)
        ?.filter((p) => deeper === undefined || isDeeper(p.depth, deeper.taught.depth))
        .map((p) => ({ ...p, ...blocker(p.subject), waitsForClass: by === null ? p.waitsForClass : null }));
      // Only a wait common to all the courses still needing this lesson belongs on the shared entry.
      const waitsForClass = status === "in_progress" && row?.opened_from != null
        ? courses?.find((p) => p.courseCode === row.opened_from)?.waitsForClass ?? null
        : courses?.every((p) => p.waitsForClass !== null) ? courses[0]?.waitsForClass ?? null : null;
      const prerequisites = needs.get(id) ?? [];
      return {
        id,
        title: titles.get(id) ?? id,
        subject,
        ...(courseCode === undefined ? {} : { courseCode }),
        ...(courses === undefined ? {} : { courses }),
        ...(noteToWrite === undefined ? {} : { noteToWrite }),
        section: placeOf(id)?.section ?? null,
        chapter: placeOf(id)?.chapter ?? null,
        status,
        ...(status === "none" && asks.has(id) ? { asked: asks.get(id) ?? null } : {}),
        prerequisites,
        buildsOn: prerequisites.map((p) => titles.get(p) ?? p),
        ...blocker(subject),
        startedBy: by,
        waitsForClass,
        deeper: deeper === undefined ? null : { from: deeper.taught.depth, fromCourse: courseName(db, deeper.taught.course), to: deeper.lens.depth },
      };
    };
    // A Studied before concept whose lesson is under way is listed with the unfinished lessons, at the top of Learn, not on its tab.
    const onStudiedTab = (id: string): boolean => startedBy.get(id) === "studied" && !unfinished.includes(id);
    return {
      entries: sorted.filter((id) => !onStudiedTab(id)).map(entryOf),
      studiedBefore: sorted.filter(onStudiedTab).map(entryOf),
      startedCount: started.size,
    };
  }

  // ---- Opening, answering, finishing -----------------------------------------------

  /** Opens a concept's lesson: the kept one, or a new one written now. Marks it opened. */
  async open(noteId: string, courseCode?: string): Promise<OpenLessonResult> {
    const entry = this.entryOf(noteId, courseCode);
    if (entry === undefined) return { ok: false, message: "This concept is not ready to learn, or you have started it already." };
    this.asks.takeOver(noteId);
    if (entry.waitsFor !== null) return { ok: false, message: `Finish your lesson on ${entry.waitsFor} first.` };

    const written = await this.ensureLesson(entry);
    if (!written.ok) return { ok: false, message: written.message };
    const row = this.row(written.lessonId);
    if (row === undefined) return { ok: false, message: "The lesson could not be found." };
    const followed = courseCode !== undefined && entry.courseCode === courseCode ? courseCode : row.answers === "{}" ? null : row.opened_from;
    if (row.opened_from !== followed) {
      this.deps.db.prepare("UPDATE lessons SET opened_from = ? WHERE id = ?").run(followed, row.id);
      row.opened_from = followed;
    }
    if (row.opened_at === null) {
      const at = this.clock();
      this.deps.db.prepare("UPDATE lessons SET opened_at = ? WHERE id = ?").run(timestamp(at), row.id);
      logEvent(this.deps.db, "lesson_opened", { lessonId: row.id, noteId }, this.clock);
      this.deps.onEvent?.({ kind: "changed", noteId });
    }
    return { ok: true, view: this.viewOf(row) };
  }

  /**
   * Saves the user's answers. A first try once given stays: it is the answer the app counts. Later tries after a miss are added
   * after it until the question is done (`mergeAnswer`); an answer for a question that is not in the lesson, or of the wrong
   * shape, is dropped.
   */
  saveAnswers(lessonId: number, answers: unknown): boolean {
    const row = this.row(lessonId);
    if (row === undefined || row.state !== "written" || typeof answers !== "object" || answers === null) return false;
    const lesson = JSON.parse(row.lesson) as Lesson;
    const kept = JSON.parse(row.answers) as Answers;
    for (const q of questionsOf(lesson)) {
      const merged = mergeAnswer(q, kept[q.id], (answers as Record<string, unknown>)[q.id]);
      if (merged !== undefined) kept[q.id] = merged;
    }
    this.deps.db.prepare("UPDATE lessons SET answers = ? WHERE id = ?").run(JSON.stringify(kept), lessonId);
    return true;
  }

  /**
   * Finishing a lesson starts the concept (the record milestone 2 schedules reviews from)
   * and keeps the lesson as shown, with the answers given. Every question must be answered.
   */
  finish(lessonId: number): FinishLessonResult {
    const row = this.row(lessonId);
    if (row === undefined || row.state !== "written") return { ok: false, message: "This lesson is not open." };
    const lesson = JSON.parse(row.lesson) as Lesson;
    if (!allAnswered(lesson, JSON.parse(row.answers) as Answers)) return { ok: false, message: "Answer the questions first." };

    const before = this.entryOf(row.note_id, row.opened_from ?? undefined);
    const at = this.clock();
    const db = this.deps.db;
    let startedNow = false;
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE lessons SET state = 'finished', finished_at = ?, finished_study_day = ? WHERE id = ?").run(timestamp(at), studyDayOf(at), lessonId);
      // A concept is started once; a lesson on a concept its class or a Studied before mark started (or a second lesson, later) does
      // not move its start, so its reviews stay as they were.
      startedNow =
        Number(
          db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'lesson', ?)").run(row.note_id, timestamp(at), studyDayOf(at), lessonId).changes,
        ) > 0;
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    logEvent(db, "lesson_finished", { lessonId, noteId: row.note_id }, this.clock);
    this.deps.onFinished?.({ lessonId, noteId: row.note_id, title: lesson.conceptTitle });
    this.deps.onEvent?.({ kind: "changed", noteId: row.note_id });
    // The next lesson is the same course's (shared/learn-next.ts): the user chose the course by opening this lesson.
    const next = nextAfterFinish(before, this.list());
    // A prerequisite outside the course being followed may have ladders only in the writing course.
    const offer = (code: string | null) => code === null ? null : this.deps.ladderOffer?.(code, row.note_id) ?? null;
    const ladders = offer(row.opened_from) ?? (row.opened_from === row.course ? null : offer(row.course));
    return {
      ok: true,
      next: next === null ? null : { id: next.id, title: next.title, ...(next.neededFor === undefined ? {} : { neededFor: next.neededFor }) },
      course: before?.subject ?? null,
      ...(before?.courseCode === undefined ? {} : { courseCode: before.courseCode }),
      started: startedNow,
      ladders,
    };
  }

  // ---- Writing ahead ---------------------------------------------------------------

  /**
   * Writes the lessons the user will open next, in the background (so they rarely wait). In the courses the app teaches, as many as the
   * setting (`WRITE_AHEAD` by default) of the courses' next lessons, taken a course at a time (`aheadPicks`): each course's next, then
   * each course's second, `first` (the course just studied) before the others. In courses learned in class the same with their own
   * setting (`CLASS_WRITE_AHEAD`, none by default), optional lessons included, since such a course's lessons are all optional. A lesson
   * already written counts toward the number; one with no lesson, and none the model declined, is written. One run at a time; a failure
   * stops the run (the user sees it when they open the lesson, not before).
   */
  prepareAhead(first?: string): Promise<void> {
    this.preparing ??= (async () => {
      const db = this.deps.db;
      // A lesson the model declined keeps its place but is not sent again by itself (the user's own ask still tries it).
      const declined = new Set((db.prepare("SELECT note_id FROM lesson_declines").all() as { note_id: string }[]).map((r) => r.note_id));
      // Nothing is written ahead for a Studied before concept, a lesson under way, or one that waits for an unfinished lesson.
      const list = this.list().entries;
      const ready = new Set(list.filter((e) => e.noteToWrite === undefined).map((e) => e.id));
      const entries = list.filter((e) => ready.has(e.id) && e.prerequisites?.every((id) => ready.has(id)) !== false && e.startedBy !== "studied" && e.status !== "in_progress" && e.waitsFor === null);
      const inClass = inClassOnly(db, [...ready]);
      const order = (db.prepare("SELECT name FROM subjects ORDER BY position, code").all() as { name: string }[]).map((r) => r.name);
      const next = nextOfEachCourse(list).filter((e) => e.noteToWrite === undefined && !inClass.has(e.id));
      const rest = entries.filter((e) => !inClass.has(e.id) && isEligibleNew(e) && !next.some((n) => n.id === e.id));
      const taught = aheadPicks([...next, ...rest], this.deps.ahead?.() ?? WRITE_AHEAD, order, first);
      const fromClass = aheadPicks(entries.filter((e) => inClass.has(e.id)), this.deps.aheadInClass?.() ?? CLASS_WRITE_AHEAD, order, first);
      for (const entry of [...taught, ...fromClass]) {
        if (entry.status !== "none" || declined.has(entry.id)) continue;
        // Nothing is written ahead while the usage stop holds; a lesson the user asks for is still written.
        if ((await this.usageStop()) !== null) break;
        const written = await this.ensureLesson(entry);
        if (!written.ok) break;
      }
    })().finally(() => {
      this.preparing = undefined;
    });
    return this.preparing;
  }

  /**
   * "Write lesson": writes one concept's lesson now, at the user's ask, without opening it (the way to
   * get a lesson when none are written ahead). It is written even past the usage stop, because the user
   * pressed for it; the answer says why when the lesson could not be written.
   */
  async write(noteId: string): Promise<WriteLessonResult> {
    const entry = this.entryOf(noteId);
    if (entry === undefined) return { ok: false, message: "This concept is not ready to learn, or you have started it already." };
    this.asks.takeOver(noteId);
    const written = await this.ensureLesson(entry);
    return written.ok ? { ok: true } : { ok: false, message: written.message };
  }

  // ---- Internals -------------------------------------------------------------------

  /** The plain sentence that says why no lesson may be written ahead now (the usage stop), or null when one may. */
  private async usageStop(): Promise<string | null> {
    const usage = this.deps.usage;
    if (usage === undefined) return null;
    const stop = await usage.stopFor(resolveSetting(this.deps.db, "teacher").model);
    return stop === null ? null : usage.describe(stop, "lesson");
  }

  /** The concept's entry, on either list (ready to learn, or Studied before), or undefined when Learn does not list it. */
  private entryOf(noteId: string, courseCode?: string): LearnEntry | undefined {
    const list = this.list();
    const entry = list.entries.find((e) => e.id === noteId) ?? list.studiedBefore.find((e) => e.id === noteId);
    if (entry?.noteToWrite !== undefined) return undefined;
    if (entry === undefined || courseCode === undefined) return entry;
    const name = courseName(this.deps.db, courseCode);
    return name === null ? entry : inCourse(entry, courseCode, name);
  }

  /** The concepts started with no lesson, by their class or by a Studied before mark, with which of the two. */
  private startedWithoutLesson(): Map<string, "class" | "early" | "studied"> {
    const early = startedEarly(this.deps.db, studyDayOf(this.clock()));
    const rows = this.deps.db.prepare("SELECT note_id, how FROM concept_starts WHERE how IN ('class', 'studied')").all() as { note_id: string; how: "class" | "studied" }[];
    return new Map(rows.map((r) => [r.note_id, r.how === "class" && early.has(r.note_id) ? "early" : r.how] as const));
  }

  private startedIds(): Set<string> {
    return new Set((this.deps.db.prepare("SELECT note_id FROM concept_starts").all() as { note_id: string }[]).map((r) => r.note_id));
  }

  /**
   * The notes Learn no longer lists: those started by a lesson or a split, and those started with no lesson (by their class or a
   * Studied before mark) once the user has finished a lesson on them. Until then such a concept stays listed, for the user who wants
   * its lesson: one of a course learned in class with the concepts ready to learn, one marked Studied before on its own tab.
   */
  private learnedIds(): Set<string> {
    const rows = this.deps.db
      .prepare("SELECT note_id FROM concept_starts WHERE how NOT IN ('class', 'studied') UNION SELECT note_id FROM lessons WHERE finished_at IS NOT NULL")
      .all() as { note_id: string }[];
    return new Set(rows.map((r) => r.note_id));
  }

  private row(id: number): LessonRow | undefined {
    return this.deps.db.prepare(`SELECT ${ROW_FIELDS} FROM lessons WHERE id = ?`).get(id) as LessonRow | undefined;
  }

  /**
   * The note's kept lesson that is still good: written and not finished, with its cited claims still current. A lesson using a
   * changed claim is replaced. So is one nobody has answered in that was written for a lower depth than the note now needs (a course
   * planned since asks more of it, or its depth was raised), so the lesson written in its place serves every course, and one nobody has
   * opened that goes deeper than any course now asks for. A lesson the learner has seen is never made shallower.
   */
  private currentRow(noteId: string, earlier?: Depth): LessonRow | undefined {
    const rows = this.deps.db.prepare(`SELECT ${ROW_FIELDS} FROM lessons WHERE note_id = ? AND state = 'written' ORDER BY id DESC`).all(noteId) as unknown as LessonRow[];
    const needed = rows.length === 0 ? undefined : deepestLens(lensesOf(this.deps.db, noteId))?.depth;
    const wrongDepth = (row: LessonRow): boolean =>
      row.answers === "{}" && row.depth !== null && needed !== undefined && (isDeeper(needed, row.depth) || (row.opened_at === null && isDeeper(row.depth, needed)));
    let good: LessonRow | undefined;
    for (const row of rows) {
      const changedStart = row.answers === "{}" && row.deeper_from !== (earlier ?? null);
      if (good === undefined && !wrongDepth(row) && !changedStart && currentWork(this.deps.db, this.deps.studyDir, "lessons", row.id)) good = row;
      else this.deps.db.prepare("UPDATE lessons SET state = 'replaced' WHERE id = ?").run(row.id);
    }
    return good;
  }

  private viewOf(row: LessonRow): LessonView {
    const lesson = JSON.parse(row.lesson) as Lesson;
    return {
      lessonId: row.id,
      noteId: row.note_id,
      ...(row.opened_from === null ? {} : { courseCode: row.opened_from }),
      // A kept lesson holds the name its course had when it was written; the page shows the name that course has now.
      lesson: { ...lesson, subject: courseName(this.deps.db, row.course) ?? this.deps.notes.read(row.note_id)?.subject ?? lesson.subject },
      byline: bylineFromJson(row.author, row.written_at),
      depth: row.depth,
      answers: JSON.parse(row.answers) as Answers,
    };
  }

  /** The kept lesson for a note, or a new one written now; two requests for one note share one writing. */
  private ensureLesson(entry: LearnEntry): Promise<Written> {
    const noteId = entry.id;
    const kept = this.currentRow(noteId, entry.deeper?.from);
    if (kept !== undefined) return Promise.resolve({ ok: true, lessonId: kept.id });
    let running = this.writing.get(noteId);
    if (running === undefined) {
      running = this.writeLesson(noteId).finally(() => {
        this.writing.delete(noteId);
        this.deps.onEvent?.({ kind: "changed", noteId });
      });
      this.writing.set(noteId, running);
      this.deps.onEvent?.({ kind: "changed", noteId });
    }
    return running;
  }

  /** The note and the notes it builds on, as the Teacher may see them. Null when the note is gone. */
  private contextFor(noteId: string): LessonContext | null {
    const { studyDir, notes } = this.deps;
    const noteContext = (note: Note): NoteContext | null => {
      const claims = readClaims(studyDir, note.id);
      return claims === null
        ? null
        : { id: note.id, title: note.title, subject: note.subject, terms: note.terms, prerequisites: note.prerequisites, body: note.body, sources: note.sources, claims };
    };
    const note = notes.read(noteId);
    const concept = note === null ? null : noteContext(note);
    if (note === null || concept === null) return null;
    const cited = new Map<string, NoteContext>([[concept.id, concept]]);
    for (const id of note.prerequisites) {
      const prerequisite = notes.read(id);
      const context = prerequisite === null ? null : noteContext(prerequisite);
      if (context !== null) cited.set(id, context);
    }
    const facts = sourceFactsFor(studyDir, cited.values());
    const lens = this.lensFor(noteId);
    const earlier = lens === undefined ? undefined : this.earlierFor(noteId, lens.depth);
    const ideas = knownIdeas(this.deps.db, notes, [noteId]);
    return {
      concept,
      notes: cited,
      readSource: (sourceId) => readSourceText(studyDir, sourceId),
      ...facts,
      ...(lens === undefined ? {} : { lens }),
      ...(earlier === undefined ? {} : { earlier }),
      ...(ideas === undefined ? {} : { ideas }),
    };
  }

  /** The course a note's lesson is written for: the one that asks the most of it (`deepestLens`), with the other courses that hold it. */
  private lensFor(noteId: string): LessonLens | undefined {
    const lenses = lensesOf(this.deps.db, noteId);
    const chosen = deepestLens(lenses);
    if (chosen === undefined) return undefined;
    const others = lenses.filter((l) => l !== chosen).map((l) => l.subjectName);
    return { course: chosen.subjectName, subject: chosen.subject, depth: chosen.depth, depthReason: chosen.depthReason, whyHere: chosen.whyHere, otherCourses: others };
  }

  /** The starting point for the new depth. Only a real lesson can supply an earlier text. */
  private earlierFor(noteId: string, depth: Depth): EarlierLesson | undefined {
    const taught = deepestTaught(this.deps.db, noteId).get(noteId);
    if (taught === undefined || !isDeeper(depth, taught.depth)) return undefined;
    const course = courseName(this.deps.db, taught.course);
    if (taught.how !== "lesson") return { how: taught.how, depth: taught.depth, course };
    if (taught.lessonId === null) return undefined;
    const row = this.row(taught.lessonId);
    if (row === undefined) return undefined;
    return { how: "lesson", depth: taught.depth, course, text: withoutFigures(lessonFigureText(JSON.parse(row.lesson) as Lesson)) };
  }

  private async writeLesson(noteId: string): Promise<Written> {
    const { db, studyDir } = this.deps;
    const emit = (event: LearnEvent): void => this.deps.onEvent?.(event);
    const fail = (message: string, outage?: Outage): Written => {
      logEvent(db, "lesson_failed", { noteId, message }, this.clock);
      emit({ kind: "failed", noteId, message });
      return { ok: false, message, ...(outage === undefined ? {} : { outage }) };
    };

    emit({ kind: "stage", noteId, stage: "reading" });
    const read = this.contextFor(noteId);
    if (read === null) return fail("The note could not be read, or it is not ready to study yet.");
    const versions = noteVersions(studyDir, read.notes.keys());
    // Which figures the lesson may use is looked at once, before the call: a new one only while one can be drawn.
    const figures = this.deps.figures;
    const ctx: LessonContext = figures === undefined ? read : { ...read, figures: { canDraw: await figures.ready(), offers: figures.offers([...read.notes.keys()]) } };
    const learner = (this.deps.learner ?? ((): LessonLearner => lessonLearner(db, ctx.lens === undefined ? [] : [ctx.lens.subject])))();

    emit({ kind: "stage", noteId, stage: "writing" });
    // The deepest lens sets the depth. A shared lesson may also check an example for another holder.
    const code = await openCodeTool({ db, clock: this.clock, ...(this.deps.codeChecking === undefined ? {} : { codeChecking: this.deps.codeChecking }) }, [noteId], "teacher");
    const result = await runModelCall(
      {
        db,
        clock: this.clock,
        ...(this.deps.query === undefined ? {} : { query: this.deps.query }),
        ...(this.deps.env === undefined ? {} : { env: this.deps.env }),
        ...(this.deps.tempRoot === undefined ? {} : { tempRoot: this.deps.tempRoot }),
        ...(this.deps.timeoutMs === undefined ? {} : { timeoutMs: this.deps.timeoutMs }),
        ...(this.deps.usage === undefined ? {} : { usage: this.deps.usage }),
      },
      {
        job: "teacher",
        system: withCodeRules(TEACHER_SKILL, code),
        prompt: lessonPrompt(ctx, learner),
        shape: lessonShape(ctx, () => emit({ kind: "stage", noteId, stage: "rewriting" }), code?.runs),
        ...(code === null ? {} : { tools: code.tools }),
      },
    );
    if (!result.ok) {
      if (result.outage !== undefined) return fail(describeOutage(result.outage), result.outage);
      if (result.outcome === "declined") {
        // Kept so that writing ahead does not send it again (`prepareAhead`); the call layer's sentence names the model and the way on.
        db.prepare("INSERT INTO lesson_declines (note_id, declined_at, message) VALUES (?, ?, ?) ON CONFLICT (note_id) DO UPDATE SET declined_at = excluded.declined_at, message = excluded.message").run(noteId, timestamp(this.clock()), result.reason);
        return fail(result.reason);
      }
      if (result.outcome === "timeout") return fail("Writing the lesson took too long and was stopped. Try again.");
      const none = noAnswerWords(result);
      if (none !== null) return fail(`${none} Try again; the details are in the log.`);
      if (result.outcome === "refused_shape") return fail("The lesson did not pass the app's checks, even after a rewrite. Try again; the details are in the log.");
      return fail(`The lesson could not be written: ${result.reason}`);
    }

    db.prepare("DELETE FROM lesson_declines WHERE note_id = ?").run(noteId);
    const lesson = buildLesson(result.value, ctx);
    const uses = citedUses(versions, noteId, lesson);
    if (!refreshUses(studyDir, uses)) return this.writeLesson(noteId);
    const at = this.clock();
    const saved = db
      .prepare("INSERT INTO lessons (note_id, note_hash, note_uses, written_at, study_day, call_id, author, lesson, state, course, depth, deeper_from) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'written', ?, ?, ?)")
      .run(noteId, uses[noteId]!.hash, JSON.stringify(uses), timestamp(at), studyDayOf(at), result.callId, JSON.stringify(result.author), JSON.stringify(lesson), ctx.lens?.subject ?? null, ctx.lens?.depth ?? null, ctx.earlier?.depth ?? null);
    const lessonId = Number(saved.lastInsertRowid);
    logEvent(db, "lesson_written", { lessonId, noteId, callId: result.callId }, this.clock);
    if (figures !== undefined) {
      // The lesson is kept; its figures are drawn afterwards, and the page shows each as it is drawn.
      const asked = figures.resolve(result.value.figures ?? [], marksIn(lessonFigurePlaces(result.value.blocks).parts));
      const subject = ctx.lens?.subject ?? (noteId.startsWith("lib-") ? "" : noteId.slice(0, noteId.indexOf("-")));
      figures.keep(lessonFigures(lessonId), { subject, title: lesson.conceptTitle, about: LESSON_FIGURE_ABOUT, text: lessonFigureText(lesson) }, asked);
    }
    return { ok: true, lessonId };
  }
}

export type ReplaceLessonResult =
  | { ok: true; lessonId: number; noteId: string; title: string; answered: number }
  | { ok: false; message: string };

/**
 * Marks a written, unfinished lesson as replaced, so the app's normal path (the Learn list,
 * opening the concept, writing ahead) writes a fresh lesson for the note the next time it is
 * asked. Used to try a new lesson design on a lesson that was already written. A finished
 * lesson is the user's record and is never replaced; one already replaced has nothing to do.
 * The answers given in the replaced lesson stay in its row but are not carried to the new one.
 */
export function markLessonReplaced(db: StudyDb, lessonId: number, clock: Clock = systemClock): ReplaceLessonResult {
  const row = db.prepare("SELECT id, note_id, lesson, state, answers FROM lessons WHERE id = ?").get(lessonId) as
    | { id: number; note_id: string; lesson: string; state: LessonRow["state"]; answers: string }
    | undefined;
  if (row === undefined) return { ok: false, message: `There is no lesson ${lessonId}.` };
  if (row.state === "finished") return { ok: false, message: `Lesson ${lessonId} is finished, so it is kept as it was. Only a written, unfinished lesson can be replaced.` };
  if (row.state === "replaced") return { ok: false, message: `Lesson ${lessonId} is already replaced.` };
  const title = (JSON.parse(row.lesson) as Lesson).conceptTitle;
  const answered = Object.keys(JSON.parse(row.answers) as Answers).length;
  db.prepare("UPDATE lessons SET state = 'replaced' WHERE id = ? AND state = 'written'").run(lessonId);
  logEvent(db, "lesson_replaced", { lessonId, noteId: row.note_id, answered }, clock);
  return { ok: true, lessonId, noteId: row.note_id, title, answered };
}

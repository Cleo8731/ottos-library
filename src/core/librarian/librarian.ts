// The Librarian: plans each subject's course, waits for the user's yes, then writes the
// notes in the background (M28, M31, M33).
//
// All of its state is in SQLite (state.ts), so closing the app and opening it later carries
// on where it stopped. The writing queue is the `plan_concepts` table: after the yes every
// concept is a shell (in the Library and the graph, note not written), and the next ones in
// teaching order are released to the queue until NOTES_AHEAD notes are written ahead of the
// user (ahead.ts). A released concept is written when everything it depends on (its
// prerequisites, its parent idea, and an earlier concept that sets up a detail for it) is
// written. A few notes are written at a time. When the plan's usage limit is reached the
// Librarian pauses, and tries again after the reset time (or half an hour later when the
// reset time is not known).
import { noAnswerWords, type CallDeps, type CallResult } from "../calls/call.ts";
import type { JobName } from "../calls/jobs.ts";
import { providerOf } from "../calls/models.ts";
import { programErrorText } from "../calls/failure.ts";
import { describeOutage, OUTAGE_WAIT_MS, outagePause, type Outage } from "../calls/outage.ts";
import type { PlanUsage, UsageStop } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { learnerContext, type LearnerContext } from "../learner.ts";
import { modelWriter, type NoteStore } from "../notes/store.ts";
import { moveSplitSkills, skillsForSplit } from "../practice/split.ts";
import type { PageDeps } from "../sources/page.ts";
import { ownPageIds, ownPagesOf, type OwnPage } from "../sources/own-pages.ts";
import { factsOnlyIds, isUnsorted, materialRows, readableBy, settledRoles } from "../materials/uses.ts";
import { cleanText, copyKey } from "../../shared/locate-quote.ts";
import { locateQuote } from "../sources/quote.ts";
import type { SourceRecord, SourceStore } from "../sources/store.ts";
import { CLAIM_ANCHOR } from "../../shared/claims.ts";
import { withoutFigures } from "../../shared/figures.ts";
import type { CoursePlan, Depth, PlanAddition, PlanConcept, PlanEdits, PlanImprovement, PlanPart, PlanPassage } from "../../shared/courses.ts";
import { DEPTHS } from "../../shared/courses.ts";
import type { MaterialsResult } from "../../shared/materials.ts";
import { nextToAsk, notesAhead, notesForMarks, notesNeeded, pendingNotes, shellsQueuedNotesNeed, waitingFor, type ConceptRef, type CourseRows } from "./ahead.ts";
import { improvedNote, runImprove, type ImproveInput } from "./improve-note.ts";
import { additionRow, additionRows, insertAddition, markAdditionsSeen, putIn, setAddition, takeOut, type AdditionRow } from "./note-additions.ts";
import { importedSize, runImportedPlanner, runMorePlanner, type CourseSoFar } from "./imported.ts";
import { libraryIndex, libraryLayout, readNoteTool } from "./library-index.ts";
import { lensesOf } from "./lenses.ts";
import { conceptsOf, knownSections, proposalProblems, tidySections } from "./plan.ts";
import { proposal, type Proposal } from "./at-yes.ts";
import { comparisonRequest, libraryChange } from "./compare.ts";
import { runPlanner, planSize, type PlanSize } from "./planner.ts";
import { carriedEdits, mergedPlan, refineMarks, runRefine as runRefinePlanner, runTaughtMore } from "./refine.ts";
import { choicesOf, type PassageNote } from "./sifting.ts";
import { OTHER_SECTION, conceptPlaces, courseSections, plannedSections } from "./sections.ts";
import { markConceptStudied, markStudied, startIfStudied, studiedConceptKeys } from "./studied.ts";
import { setInClass, startClassNotes, startIfInClass, type ClassEffect } from "./in-class.ts";
import { startSplit } from "../teach/taught.ts";
import { classCourses } from "../learner.ts";
import {
  addRefineFiles,
  clearRefineFiles,
  filesRead,
  conceptRow,
  conceptRows,
  courseForwardLinks,
  gapFileIds,
  getPause,
  getUsageStopped,
  insertConcept,
  insertConceptBefore,
  insertMore,
  insertPassageChoices,
  insertRefine,
  moreRows,
  nextUrgent,
  noEdits,
  openMore,
  openRefine,
  otherHolders,
  passageChoices,
  planRow,
  planRows,
  queuedConcepts,
  refineFiles,
  refineRow,
  refineRows,
  repairsOrNull,
  savePlanReady,
  setConceptState,
  setPause,
  setUsageStopped,
  startedNoteIds,
  updateMore,
  updatePlan,
  updateRefine,
  type ConceptRow,
  type Pause,
  type RefineRow,
  type UsageStopped,
} from "./state.ts";
import { askDepthReview, depthInput, depthReviews, forgetDepthReview, runDepthReview, setDepthReview, settleDepthReview } from "./depths.ts";
import { refineBlocked } from "./view.ts";
import { runTrim, trimContext, trimmedFigures } from "./trim.ts";
import { resultOf, runWriter, type WriterCheckContext, type WriterDeps, type WriterInput } from "./writer.ts";
import { courseNumbers, forgetAtOnceWhenDone, isAtOnce, setAskedAtOnce, WRITE_CONCURRENCY } from "./at-once.ts";
import { GENERAL_NOTE_PREFIX } from "../../shared/subject-codes.ts";

export { WRITE_CONCURRENCY } from "./at-once.ts";
/** The keys among these that the plan has. */
const knownKeys = (keys: string | readonly string[], concepts: readonly { key: string }[]): string[] => {
  const asked = new Set(typeof keys === "string" ? [keys] : keys);
  return concepts.filter((c) => asked.has(c.key)).map((c) => c.key);
};

/**
 * A note is started at most this many times: the first, and one more by itself, but only after a
 * passing failure (the call layer's outcome "error": a dropped connection or a crashed process).
 * A refused answer or a timeout would hit the same wall again, so those are shown at once with
 * Try again and Drop. A note takes 35 to 58 seconds (measured 2026-11-24), so one more start is cheap.
 * A plan, a plan for new pages and a refine are never started again by itself: a plan took 1,465
 * seconds on 42 pages (measured 2026-11-26). The user presses Plan again or Try again.
 */
const AUTOMATIC_STARTS = 2;
/** The longest a planned passage may run, in characters, when it is shown to the writer. */
const PASSAGE_CHARS = 1800;

export interface LibrarianOptions {
  db: StudyDb;
  notes: NoteStore;
  sources: SourceStore;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock">;
  clock?: Clock;
  page?: PageDeps;
  concurrency?: number;
  /**
   * The user's plan usage. With it, a job that runs on Claude is not started while the 5-hour window or a
   * weekly window that counts for its model is at or over the user's percent (plan-usage.ts); without it
   * the Librarian pauses only when Claude refuses. It is also given to every call, which reports its
   * rate-limit messages and its readings at start and end to it.
   */
  usage?: PlanUsage;
  /** A course size that replaces the usual one (for development runs). */
  planSize?: PlanSize;
  /**
   * Sorts the files of a course that nobody has sorted yet (Materials), so the user sees what each is used for before the course is
   * planned from them. Without it a course is planned at once, and the planner sorts its files in its own call.
   */
  sortFiles?: (subject: string) => void;
  /** Called when a course's first plan arrives, before its yes: the plan says what each of the user's files is used for, and the course's Materials keeps that. */
  onPlanReady?: (subject: string, plan: CoursePlan) => void;
  /** Called after a course's own plan has had its yes (not a plan for pages added later): the tool finder starts then (RD-61). */
  onCourseApproved?: (subject: string) => void;
  /** A later plan or a split added concepts to an approved course. Practice makes entries for its new Apply concepts. */
  onConceptsAdded?: (subject: string) => void;
  /** The user took new depths for a course's concepts; `keys` are the ones whose depth changed. Practice gives the ones now at Apply a skill. */
  onDepthsChanged?: (subject: string, keys: string[]) => void;
  /** Called after a note has been committed to the Library. */
  onNoteCommitted?: (id: string) => void;
  /**
   * Called with the notes just started with no lesson (a "Studied before" mark, or a note written in a course learned in class): Review
   * writes their questions, Practice lists their skills.
   */
  onConceptsStarted?: (noteIds: string[]) => void;
  /** Called after the state the window shows has changed. */
  onChange?: () => void;
  /** Runs a function later; tests replace it. */
  schedule?: (run: () => void, ms: number) => { cancel(): void };
}

const defaultSchedule: NonNullable<LibrarianOptions["schedule"]> = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
};

type Job = { kind: "plan"; subject: string } | { kind: "more"; id: number; subject: string } | { kind: "refine"; id: number } | { kind: "depths"; subject: string } | { kind: "write"; row: ConceptRow } | { kind: "improve"; row: AdditionRow };

/** Shared by writers launched in one synchronous pass, never across a wait for a model or a user action. */
interface WriteBatch {
  courses: Map<string, { plan: CoursePlan; rows: ConceptRow[]; pages: OwnPage[] }>;
  library?: { id: string; title: string }[];
}

/** What a call that did not work means for the work it was doing. */
type Failure = "paused" | "retry" | "failed";

export class Librarian {
  private readonly o: LibrarianOptions;
  private readonly clock: Clock;
  private readonly concurrency: number;
  private pumping: Promise<void> | null = null;
  private again = false;
  /** Wakes the loop when new work arrives while notes are being written. */
  private nudge: (() => void) | null = null;
  private stopped = false;
  private wake: { cancel(): void } | null = null;
  private readonly runningPlans = new Set<string>();
  private readonly runningMore = new Set<number>();
  /** A retry of failed planning is a press. A fresh plan still follows the planner's normal usage checks. */
  private readonly planRetries = new Set<string | number>();
  private readonly runningRefines = new Set<number>();
  /** The courses whose depths are being gone over now. */
  private readonly runningDepths = new Set<string>();
  private readonly runningWrites = new Set<string>();
  /** The additions from extra reading that are being written now, by their ids. */
  private readonly runningImproves = new Set<number>();

  constructor(options: LibrarianOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    this.concurrency = options.concurrency ?? WRITE_CONCURRENCY;
  }

  // ---- Starting and stopping ---------------------------------------------------------

  /**
   * Picks up where the last run stopped. A note that was being written goes back to the queue (it is a
   * short job). A plan, a plan for new pages or a refine that was running is a long job (1,465 seconds
   * measured, 2026-11-26), so it is shown as stopped and the user starts it again. That includes the
   * comparison a yes started: the plan waits for the yes again.
   */
  start(): void {
    const now = this.clock();
    const stopped = (what: string): string => `The app was closed while ${what} was being made, so it stopped.`;
    for (const plan of planRows(this.o.db)) {
      if (plan.status === "planning") updatePlan(this.o.db, plan.subject, { status: "failed", note: stopped("this plan") });
    }
    for (const more of moreRows(this.o.db)) {
      if (more.status === "planning") updateMore(this.o.db, more.id, { status: "failed", note: stopped("the plan for the new pages") });
    }
    for (const refine of refineRows(this.o.db)) {
      if (refine.status !== "running") continue;
      const note = refine.confirmOnSuccess ? "The app was closed while this plan was being confirmed, so it stopped. Please confirm the plan again." : stopped("this refine");
      updateRefine(this.o.db, refine.id, { status: "failed", note, finishedAt: now });
    }
    for (const { subject, status } of depthReviews(this.o.db)) {
      if (status === "running") setDepthReview(this.o.db, subject, { status: "failed", note: "The app was closed while the depths were being gone over, so it stopped.", finishedAt: now });
    }
    for (const row of conceptRows(this.o.db)) {
      if (row.status === "writing") setConceptState(this.o.db, row.subject, row.key, { status: "queued" }, now);
    }
    for (const row of additionRows(this.o.db)) if (row.status === "writing") setAddition(this.o.db, row.id, { status: "waiting" }, now);
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    this.wake?.cancel();
    this.wake = null;
  }

  /** Starts working if there is work and the Librarian is not already at it. */
  kick(): void {
    if (this.stopped) return;
    if (this.pumping !== null) {
      this.again = true;
      this.nudge?.();
      return;
    }
    this.pumping = this.pump().finally(() => {
      this.pumping = null;
    });
  }

  /** Resolves when the Librarian has run out of work it can do now (tests wait on this). */
  async idle(): Promise<void> {
    while (this.pumping !== null) await this.pumping;
  }

  private changed(): void {
    this.o.onChange?.();
  }

  // ---- What the user can do ----------------------------------------------------------

  /** Courses were just added. One with files of the user's own waits for their look at how the files are used; the others are planned at once. */
  coursesAdded(subjects: readonly string[]): void {
    for (const subject of subjects) if (planRow(this.o.db, subject)?.status === "queued") this.waitForLook(subject);
    this.changed();
    this.kick();
  }

  /**
   * Has a course's unsorted files sorted before it is planned. False when there are none, so nothing has to be waited for. With
   * `anyFiles` a course whose files are all sorted waits for the look too.
   */
  private waitForLook(subject: string, anyFiles = false): boolean {
    if (this.o.sortFiles === undefined) return false;
    const rows = materialRows(this.o.db, subject);
    const files = this.o.sources.forSubject(subject).filter((r) => r.kind === "yours");
    const unsorted = files.some((r) => isUnsorted(rows.get(r.id) ?? null));
    if (!unsorted && !(anyFiles && files.length > 0)) return false;
    updatePlan(this.o.db, subject, { status: "files", note: null, plan: null, edits: noEdits(), marks: null, repairs: null });
    if (unsorted) this.o.sortFiles(subject);
    return true;
  }

  /** The user has looked at how the files are used: the course is planned from them, or the files that came later are. */
  planFiles(subject: string, part: PlanPart = "course"): void {
    if (part === "more") {
      const open = openMore(this.o.db, subject);
      if (open === null || open.status !== "files") return;
      const pages = this.unplannedPages(subject).filter((id) => open.pages.includes(id));
      const read = this.ownPages(subject).some((p) => pages.includes(p.id) && p.facts !== true);
      // Extra reading is read too, for what it adds to the course's notes. With neither that nor a file to teach from there is nothing
      // to plan: the files stay in the course for what they are used for, and one that is set to teach later is still new.
      if (read || open.text.trim() !== "") updateMore(this.o.db, open.id, { status: "queued", pages });
      else updateMore(this.o.db, open.id, { status: "dismissed", pages: [] });
    } else {
      if (planRow(this.o.db, subject)?.status !== "files") return;
      updatePlan(this.o.db, subject, { status: "queued" });
    }
    this.changed();
    this.kick();
  }

  // The changes below are for one concept, or for several the user has picked, whose keys come together so the plan is saved once.

  /** Changes the suggested depth of concepts (or of recommended additions) before the yes. */
  setDepth(subject: string, keys: string | readonly string[], depth: Depth, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    const known = knownKeys(keys, [...conceptsOf(plan), ...(plan.additions ?? [])]);
    if (!DEPTHS.includes(depth) || known.length === 0) return;
    this.saveEdits(subject, part, { ...edits, depth: { ...edits.depth, ...Object.fromEntries(known.map((k) => [k, depth])) } });
  }

  /** Drops concepts from the plan, or puts them back, before the yes. */
  setDropped(subject: string, keys: string | readonly string[], dropped: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    const known = knownKeys(keys, conceptsOf(plan));
    if (known.length === 0) return;
    const rest = edits.dropped.filter((k) => !known.includes(k));
    this.saveEdits(subject, part, { ...edits, dropped: dropped ? [...rest, ...known] : rest });
  }

  /** Remove or restore the whole section in this proposal. Other courses still hold their notes. */
  setSectionDropped(subject: string, section: string, dropped: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    const keys = plan.sections.find((s) => s.title === section)?.concepts.map((c) => c.key);
    if (keys === undefined) return;
    const rest = edits.dropped.filter((k) => !keys.includes(k));
    this.saveEdits(subject, part, { ...edits, dropped: dropped ? [...rest, ...keys] : rest });
  }

  /** Ticks recommended additions, or unticks them, before the yes. Only ticked additions are written. */
  setAdded(subject: string, keys: string | readonly string[], ticked: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    const known = knownKeys(keys, plan.additions ?? []);
    if (known.length === 0) return;
    const rest = edits.added.filter((k) => !known.includes(k));
    this.saveEdits(subject, part, { ...edits, added: ticked ? [...rest, ...known] : rest });
  }

  /** Ticks an unsure passage of the user's files, or unticks it, before the yes. The user's choice stands over what the planner recommends. */
  setUnsureTicked(subject: string, key: string, ticked: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    if (!(plan.unsure ?? []).some((u) => u.key === key)) return;
    const taught = edits.taught.filter((k) => k !== key);
    const leftOut = (edits.leftOut ?? []).filter((k) => k !== key);
    this.saveEdits(subject, part, { ...edits, taught: ticked ? [...taught, key] : taught, leftOut: ticked ? leftOut : [...leftOut, key] });
  }

  /**
   * Ticks or unticks a section's "Studied before" on the yes page, which sets the box of every concept in it: the ticks the user set
   * on its single concepts are cleared. The planner's mark stands for a section the user has not changed.
   */
  setStudiedTicked(subject: string, section: string, ticked: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    const keys = plan.sections.find((s) => s.title === section)?.concepts.map((c) => c.key);
    if (keys === undefined) return;
    const single = Object.fromEntries(Object.entries(edits.studiedConcepts ?? {}).filter(([key]) => !keys.includes(key)));
    this.saveEdits(subject, part, { ...edits, studied: { ...(edits.studied ?? {}), [section]: ticked }, studiedConcepts: single });
  }

  /** Ticks or unticks "Studied before" of single concepts on the yes page; the other concepts of their sections stay as they are. */
  setConceptStudiedTicked(subject: string, keys: string | readonly string[], ticked: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    const known = knownKeys(keys, conceptsOf(plan));
    if (known.length === 0) return;
    this.saveEdits(subject, part, { ...edits, studiedConcepts: { ...(edits.studiedConcepts ?? {}), ...Object.fromEntries(known.map((k) => [k, ticked])) } });
  }

  /** Ticks "Studied before" on every section of the plan on the yes page, or unticks them all. */
  setAllStudiedTicked(subject: string, ticked: boolean, part: PlanPart = "course"): void {
    const { plan, edits } = this.readyPlan(subject, part);
    this.saveEdits(subject, part, { ...edits, studied: Object.fromEntries(plan.sections.map((s) => [s.title, ticked])), studiedConcepts: {} });
  }

  /**
   * Marks a section of a course after its yes as studied before, or takes the mark back, from the course's page. Its notes already
   * written start as known; the rest are queued for writing and start as each is written.
   */
  setStudiedBefore(subject: string, section: string, studied: boolean): void {
    if (planRow(this.o.db, subject)?.status !== "approved") return;
    if (!courseSections(this.o.db, subject).some((s) => s.title === section)) return;
    this.afterMarks(subject, markStudied(this.o.db, subject, section, studied, "user", "", this.clock).started);
    this.changed();
    this.kick();
  }

  /**
   * Ticks or unticks one concept of a course after its yes as studied before, from the course's settings (the user, 2026-12-15); the
   * other concepts of its section stay as they are. Ticked, it starts as known once its note is written; unticked, the start a tick
   * made is taken back unless the user has worked on the concept since (markConceptStudied). Returns why the tick could not be saved, in
   * the user's words, or null once it is saved.
   */
  setConceptStudiedBefore(subject: string, key: string, studied: boolean): string | null {
    if (planRow(this.o.db, subject)?.status !== "approved") return "This course's plan has changed since; open the note again.";
    if (!courseSections(this.o.db, subject).some((s) => s.concepts.some((c) => c.key === key))) return "This concept is no longer in the course.";
    this.afterMarks(subject, markConceptStudied(this.o.db, subject, key, studied, this.clock).started);
    this.changed();
    this.kick();
    return null;
  }

  /**
   * Sets whether a course made from the user's pages, after its yes, is learned in class (in-class.ts): on, its written notes start now
   * and the rest are written at once; off, the starts the user has not worked on are taken back and its concepts wait for their lessons.
   */
  setInClass(subject: string, inClass: boolean): ClassEffect | null {
    if (planRow(this.o.db, subject)?.status !== "approved") return null;
    const mode = (this.o.db.prepare("SELECT mode FROM subjects WHERE code = ?").get(subject) as { mode: string } | undefined)?.mode;
    if (mode !== "course") return null;
    const effect = setInClass(this.o.db, subject, inClass, this.clock);
    if (effect.started.length > 0) this.o.onConceptsStarted?.(effect.started);
    this.changed();
    this.kick();
    return effect;
  }

  /**
   * What follows a change of "Studied before" marks (studied.ts). The notes not yet written of the concepts that now count as studied
   * are queued, with the notes they build on, so their ideas reach Review without waiting for the user to come near them in Learn. A
   * concept whose note another course writes (a reused note) has that course's note queued. Practice hears of the concepts the marks
   * started.
   */
  private afterMarks(subject: string, started: readonly string[]): void {
    const studied = studiedConceptKeys(this.o.db, subject);
    const now = this.clock();
    if (studied.size > 0) {
      for (const n of notesForMarks(this.approvedCourses(), subject, studied)) setConceptState(this.o.db, n.subject, n.key, { status: "queued" }, now);
    }
    if (started.length > 0) this.o.onConceptsStarted?.([...started]);
  }

  /** Every approved course's concept rows and forward links, for the work that follows a note's needs across courses (ahead.ts). */
  private approvedCourses(): CourseRows[] {
    return planRows(this.o.db)
      .filter((plan) => plan.status === "approved")
      .map((plan) => ({ subject: plan.subject, rows: conceptRows(this.o.db, plan.subject), forward: courseForwardLinks(this.o.db, plan.subject, plan.plan) }));
  }

  /**
   * Save the final marks in the approval transaction before starting any note. A mark on an existing
   * section stays in place. Only the new concepts get exceptions, so older starts are never toggled.
   */
  private applyPlanMarks(subject: string, effective: Proposal, now: Date): string[] {
    const db = this.o.db;
    const section = db.prepare("INSERT INTO studied_sections (subject_code, section, studied, why, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?)");
    const single = db.prepare("INSERT INTO studied_concepts (subject_code, key, studied, set_at) VALUES (?, ?, ?, ?)");
    for (const [title, mark] of effective.newMarks) {
      section.run(subject, title, mark.studied ? 1 : 0, mark.why, mark.setBy, timestamp(now));
    }
    for (const { concept, studied, exception } of effective.added) {
      if (exception) single.run(subject, concept.key, studied ? 1 : 0, timestamp(now));
    }
    const started: string[] = [];
    for (const { concept, studied } of effective.added) {
      if (studied && concept.existingNote !== null) {
        const id = startIfStudied(db, subject, concept.key, this.clock);
        if (id !== null) started.push(id);
      }
    }
    return started;
  }

  /** The plan that waits for the user's yes: the course's own, or the plan for pages added later. */
  private readyPlan(subject: string, part: PlanPart) {
    const row = part === "more" ? openMore(this.o.db, subject) : planRow(this.o.db, subject);
    if (row === null || row.status !== "ready" || row.plan === null) throw new Error("This plan is not waiting to be confirmed.");
    return { plan: row.plan, edits: row.edits, libraryIds: row.libraryIds };
  }

  private saveEdits(subject: string, part: PlanPart, edits: PlanEdits): void {
    if (part === "more") {
      const row = openMore(this.o.db, subject);
      if (row !== null) updateMore(this.o.db, row.id, { edits });
    } else {
      updatePlan(this.o.db, subject, { edits });
    }
    this.changed();
  }

  /**
   * The user's yes: the plan's concepts (and the additions they ticked) all join the Library as shells, and the
   * first ones in teaching order are released for writing (see `releaseAhead`); the rest are written as the user
   * comes close to them in Learn.
   */
  approve(subject: string, part: PlanPart = "course"): void {
    this.confirm(subject, part, "yes");
  }

  /** Run the same checks after a comparison. One yes can start at most one comparison. */
  private confirm(subject: string, part: PlanPart, step: "yes" | "compared"): void {
    const { plan, edits, libraryIds } = this.readyPlan(subject, part);
    const active = this.activeRefine(subject, part);
    if (active) throw new Error(active.confirmOnSuccess ? "The plan is being confirmed." : "This plan is being refined.");
    const effective = proposal(this.o.db, subject, plan, edits, part);
    const { kept, before } = effective;
    if (kept.length === 0) throw new Error("There are no concepts to add.");
    const problems = proposalProblems(kept, plan.forwardLinks);
    if (problems.length > 0) throw new Error(problems.join(" "));
    const index = libraryIndex(this.o.db, this.o.notes);
    if (libraryChange(this.o.db, index, libraryIds, kept).length > 0) {
      if (step === "compared") throw new Error("The Library changed again. Please confirm the plan.");
      // Leave the words and files for the learner's own refine alone.
      this.dismissFailedRefine(subject, part);
      const moreId = part === "more" ? openMore(this.o.db, subject)!.id : null;
      insertRefine(this.o.db, { subject, target: part === "more" ? "more" : "plan", moreId, text: "", sources: [], status: "queued", confirmOnSuccess: true }, this.clock());
      this.changed();
      this.kick();
      return;
    }
    const notes = new Map(index.map((n) => [n.id, n]));
    for (const c of kept) {
      const previous = before.find((r) => r.key === c.key || r.noteId === c.existingNote);
      if (previous) throw new Error(`"${c.title}" conflicts with "${previous.title}" in this course.`);
      if (c.existingNote && !notes.has(c.existingNote)) throw new Error(`The note for "${c.title}" is no longer in the Library. Please refine the plan.`);
      if (c.splitFrom && notes.get(c.splitFrom)?.written !== true) throw new Error(`"${c.title}" needs a written note to split. Please refine the plan.`);
    }
    const now = this.clock();
    // Note numbers go on from the highest the subject has, in teaching order; concepts that join
    // later go after the ones already there, so the Learn list shows them last (src/core/teach/order.ts).
    // A general note made by a split takes the next `lib-` number instead (SN-5).
    const numbers = new Map<string, number>();
    const takeNumber = (prefix: string): string => {
      const n = numbers.get(prefix) ?? this.firstFreeNumber(prefix);
      numbers.set(prefix, n + 1);
      return `${prefix}-${String(n).padStart(2, "0")}`;
    };
    const firstPosition = Math.max(-1, ...conceptRows(this.o.db, subject).map((r) => r.position)) + 1;
    const sections = new Map([...plan.sections.flatMap((s) => s.concepts.map((c) => [c.key, s.title] as const)), ...(plan.additions ?? []).flatMap((a) => (a.section == null ? [] : [[a.key, a.section] as const]))]);
    const splits: { concept: PlanConcept; noteId: string }[] = [];
    const started: string[] = [];
    this.o.db.exec("BEGIN");
    try {
      kept.forEach((c, i) => {
        const existing = c.existingNote !== null;
        const split = !existing && (c.splitFrom ?? null) !== null;
        const noteId = existing ? (c.existingNote as string) : takeNumber(split ? GENERAL_NOTE_PREFIX : subject);
        if (split) splits.push({ concept: c, noteId });
        insertConcept(
          this.o.db,
          { subject, key: c.key, noteId, section: sections.get(c.key) ?? null, position: firstPosition + i, title: c.title, depth: c.depth, depthReason: c.depthReason, entry: c, status: existing ? "existing" : "shell" },
          now,
        );
      });
      for (const s of splits) this.addSplitLenses(s.concept, s.noteId, subject, now);
      // What the yes decided about the user's own passages is what every note's writer is told.
      insertPassageChoices(this.o.db, subject, choicesOf(plan, edits, new Set(kept.map((c) => c.key))));
      if (part === "more") updateMore(this.o.db, (openMore(this.o.db, subject) as { id: number }).id, { status: "approved", approvedAt: now });
      else updatePlan(this.o.db, subject, { status: "approved", approvedAt: now });
      this.dismissFailedRefine(subject, part);
      started.push(...this.applyPlanMarks(subject, effective, now));
      this.o.db.exec("COMMIT");
    } catch (e) {
      this.o.db.exec("ROLLBACK");
      throw e;
    }
    const additionsWritten = kept.filter((c) => (plan.additions ?? []).some((a) => a.key === c.key)).length;
    logEvent(this.o.db, part === "more" ? "course_more_approved" : "course_plan_approved", { subject, concepts: kept.length, additions: additionsWritten, dropped: edits.dropped.length }, this.clock);
    // A reused note may already be written when a class first takes it on.
    this.afterMarks(subject, [...started, ...startClassNotes(this.o.db, this.clock, subject)]);
    this.changed();
    this.kick();
    // A later part of a course does not look for tools again; "Find tools again" on the card does.
    if (part === "course") this.o.onCourseApproved?.(subject);
    else {
      if (kept.some((c) => !c.splitFrom)) this.o.onConceptsAdded?.(subject);
      // Files that came while this plan was made or waited for its yes.
      this.pagesAdded(subject);
    }
  }

  /**
   * The first free note number for a prefix (a course's code, or `lib` for a general note). A number counts as taken when a
   * note file has it, when one was given out before (the notes store keeps it, so a number is never reused), or when any
   * course's plan gave it to a concept not written yet. Only notes with this prefix count: a note another course made and
   * this course reuses keeps the other course's prefix (SN-5).
   */
  private firstFreeNumber(prefix: string): number {
    const fromNotes = Number(/-(\d+)$/.exec(this.o.notes.nextId(prefix))?.[1] ?? 1);
    const reserved = conceptRows(this.o.db)
      .filter((r) => r.noteId.startsWith(`${prefix}-`))
      .map((r) => Number(/-(\d+)$/.exec(r.noteId)?.[1] ?? 0));
    return Math.max(fromNotes, ...reserved.map((n) => n + 1));
  }

  /**
   * Each older holder gets the general note in its own section at the older note's depth (SN-8). The new course writes it.
   * Practice waits for the trim to decide which concepts need new skills.
   */
  private addSplitLenses(concept: PlanConcept, noteId: string, newSubject: string, now: Date): void {
    const db = this.o.db;
    for (const old of conceptRows(db)) {
      if (old.noteId !== concept.splitFrom || old.subject === newSubject || old.status === "dropped") continue;
      const taken = new Set(conceptRows(db, old.subject).map((r) => r.key));
      let key = concept.key;
      for (let n = 2; taken.has(key); n++) key = `${concept.key}-${n}`;
      const depthReason = `Split out of "${old.title}" and taught at the same depth.`;
      const entry: PlanConcept = {
        ...concept, key, depth: old.depth, depthReason, existingNote: noteId, needs: concept.idea,
        splitFrom: null, passages: [], prerequisites: [], kindOf: null, whyHere: undefined,
      };
      insertConceptBefore(db, { subject: old.subject, key, noteId, title: concept.title, depth: old.depth, depthReason, entry, status: "existing" }, old, now);
    }
  }

  /** A failed plan, or a plan not yet approved, is planned again from the start. */
  planAgain(subject: string, part: PlanPart = "course"): void {
    if (this.activeRefine(subject, part)) return;
    if (part === "more") {
      const row = openMore(this.o.db, subject);
      if (row === null || (row.status !== "failed" && row.status !== "ready")) return;
      if (row.status === "failed") this.planRetries.add(row.id);
      updateMore(this.o.db, row.id, { status: "queued", note: null, plan: null, edits: noEdits(), marks: null, repairs: null, pages: [...new Set([...row.pages, ...this.unplannedPages(subject)])] });
    } else {
      const row = planRow(this.o.db, subject);
      if (row === null || (row.status !== "failed" && row.status !== "ready")) return;
      // A plan the user turned down starts from the look at the files again: what each is used for shapes the plan. One that failed is tried as it was.
      if (!this.waitForLook(subject, row.status === "ready")) {
        if (row.status === "failed") this.planRetries.add(subject);
        updatePlan(this.o.db, subject, { status: "queued", note: null, plan: null, edits: noEdits(), marks: null, repairs: null });
      }
    }
    this.dismissFailedRefine(subject, part);
    this.changed();
    this.kick();
  }

  /** Clears the line that says pages brought nothing new (or a plan for them that failed). Their pages stay as sources. */
  dismissMore(subject: string): void {
    const row = openMore(this.o.db, subject);
    if (row === null || (row.status !== "nothing" && row.status !== "failed")) return;
    updateMore(this.o.db, row.id, { status: "dismissed" });
    this.changed();
    // Files that came while that plan was open have waited for it.
    if (row.status === "nothing") this.pagesAdded(subject);
  }

  // ---- Pages added to an imported course -----------------------------------------------

  /**
   * A subject got files it is taught from. Only an imported course reacts: files no plan has read yet get a plan of their
   * own (a planned course just keeps them as sources that later notes read). It is made once the user has looked at how the
   * files are used and started it (planFiles), and once the course's own plan has had its yes, so it can be told which
   * concepts the course has. `files` are all the files that came together, whatever they are used for: the look shows them all.
   */
  pagesAdded(subject: string, files: readonly string[] = []): void {
    const info = learnerContext(this.o.db)?.subjects.find((s) => s.code === subject);
    const plan = planRow(this.o.db, subject);
    if (info?.mode !== "course" || plan === null) return;
    // The course's first plan has not read its pages yet, or failed: planning again reads them all.
    if (plan.status === "files" || plan.status === "queued" || plan.status === "failed") return;
    const fresh = this.unplannedPages(subject);
    if (fresh.length === 0) return;
    const open = openMore(this.o.db, subject);
    // A plan for earlier files that is being made or waits for its yes is kept, and so is a refine that waits its turn. The new files
    // wait until it is settled (confirm and dismissMore look again).
    if (open !== null && (open.status === "planning" || open.status === "ready" || (open.status === "queued" && open.text !== ""))) return;
    const pages = [...new Set([...fresh, ...files])];
    if (open === null) insertMore(this.o.db, subject, pages, "", "files");
    else if (open.status === "nothing") {
      updateMore(this.o.db, open.id, { status: "dismissed" });
      insertMore(this.o.db, subject, pages, "", "files");
    } else updateMore(this.o.db, open.id, { status: "files", pages: [...new Set([...open.pages, ...pages])], plan: null, edits: noEdits(), note: null, marks: null, repairs: null });
    this.changed();
  }

  // ---- Refining a plan -------------------------------------------------------------------------

  /**
   * Picks files of the course for its next refine: they wait for the refine instead of starting a plan of their own (a refine
   * reads them with the user's words). A file the course's plans have already read is not new, so it is left, and so is a
   * file a planner may not read (materials/uses.ts).
   */
  pickForRefine(subject: string, ids: readonly string[]): void {
    if (planRow(this.o.db, subject) === null) return;
    const open = new Set(this.refineCandidates(subject));
    const fresh = ids.filter((id) => open.has(id));
    if (fresh.length === 0) return;
    addRefineFiles(this.o.db, subject, fresh);
    this.changed();
  }

  /** Takes a file off the next refine. */
  unpickForRefine(subject: string, id: string): void {
    if (!refineFiles(this.o.db, subject).includes(id)) return;
    clearRefineFiles(this.o.db, subject, [id]);
    this.changed();
  }

  /** The course's files a refine could read that no plan or refine has read yet, the ones already picked included. */
  refineCandidates(subject: string): string[] {
    const used = filesRead(this.o.db, subject);
    return ownPageIds(this.o.sources, subject, readableBy(this.o.db, subject, "planner")).filter((id) => !used.has(id));
  }

  /** The subject's own files that a planner may read (materials/uses.ts), each with its role: course material, or gap material. */
  private ownPages(subject: string): OwnPage[] {
    return ownPagesOf(this.o.sources, subject, gapFileIds(this.o.db, subject), readableBy(this.o.db, subject, "planner"), factsOnlyIds(this.o.db, subject));
  }

  /** The refine of this plan waiting to run or running, if any. */
  private activeRefine(subject: string, part: PlanPart): RefineRow | null {
    const open = openRefine(this.o.db, subject, part);
    return open?.status === "failed" ? null : open;
  }

  /** A failed refine that the user has moved past (a yes, or a plan made again) is cleared. */
  private dismissFailedRefine(subject: string, part: PlanPart): void {
    const open = openRefine(this.o.db, subject, part);
    if (open !== null && open.status === "failed") updateRefine(this.o.db, open.id, { status: "dismissed" });
  }

  /**
   * The user's refine: their words and the files waiting on the Refine area. Before the yes of the
   * course's plan (or of a plan for later concepts) the planner reworks that plan, which stays as it
   * is, with a note that it is refining, until the refined plan replaces it. After the course's yes
   * the refine becomes a plan for later concepts, which waits for its own yes: notes already written
   * stay as they are. `part` is the plan the user refines on the screen: the course's, or the plan
   * for later concepts.
   */
  refine(subject: string, part: PlanPart, text: string): { ok: true } | { ok: false; reason: string } {
    const blocked = refineBlocked(this.o.db, subject, part);
    if (blocked !== null) return { ok: false, reason: blocked };
    const words = text.trim();
    const waiting = refineFiles(this.o.db, subject).filter((id) => this.o.sources.record(id)?.subjects.includes(subject) === true);
    if (words === "" && waiting.length === 0) return { ok: false, reason: "Write what should change, or add a file, first." };
    const now = this.clock();
    this.dismissFailedRefine(subject, part);
    const plan = planRow(this.o.db, subject) as { status: string };
    const open = openMore(this.o.db, subject);
    if (part === "course" && plan.status === "approved") {
      // After the yes: only new concepts can be added, so the refine goes to a plan for later concepts. An earlier one that
      // brought nothing new or failed is replaced; its pages are read again with this refine.
      let sources = waiting;
      if (open !== null) {
        sources = [...new Set([...(open.status === "failed" ? open.pages : []), ...waiting])];
        updateMore(this.o.db, open.id, { status: "dismissed" });
      }
      this.o.db.exec("BEGIN");
      try {
        const moreId = insertMore(this.o.db, subject, sources, words);
        insertRefine(this.o.db, { subject, target: "new", moreId, text: words, sources, status: "done" }, now);
        clearRefineFiles(this.o.db, subject);
        this.o.db.exec("COMMIT");
      } catch (e) {
        this.o.db.exec("ROLLBACK");
        throw e;
      }
    } else {
      // Before a yes: files the user gave the inbox for an imported course, which wait for the course's yes, are read by this refine instead.
      let sources = waiting;
      if (part === "course" && open !== null && open.status === "queued") {
        sources = [...new Set([...open.pages, ...waiting])];
        updateMore(this.o.db, open.id, { status: "dismissed" });
      }
      const moreId = part === "more" ? (open as { id: number }).id : null;
      this.o.db.exec("BEGIN");
      try {
        insertRefine(this.o.db, { subject, target: part === "more" ? "more" : "plan", moreId, text: words, sources, status: "queued" }, now);
        clearRefineFiles(this.o.db, subject);
        this.o.db.exec("COMMIT");
      } catch (e) {
        this.o.db.exec("ROLLBACK");
        throw e;
      }
    }
    logEvent(this.o.db, "course_refine_requested", { subject, part, words: words.length, files: waiting.length }, this.clock);
    this.changed();
    this.kick();
    return { ok: true };
  }

  /** Sends a refine that failed back for another try, with the same words and files. */
  retryRefine(subject: string, part: PlanPart): void {
    const row = openRefine(this.o.db, subject, part);
    if (row === null || row.status !== "failed" || row.confirmOnSuccess) return;
    this.planRetries.add(`refine/${row.id}`);
    updateRefine(this.o.db, row.id, { status: "queued", note: null });
    this.changed();
    this.kick();
  }

  /** Clears the line that says a refine did not work out; the plan is as it was. */
  dismissRefine(subject: string, part: PlanPart): void {
    this.dismissFailedRefine(subject, part);
    this.changed();
  }

  /** The ids of a subject's own pages that no plan has read yet. */
  private unplannedPages(subject: string): string[] {
    const covered = new Set(planRow(this.o.db, subject)?.pages ?? []);
    for (const more of moreRows(this.o.db, subject)) {
      if (more.status === "approved" || more.status === "nothing" || more.status === "dismissed") for (const id of more.pages) covered.add(id);
    }
    // The files of a refine that is waiting, running or done (its plan reads or has read them), or that failed (it can be tried again).
    for (const refine of refineRows(this.o.db, subject)) if (refine.status !== "dismissed") for (const id of refine.sources) covered.add(id);
    // Files waiting on a Refine area are for the next refine, not for a plan of their own.
    for (const id of refineFiles(this.o.db, subject)) covered.add(id);
    // Only a file a planner may read can bring new concepts: a file of problems or solutions is not planned from.
    return ownPageIds(this.o.sources, subject, readableBy(this.o.db, subject, "planner")).filter((id) => !covered.has(id));
  }

  // ---- What extra reading adds to written notes: the user strikes one, or puts it back ----

  /** Leaves an addition out, or takes it out of its note when it is in it. */
  async strikeAddition(subject: string, id: number): Promise<MaterialsResult> {
    const row = additionRow(this.o.db, id);
    if (row === null || row.subject !== subject || row.status === "struck") return { ok: true };
    if (row.status === "done" && row.change !== null) {
      const trouble = await takeOut(this.o.notes, row.noteId, row.change);
      if (trouble !== null) return { ok: false, reason: trouble };
      this.o.onNoteCommitted?.(row.noteId);
    }
    setAddition(this.o.db, id, { status: "struck", problem: null }, this.clock());
    this.changed();
    return { ok: true };
  }

  /**
   * Puts a struck addition back as it was. One that was never written, or whose place in the note is gone, is written for the note as it
   * is now; so is one that failed. The user pressed for it, so it passes the usage stop.
   */
  async addAgain(subject: string, id: number): Promise<MaterialsResult> {
    const row = additionRow(this.o.db, id);
    if (row === null || row.subject !== subject || (row.status !== "struck" && row.status !== "failed")) return { ok: true };
    const change = row.change === null ? null : await putIn(this.o.notes, row.noteId, row.change);
    if (change !== null) {
      setAddition(this.o.db, id, { status: "done", change }, this.clock());
      this.o.onNoteCommitted?.(row.noteId);
    } else {
      setAddition(this.o.db, id, { status: "waiting", change: null, problem: null, attempts: 0 }, this.clock());
      this.planRetries.add(`improve/${id}`);
      this.kick();
    }
    this.changed();
    return { ok: true };
  }

  /** The user has the list of additions on the screen. */
  additionsSeen(subject: string): void {
    if (markAdditionsSeen(this.o.db, subject)) this.changed();
  }

  /** Sends a note that failed back for another try. The user pressed for it, so it passes the usage stop. */
  retryNote(subject: string, key: string): void {
    const here = conceptRow(this.o.db, subject, key);
    const row = here?.status === "existing" ? otherHolders(this.o.db, here.noteId, subject).find((r) => r.status === "failed") : here;
    if (row?.status !== "failed") return;
    this.retryWriters([row]);
  }

  /** A shared note has just one writer, even when the press comes from a course that holds it. */
  retryFailedNotes(subject: string): void {
    const rows = conceptRows(this.o.db);
    const here = new Set(rows.filter((r) => r.subject === subject && (r.status === "existing" || r.status === "failed")).map((r) => r.noteId));
    this.retryWriters(rows.filter((r) => r.status === "failed" && here.has(r.noteId)));
  }

  /** The unwritten note's links can lead to failures in several courses. */
  retryPrerequisites(subject: string, key: string): void {
    const needed = notesNeeded(this.approvedCourses(), [{ subject, key }], ["failed"]);
    this.retryWriters(needed);
  }

  private retryWriters(rows: readonly { subject: string; key: string }[]): void {
    if (rows.length === 0) return;
    for (const { subject, key } of rows) {
      setConceptState(this.o.db, subject, key, { status: "queued", problem: null, attempts: 0, asked: true }, this.clock());
      logEvent(this.o.db, "note_retry", { subject, key }, this.clock);
    }
    this.changed();
    this.kick();
  }

  /**
   * "Write now": a shell (or a note waiting its turn) goes to the front of the writing queue. The notes it
   * builds on, in its course or another, are released with it and go first, because a note is written only after
   * the notes it builds on. These come on top of the notes kept ahead, so they may pass `NOTES_AHEAD` for a while.
   * They are marked asked, so they start past the usage stop (`mayStart`).
   */
  writeNow(subject: string, key: string): void {
    const row = conceptRow(this.o.db, subject, key);
    if (row === null || (row.status !== "shell" && row.status !== "queued")) return;
    const now = this.clock();
    const urgent = nextUrgent(this.o.db);
    // Shells it needs are released; a note already released is moved up with the notes it still waits for.
    for (const n of notesNeeded(this.approvedCourses(), [{ subject, key }], ["shell", "queued"])) setConceptState(this.o.db, n.subject, n.key, { status: "queued", urgent, asked: true }, now);
    logEvent(this.o.db, "note_write_now", { subject, key }, this.clock);
    this.changed();
    this.kick();
  }

  /**
   * "Write all" on lessons whose notes are not written yet (teach/lesson-asks.ts): those notes go to the front of the queue in
   * teaching order, with the notes they build on, as with Write now. For each note given, the notes this asked for that nobody
   * had asked for before, so they can be put back when the user gives the lessons up.
   */
  bringNotesForward(noteIds: readonly string[]): Map<string, ConceptRef[]> {
    const brought = new Map<string, ConceptRef[]>();
    if (noteIds.length === 0) return brought;
    const courses = this.approvedCourses();
    const asked = new Set(courses.flatMap((c) => c.rows.filter((r) => r.asked).map((r) => `${r.subject}/${r.key}`)));
    const urgent = nextUrgent(this.o.db);
    const now = this.clock();
    const taken = new Set<string>();
    for (const id of noteIds) {
      const fresh: ConceptRef[] = [];
      for (const n of notesNeeded(courses, this.holdersOf(courses, [id]), ["shell", "queued"])) {
        const name = `${n.subject}/${n.key}`;
        if (taken.has(name)) continue;
        taken.add(name);
        setConceptState(this.o.db, n.subject, n.key, { status: "queued", urgent, asked: true }, now);
        if (!asked.has(name)) fresh.push(n);
      }
      brought.set(id, fresh);
    }
    logEvent(this.o.db, "notes_brought_forward", { lessons: noteIds.length, notes: taken.size }, this.clock);
    this.changed();
    this.kick();
    return brought;
  }

  /** The other way: these notes leave the queue, unless a lesson still asked for (`keepFor`, by note id) needs them. */
  putNotesBack(notes: readonly ConceptRef[], keepFor: readonly string[]): void {
    const courses = this.approvedCourses();
    const needed = new Set(notesNeeded(courses, this.holdersOf(courses, keepFor), ["queued"]).map((n) => `${n.subject}/${n.key}`));
    const now = this.clock();
    let count = 0;
    for (const { subject, key } of notes) {
      const row = conceptRow(this.o.db, subject, key);
      if (row === null || row.status !== "queued" || needed.has(`${subject}/${key}`)) continue;
      setConceptState(this.o.db, subject, key, { status: "shell", asked: false, urgent: 0 }, now);
      count++;
    }
    if (count === 0) return;
    logEvent(this.o.db, "notes_put_back", { count }, this.clock);
    this.changed();
    this.kick();
  }

  /** One row that holds each of these notes; the note's writer is found from it (`notesNeeded`). */
  private holdersOf(courses: readonly CourseRows[], noteIds: readonly string[]): ConceptRef[] {
    const wanted = new Set(noteIds);
    const found = new Map<string, ConceptRef>();
    for (const c of courses) for (const r of c.rows) if (r.status !== "dropped" && wanted.has(r.noteId) && !found.has(r.noteId)) found.set(r.noteId, { subject: c.subject, key: r.key });
    return [...found.values()];
  }

  /**
   * "Write more now": the next `count` notes of an approved course that nobody asked for yet, in teaching
   * order, are asked for: notes keeping-ahead queued first, then shells. They are marked asked, so they start
   * past the usage stop, as everything the user presses does (the user, 2026-11-28). They keep teaching order
   * (no "Write now" number), so a note asked for with Write now still goes first. Each press adds the next
   * notes to those already asked for; the box on Home says how many are asked for and can put them back.
   * `atOnce`: how many of this course's notes the user wants written at the same time. The latest press's number holds for the
   * course's notes until those it asked for are written, beside the notes of other courses (at-once.ts).
   */
  writeMore(subject: string, count: number, atOnce?: number): void {
    if (planRow(this.o.db, subject)?.status !== "approved" || count < 1) return;
    const forward = courseForwardLinks(this.o.db, subject);
    const keys = nextToAsk(conceptRows(this.o.db, subject), count, forward);
    if (keys.length === 0) return;
    const now = this.clock();
    for (const key of keys) setConceptState(this.o.db, subject, key, { status: "queued", asked: true }, now);
    if (atOnce !== undefined && isAtOnce(atOnce)) setAskedAtOnce(this.o.db, subject, atOnce);
    logEvent(this.o.db, "notes_write_more", { subject, asked: count, released: keys.length, ...(atOnce === undefined ? {} : { atOnce }) }, this.clock);
    this.changed();
    this.kick();
  }

  /**
   * "Put them back": the notes Write more now asked for that have not started are shells again. Notes being
   * written finish; notes asked for with Write now stay. Keeping-ahead then releases the notes it keeps ahead,
   * as if Write more now had not been pressed. Returns how many went back.
   */
  putBackMore(subject: string): number {
    const now = this.clock();
    const back = conceptRows(this.o.db, subject).filter((r) => r.status === "queued" && r.asked && r.urgent === 0);
    for (const r of back) setConceptState(this.o.db, subject, r.key, { status: "shell", asked: false }, now);
    if (back.length === 0) return 0;
    forgetAtOnceWhenDone(this.o.db);
    logEvent(this.o.db, "notes_put_back", { subject, count: back.length }, this.clock);
    this.changed();
    this.kick();
    return back.length;
  }

  /** Drop just this course's placement. A shared shell keeps a writer and a failed note keeps its Try again action. */
  dropNote(subject: string, key: string): void {
    const db = this.o.db;
    const row = conceptRow(db, subject, key);
    if (row === null || row.status === "done" || row.status === "writing" || row.status === "dropped") return;
    const others = otherHolders(db, row.noteId, subject);
    if (row.status === "existing" && !others.some((r) => r.status === "failed")) return;
    const next = others.find((r) => r.status === "existing");
    const now = this.clock();
    db.exec("BEGIN");
    try {
      if (row.status !== "existing" && next !== undefined) {
        const entry = this.transferEntry(row, next);
        setConceptState(db, next.subject, next.key, { entry, status: row.status, attempts: row.attempts, problem: row.problem, urgent: row.urgent, asked: row.asked }, now);
        const choices = passageChoices(db, subject).filter((p) => p.conceptKey === key).map((p) => ({ ...p, conceptKey: next.key }));
        insertPassageChoices(db, next.subject, choices);
      }
      setConceptState(db, subject, key, { status: "dropped", asked: false, urgent: 0, problem: null }, now);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    logEvent(db, "concept_dropped", { subject, key }, this.clock);
    this.changed();
    this.kick();
  }

  /** Keep the receiving course's key, depth and reason. Resolve links from the old plan before leaving its key space. */
  private transferEntry(writer: ConceptRow, holder: ConceptRow): PlanConcept {
    const old = writer.entry;
    const rows = new Map(conceptRows(this.o.db, writer.subject).map((r) => [r.key, r]));
    const resolve = (ref: string): string | null => {
      const row = rows.get(ref);
      return row?.status === "dropped" ? null : row?.noteId ?? ref;
    };
    const passages = [...old.passages, ...holder.entry.passages];
    const forward = courseForwardLinks(this.o.db, writer.subject);
    const earlier = forward.filter((f) => f.later === writer.key).map((f) => f.earlier);
    return {
      ...holder.entry,
      existingNote: null,
      splitFrom: old.splitFrom ?? null,
      idea: old.idea,
      kind: old.kind,
      keyInsight: old.keyInsight,
      terms: [...new Set([...old.terms, ...holder.entry.terms])],
      passages: [...new Map(passages.map((p) => [`${p.source}|${copyKey(p.startsWith)}`, p])).values()],
      prerequisites: [...new Set([...old.prerequisites, ...earlier].flatMap((p) => resolve(p) ?? []))],
      kindOf: old.kindOf === null ? null : resolve(old.kindOf),
    };
  }

  /** Tries again now instead of waiting out a pause. */
  resumeNow(): void {
    const wasUsageStop = getPause(this.o.db)?.why === "usage_stop";
    setPause(this.o.db, null);
    setUsageStopped(this.o.db, {});
    this.changed();
    // A usage stop is judged on a new reading, not on the one that stopped it.
    if (wasUsageStop && this.o.usage !== undefined) void this.o.usage.refreshAll().then(() => this.kick());
    else this.kick();
  }

  /** The user changed the usage percents: a stop held at the old ones is judged again at once. */
  usageSettingsChanged(): void {
    if (getPause(this.o.db)?.why === "usage_stop") setPause(this.o.db, null);
    setUsageStopped(this.o.db, {});
    this.changed();
    this.kick();
  }

  // ---- The loop ----------------------------------------------------------------------

  private async pump(): Promise<void> {
    do {
      this.again = false;
      await this.runUntilIdle();
    } while (this.again && !this.stopped);
  }

  private async runUntilIdle(): Promise<void> {
    const flying = new Set<Promise<void>>();
    for (;;) {
      this.again = false;
      // Looked at on every round, so a lesson finished meanwhile (or a note dropped) brings the next note forward at once.
      if (!this.stopped) this.releaseAhead();
      // The usage reading is made before the pause is looked at, because the pause can change while it is read.
      if (!this.stopped) await this.readUsageIfNeeded();
      const pause = this.activePause();
      // An outage pauses every job. The app's own usage stop is judged job by job instead: a job on Codex, or on
      // a model whose windows are not full, is not held back by it.
      if (!this.stopped && (pause === null || pause.why === "usage_stop")) {
        const judged = new Map<JobName, UsageStop | null>();
        const batch: WriteBatch = { courses: new Map() };
        for (const job of this.jobs((job) => this.mayStart(job, judged))) {
          const run = this.run(job, batch).finally(() => flying.delete(run));
          flying.add(run);
        }
        this.settleUsageStops(judged);
      }
      if (flying.size === 0) break;
      // A yes given while notes are being written starts its notes at once, not after one of these ends.
      const nudged = new Promise<void>((resolve) => {
        this.nudge = resolve;
      });
      await Promise.race([...flying, nudged]);
      this.nudge = null;
    }
    this.armWake();
  }

  /**
   * Keeps each approved course's notes written ahead of the user: when fewer than NOTES_AHEAD of its notes are
   * written (or on their way) and not started in Learn, the next shells in teaching order are released to the
   * writing queue (ahead.ts). A course learned in class has every shell released at once: its concepts do not wait
   * for the user in Learn. Then the shells that queued notes wait on are released too, in any course, so no queued note waits on a
   * note nobody writes (shellsQueuedNotesNeed). Releasing only changes a concept's status; the writing follows the usual rules.
   */
  private releaseAhead(): void {
    const started = startedNoteIds(this.o.db);
    const inClass = classCourses(this.o.db);
    const now = this.clock();
    let released = 0;
    const courses = this.approvedCourses();
    for (const course of courses) {
      for (const { subject, key } of notesAhead(courses, course, started, inClass.has(course.subject))) {
        setConceptState(this.o.db, subject, key, { status: "queued" }, now);
        released++;
      }
    }
    const needed = shellsQueuedNotesNeed(released === 0 ? courses : this.approvedCourses());
    for (const { subject, key } of needed) setConceptState(this.o.db, subject, key, { status: "queued" }, now);
    released += needed.length;
    if (released > 0) this.changed();
  }

  /** The pause that still holds now, clearing one whose time has passed. */
  private activePause(): Pause | null {
    const pause = getPause(this.o.db);
    if (pause === null) return null;
    if (pause.until !== null && Date.parse(pause.until) <= this.clock().getTime()) {
      setPause(this.o.db, null);
      this.changed();
      return null;
    }
    return pause;
  }

  // ---- The usage stop ------------------------------------------------------------------

  /** The job name a piece of work calls the model by, which settles the model and so the provider. */
  private jobNameOf(job: Job): JobName {
    return job.kind === "write" || job.kind === "improve" ? "note_writer" : "course_planner";
  }

  /**
   * Makes sure the usage reading of each provider that something waiting to start runs on is fresh, so the
   * stop is judged on a reading no older than a minute (plan-usage.ts). A reading that cannot be made
   * means no stop: the app then pauses only when the provider refuses.
   */
  private async readUsageIfNeeded(): Promise<void> {
    const pause = getPause(this.o.db);
    if (this.o.usage === undefined || (pause !== null && pause.why !== "usage_stop")) return;
    const usage = this.o.usage;
    const names = new Set([...this.candidates()].map((job) => this.jobNameOf(job)));
    const providers = new Set([...names].map((name) => providerOf(resolveSetting(this.o.db, name).model)));
    await Promise.all([...providers].map((provider) => usage.ensureFresh(provider)));
  }

  /**
   * Whether this job may start now. A job the usage stop holds back is left queued and noted in `judged`.
   * A note the user asked for (Write now and the notes it builds on, Write more now, Try again) starts even
   * past the stop, because the user pressed for it (the user, 2026-11-28). The stop is still judged, so the
   * notice for the other notes stays. Claude's own limit is an outage pause and holds these too.
   */
  private mayStart(job: Job, judged: Map<JobName, UsageStop | null>): boolean {
    const name = this.jobNameOf(job);
    if (this.o.usage === undefined) return true;
    if (!judged.has(name)) judged.set(name, this.o.usage.stopNow(resolveSetting(this.o.db, name).model));
    if (judged.get(name) === null) return true;
    if (job.kind === "plan") return this.planRetries.has(job.subject);
    if (job.kind === "more") return this.planRetries.has(job.id);
    if (job.kind === "refine") return this.planRetries.has(`refine/${job.id}`);
    if (job.kind === "improve") return this.planRetries.has(`improve/${job.row.id}`);
    if (job.kind === "depths") return this.planRetries.has(`depths/${job.subject}`);
    return job.row.asked;
  }

  /**
   * Keeps what the screen shows of the usage stop in line with the jobs just judged: the jobs held back (for
   * their cards) and the pause that tells the user why and until when. Work that was not judged this time
   * (nothing of that job was waiting) keeps its earlier entry until its time passes. An outage's pause is never
   * replaced; the stop is shown again once it is over.
   */
  private settleUsageStops(judged: ReadonlyMap<JobName, UsageStop | null>): void {
    const usage = this.o.usage;
    if (usage === undefined || judged.size === 0) return;
    const now = this.clock().getTime();
    const held = getUsageStopped(this.o.db);
    const next: UsageStopped = {};
    for (const [name, entry] of Object.entries(held)) if (!judged.has(name as JobName) && Date.parse(entry.until) > now) next[name] = entry;
    for (const [name, stop] of judged) if (stop !== null) next[name] = { until: stop.until, text: usage.describe(stop, "librarian") };
    if (JSON.stringify(next) !== JSON.stringify(held)) {
      setUsageStopped(this.o.db, next);
      this.changed();
    }
    const longest = Object.values(next).sort((a, b) => Date.parse(b.until) - Date.parse(a.until))[0];
    const pause = getPause(this.o.db);
    if (pause !== null && pause.why !== "usage_stop") return;
    if (longest === undefined) {
      if (pause !== null) {
        setPause(this.o.db, null);
        this.changed();
      }
      return;
    }
    if (pause !== null && pause.until === longest.until && pause.text === longest.text) return;
    setPause(this.o.db, { until: longest.until, why: "usage_stop", text: longest.text });
    if (pause === null) logEvent(this.o.db, "librarian_paused", { why: "usage_stop", until: longest.until }, this.clock);
    this.changed();
  }

  private armWake(): void {
    this.wake?.cancel();
    this.wake = null;
    const pause = getPause(this.o.db);
    if (pause === null || pause.until === null || this.stopped) return;
    const wait = Math.max(1000, Date.parse(pause.until) - this.clock().getTime());
    this.wake = (this.o.schedule ?? defaultSchedule)(() => this.kick(), wait);
  }

  /** The pieces of work that could start now, most urgent first: plans, notes in teaching order, then additions to written notes. Nothing is marked as running. */
  private *candidates(): Generator<Job> {
    const db = this.o.db;
    const plannerFree = () => this.runningPlans.size + this.runningMore.size + this.runningRefines.size + this.runningDepths.size < 2;
    if (plannerFree()) {
      const plans = db.prepare("SELECT s.code FROM subjects s JOIN course_plans p ON s.code = p.subject_code WHERE p.status = 'queued' ORDER BY s.position").all() as { code: string }[];
      for (const { code } of plans) if (plannerFree() && !this.runningPlans.has(code)) yield { kind: "plan", subject: code };
      // A refine of a plan that waits for its yes: the user is looking at that plan.
      const refines = db.prepare("SELECT id FROM course_refines WHERE status = 'queued' AND target <> 'new' ORDER BY id").all() as { id: number }[];
      for (const { id } of refines) if (plannerFree() && !this.runningRefines.has(id)) yield { kind: "refine", id };
      // A course's depths, gone over because the user asked for it: the list is what they wait for.
      for (const { subject, status } of depthReviews(db)) if (status === "queued" && plannerFree() && !this.runningDepths.has(subject)) yield { kind: "depths", subject };
      // Pages added later are planned once the course's own plan has had its yes, so the planner can be told what the course has.
      const later = db.prepare(`SELECT m.id, m.subject_code FROM course_more m JOIN course_plans p USING(subject_code)
        WHERE m.status = 'queued' AND p.status = 'approved' ORDER BY m.id`).all() as { id: number; subject_code: string }[];
      for (const more of later) if (plannerFree() && !this.runningMore.has(more.id)) yield { kind: "more", id: more.id, subject: more.subject_code };
    }
    yield* this.writes();
    yield* this.improves();
  }

  /** What extra reading adds to written notes, one at a time for a note, in the app's own number of writers that new notes leave free. */
  private *improves(): Generator<Job> {
    const waiting = additionRows(this.o.db).filter((a) => a.status === "waiting" && !this.runningImproves.has(a.id));
    if (waiting.length === 0) return;
    const busy = new Set(conceptRows(this.o.db).flatMap((r) => (r.status === "writing" ? [r.noteId, r.entry.splitFrom] : [])));
    for (const a of additionRows(this.o.db)) if (this.runningImproves.has(a.id)) busy.add(a.noteId);
    for (const row of waiting) {
      if (this.runningWrites.size + this.runningImproves.size >= this.concurrency) return;
      if (busy.has(row.noteId) || this.o.notes.read(row.noteId) === null) continue;
      yield { kind: "improve", row };
      if (this.runningImproves.has(row.id)) busy.add(row.noteId);
    }
  }

  /** The notes that could be written now, in each course's own number of writers. */
  private *writes(): Generator<Job> {
    const db = this.o.db;
    const queued = db.prepare(`SELECT s.code FROM subjects s JOIN course_plans p ON s.code = p.subject_code
      WHERE p.status = 'approved' AND EXISTS (SELECT 1 FROM plan_concepts c WHERE c.subject_code = s.code AND c.status = 'queued')
      ORDER BY s.position`).all() as { code: string }[];
    if (queued.length === 0) return;
    // A course with a number of the user's own (while notes it asked for are left) writes that many of its notes at once; the other
    // courses share the app's own number. Each pool fills apart, so one course's notes never hold up another's (the user, 2026-12-20).
    const own = courseNumbers(this.o.db);
    const poolOf = (subject: string): string => (own.has(subject) ? subject : "");
    const capOf = (pool: string): number => (pool === "" ? this.concurrency : (own.get(pool) as number));
    const busy = new Map<string, number>();
    for (const id of this.runningWrites) {
      const pool = poolOf(id.slice(0, id.indexOf("/")));
      busy.set(pool, (busy.get(pool) ?? 0) + 1);
    }
    const free = (subject: string): boolean => (busy.get(poolOf(subject)) ?? 0) < capOf(poolOf(subject));
    // Notes the user asked for ("Write now") go first, the latest ask first; the rest follow teaching order.
    const writes: ConceptRow[] = [];
    // A note another course holds and has not written yet is waited for, also by a course that only reuses it.
    const available = queued.filter(({ code }) => free(code));
    if (available.length === 0) return;
    const all = conceptPlaces(db);
    const pending = pendingNotes(all);
    for (const { code } of available) {
      const rows = all.filter((r) => r.subject === code);
      const byKey = new Map(rows.map((r) => [r.key, r]));
      const forward = courseForwardLinks(db, code);
      for (const row of queuedConcepts(db, code)) {
        if (this.runningWrites.has(`${row.subject}/${row.key}`)) continue;
        // A key with no row is a note the Library already has, or a concept the user dropped.
        if (waitingFor(row, forward, byKey, pending).length === 0) writes.push(row);
      }
    }
    // The sort keeps the order of equal numbers, so notes nobody asked for stay in teaching order.
    for (const row of writes.sort((a, b) => b.urgent - a.urgent)) {
      if (!free(row.subject)) continue;
      yield { kind: "write", row };
      // A usage check only looks. Count a slot only if the caller actually started the writer.
      if (this.runningWrites.has(`${row.subject}/${row.key}`)) {
        const pool = poolOf(row.subject);
        busy.set(pool, (busy.get(pool) ?? 0) + 1);
      }
    }
  }

  /** Starting a write leaves its dependants waiting, so one pass over the queue can fill every free slot. */
  private *jobs(allow: (job: Job) => boolean): Generator<Job> {
    for (const job of this.candidates()) {
      if (!allow(job)) continue;
      if (job.kind === "plan") {
        this.planRetries.delete(job.subject);
        this.runningPlans.add(job.subject);
      } else if (job.kind === "more") {
        this.planRetries.delete(job.id);
        this.runningMore.add(job.id);
      } else if (job.kind === "refine") {
        this.planRetries.delete(`refine/${job.id}`);
        this.runningRefines.add(job.id);
      } else if (job.kind === "depths") {
        this.planRetries.delete(`depths/${job.subject}`);
        this.runningDepths.add(job.subject);
      } else if (job.kind === "improve") {
        this.planRetries.delete(`improve/${job.row.id}`);
        this.runningImproves.add(job.row.id);
      } else this.runningWrites.add(`${job.row.subject}/${job.row.key}`);
      yield job;
    }
  }

  private async run(job: Job, batch: WriteBatch): Promise<void> {
    try {
      if (job.kind === "plan") await this.runPlan(job.subject);
      else if (job.kind === "more") await this.runMore(job.id);
      else if (job.kind === "refine") await this.runRefine(job.id);
      else if (job.kind === "depths") await this.runDepths(job.subject);
      else if (job.kind === "improve") await this.runImprove(job.row);
      else await this.runWrite(job.row, batch);
    } catch (e) {
      // A bug or a full disk: the work is marked failed with the reason, and the Librarian goes on.
      // After stop() the app is closing and the database may already be shut; the work is picked up at the next start.
      const reason = e instanceof Error ? e.message : String(e);
      try {
        if (job.kind === "plan") updatePlan(this.o.db, job.subject, { status: "failed", note: programErrorText(e, "Planning") });
        else if (job.kind === "more") updateMore(this.o.db, job.id, { status: "failed", note: programErrorText(e, "Planning") });
        else if (job.kind === "refine") updateRefine(this.o.db, job.id, { status: "failed", note: programErrorText(e, "The refine"), finishedAt: this.clock() });
        else if (job.kind === "depths") setDepthReview(this.o.db, job.subject, { status: "failed", note: programErrorText(e, "Going over the depths"), finishedAt: this.clock() });
        else if (job.kind === "improve") setAddition(this.o.db, job.row.id, { status: "failed", problem: programErrorText(e, "Adding to this note") }, this.clock());
        else setConceptState(this.o.db, job.row.subject, job.row.key, { status: "failed", problem: programErrorText(e, "Writing this note") }, this.clock());
        logEvent(this.o.db, "librarian_error", { job: job.kind, reason }, this.clock);
      } catch (inner) {
        if (!this.stopped) throw inner;
      }
    } finally {
      if (job.kind === "plan") this.runningPlans.delete(job.subject);
      else if (job.kind === "more") this.runningMore.delete(job.id);
      else if (job.kind === "refine") this.runningRefines.delete(job.id);
      else if (job.kind === "depths") this.runningDepths.delete(job.subject);
      else if (job.kind === "improve") this.runningImproves.delete(job.row.id);
      else this.runningWrites.delete(`${job.row.subject}/${job.row.key}`);
      if (!this.stopped) {
        if (job.kind === "write") forgetAtOnceWhenDone(this.o.db);
        this.changed();
      }
    }
  }

  private callDeps(): CallDeps {
    return { ...this.o.call, db: this.o.db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) };
  }

  // ---- Failures ----------------------------------------------------------------------

  /** Records a pause for an outage, and says whether the call was one. */
  private pauseFor(outage: Outage): void {
    const now = this.clock().getTime();
    const { until: ends, text } = outagePause(outage, now);
    const until = ends ?? now + OUTAGE_WAIT_MS;
    const existing = getPause(this.o.db);
    // Several calls in flight can hit the same limit; the latest reset time wins.
    // The app's own usage stop does not count here: an outage pauses every job, which the stop does not.
    if (existing !== null && existing.why !== "usage_stop" && existing.until !== null && Date.parse(existing.until) >= until) return;
    setPause(this.o.db, { until: new Date(until).toISOString(), why: outage.why, text });
    logEvent(this.o.db, "librarian_paused", { why: outage.why, until: new Date(until).toISOString() }, this.clock);
  }

  /**
   * What a failed note-writing call means: an outage pauses everything and the note waits; a passing
   * failure ("error") is started once more; any other failure (a refused answer, a timeout) is shown.
   */
  private failure(result: Extract<CallResult<unknown>, { ok: false }>, starts: number): { kind: Failure; text: string } {
    if (result.outage !== undefined) {
      this.pauseFor(result.outage);
      return { kind: "paused", text: describeOutage(result.outage) };
    }
    const text = plainReason(result.outcome, result.reason);
    return { kind: starts < AUTOMATIC_STARTS && result.outcome === "error" ? "retry" : "failed", text };
  }

  /**
   * What a failed plan, plan for new pages or refine tells the user. It is never started again by
   * itself, so an outage (which still pauses the notes) shows its plain text beside the button that does.
   */
  private longJobFailure(result: Extract<CallResult<unknown>, { ok: false }>): string {
    const { outage } = result;
    if (outage === undefined) {
      const reason = plainReason(result.outcome, result.reason);
      // A plan the app could not repair is not lost: the planner's last answer is in the study record.
      return result.outcome === "refused_shape" ? `${reason} The planner's answer is kept in your study record (model call number ${result.callId}).` : reason;
    }
    this.pauseFor(outage);
    return describeOutage(outage);
  }

  // ---- Planning ----------------------------------------------------------------------

  private async runPlan(subject: string): Promise<void> {
    const learner = learnerContext(this.o.db);
    if (learner === null) throw new Error("the first run is not done");
    const subjectInfo = learner.subjects.find((s) => s.code === subject);
    if (subjectInfo === undefined) throw new Error(`no subject ${subject}`);
    const own = this.ownPages(subject);
    const imported = subjectInfo.mode === "course";
    // Gap files only fill gaps and a syllabus only lists topics, so an imported course needs course material of its own to be made from.
    if (imported && !own.some((p) => !p.forGaps && p.facts !== true)) {
      updatePlan(this.o.db, subject, { status: "failed", note: "This course is made from your pages, and it has none to teach from yet. Give it files on its Materials first." });
      return;
    }
    const index = libraryIndex(this.o.db, this.o.notes);
    updatePlan(this.o.db, subject, { status: "planning", note: null, libraryIds: index.map((n) => n.id) });
    // The planner reads every file the subject has, so none waits for a refine any more. A gap file stays gap material.
    clearRefineFiles(this.o.db, subject);
    this.changed();
    const layout = libraryLayout(this.o.db);
    const readNote = readNoteTool(this.o.db, this.o.notes);
    // The planner reads every file anyway, so it also says what each file nobody has sorted is used for; no call is made for that alone.
    const rows = materialRows(this.o.db, subject);
    const sortFiles = own.filter((p) => isUnsorted(rows.get(p.id) ?? null)).map((p) => p.id);
    const sortRoles = settledRoles(this.o.db, subject, rows);
    const result = imported
      ? await runImportedPlanner({ call: this.callDeps(), sources: this.o.sources, readNote }, { learner, subject: subjectInfo, index, layout, pages: own, size: importedSize(this.o.planSize), sortFiles, sortRoles })
      : await runPlanner(
          { call: this.callDeps(), sources: this.o.sources, readNote, ...(this.o.page === undefined ? {} : { page: this.o.page }) },
          { learner, subject: subjectInfo, index, layout, size: planSize(this.o.planSize), ownPages: own, sortFiles, sortRoles },
        );
    if (result.ok) {
      // The files this plan read are the ones given to it; a file that comes later is for a refine, or (an imported course) a plan of its own.
      const pages = own.map((p) => p.id);
      const plan = tidySections(result.value);
      savePlanReady(this.o.db, subject, { plan, callId: result.callId, pages, repairs: result.repairs, at: this.clock() });
      this.o.onPlanReady?.(subject, plan);
      logEvent(this.o.db, "course_plan_ready", { subject, concepts: conceptsOf(plan).length, additions: (plan.additions ?? []).length, repaired: result.repairs?.problems.length ?? 0 }, this.clock);
      return;
    }
    updatePlan(this.o.db, subject, { status: "failed", note: `The course plan did not work out. ${this.longJobFailure(result)}` });
  }

  /** Plans the concepts that pages added to an imported course bring, given what the course already has. */
  private async runMore(id: number): Promise<void> {
    const row = moreRows(this.o.db).find((m) => m.id === id);
    if (row === undefined) return;
    const { subject } = row;
    const learner = learnerContext(this.o.db);
    if (learner === null) throw new Error("the first run is not done");
    const subjectInfo = learner.subjects.find((s) => s.code === subject);
    if (subjectInfo === undefined) throw new Error(`no subject ${subject}`);
    // A page the course's own plan has read since (it was planned again) is not new any more.
    const read = new Set(planRow(this.o.db, subject)?.pages ?? []);
    const own = this.ownPages(subject);
    const pages = own.filter((p) => row.pages.includes(p.id) && !read.has(p.id));
    // A plan for later concepts comes from new pages, from the user's words in a refine, or from both.
    if (pages.length === 0 && row.text.trim() === "") {
      updateMore(this.o.db, id, { status: "dismissed" });
      return;
    }
    const index = libraryIndex(this.o.db, this.o.notes);
    updateMore(this.o.db, id, { status: "planning", note: null, libraryIds: index.map((n) => n.id) });
    this.changed();
    const imported = subjectInfo.mode === "course";
    const layout = libraryLayout(this.o.db);
    const readNote = readNoteTool(this.o.db, this.o.notes);
    const otherPages = own.filter((p) => !pages.some((q) => q.id === p.id));
    const soFar = this.courseSoFar(subject);
    const result = imported
      ? await runMorePlanner({ call: this.callDeps(), sources: this.o.sources, readNote }, { learner, subject: subjectInfo, index, layout, pages, size: importedSize(this.o.planSize), soFar, text: row.text, otherPages })
      : await runTaughtMore(
          { call: this.callDeps(), sources: this.o.sources, readNote, ...(this.o.page === undefined ? {} : { page: this.o.page }) },
          { learner, subject: subjectInfo, index, layout, text: row.text, newPages: pages, otherPages, soFar, maxConcepts: planSize(this.o.planSize).max, ...(this.o.planSize === undefined ? {} : { tiny: true }) },
        );
    if (result.ok) {
      // Nothing new means no concept, no addition and (as each unsure passage names a concept) nothing to ask.
      // A new concept may join a section the course has: that section keeps the title and the chapter the user said yes to.
      const plan = tidySections(result.value, knownSections(plannedSections(this.o.db, subject)));
      const nothing = conceptsOf(plan).length === 0 && (plan.additions ?? []).length === 0;
      // What the extra reading adds to the course's notes waits for no yes. When that is all the files bring, there is no plan to show:
      // the course says that its notes were added to.
      const improved = this.takeImprovements(subject, plan.improves);
      updateMore(this.o.db, id, { status: !nothing ? "ready" : improved > 0 ? "dismissed" : "nothing", plan, callId: result.callId, plannedAt: this.clock(), note: null, repairs: repairsOrNull(result.repairs) });
      logEvent(this.o.db, "course_more_ready", { subject, concepts: conceptsOf(plan).length, additions: (plan.additions ?? []).length, improves: plan.improves?.length ?? 0, repaired: result.repairs?.problems.length ?? 0 }, this.clock);
      return;
    }
    const plain = row.text.trim() === "";
    updateMore(this.o.db, id, { status: "failed", note: `${plain ? "The new pages" : "Your refine"} could not be planned. ${this.longJobFailure(result)} ${plain ? "They stay as sources." : row.pages.length === 0 ? "Nothing was added to the course." : "Your files stay as sources."}` });
  }

  /**
   * Takes up what new extra reading adds to ideas the course has. A written note gets it from the note writer, with no yes. An idea whose
   * note is not written yet gets the passages with its own, so its writer has them from the start. Gives how many written notes are added to.
   */
  private takeImprovements(subject: string, found: readonly PlanImprovement[] = []): number {
    if (found.length === 0) return 0;
    const { db, notes } = this.o;
    const now = this.clock();
    const all = conceptRows(db);
    const byKey = new Map(all.filter((r) => r.subject === subject && r.status !== "dropped").map((r) => [r.key, r]));
    const writing = new Set(all.filter((r) => r.status === "writing").map((r) => r.noteId));
    let taken = 0;
    for (const i of found) {
      const row = byKey.get(i.concept);
      if (row === undefined) continue;
      if (writing.has(row.noteId) || notes.read(row.noteId) !== null) {
        insertAddition(db, subject, row.noteId, i, now);
        taken++;
        continue;
      }
      const id = (p: PlanPassage): string => `${p.source}|${copyKey(p.startsWith)}`;
      const has = new Set(row.entry.passages.map(id));
      setConceptState(db, subject, row.key, { entry: { ...row.entry, passages: [...row.entry.passages, ...i.passages.filter((p) => !has.has(id(p)))] } }, now);
    }
    return taken;
  }

  /** The plan a refine works on, if it still waits for its yes: the course's own plan, or the open plan for later concepts. */
  private refineTarget(refine: RefineRow) {
    const row = refine.target === "plan" ? planRow(this.o.db, refine.subject) : moreRows(this.o.db, refine.subject).find((m) => m.id === refine.moreId);
    return row === null || row === undefined || row.status !== "ready" || row.plan === null ? null : { plan: row.plan, edits: row.edits, pages: row.pages, libraryIds: row.libraryIds };
  }

  // ---- A course's depths, after its yes ------------------------------------------------

  /**
   * Goes over a written course's depths again from what the user wants from it now. The answer is a list for the user: no depth changes
   * until they have taken it (`takeDepths`). A list that waited or failed is made again.
   */
  goOverDepths(subject: string): { ok: true } | { ok: false; reason: string } {
    if (planRow(this.o.db, subject)?.status !== "approved") return { ok: false, reason: "The depths can be gone over once you have confirmed the course plan." };
    if (this.runningDepths.has(subject)) return { ok: false, reason: "The depths are being gone over now." };
    // The user pressed, so it starts past the usage stop, like every other press.
    this.planRetries.add(`depths/${subject}`);
    askDepthReview(this.o.db, subject, this.clock());
    this.changed();
    this.kick();
    return { ok: true };
  }

  /** The user's answer to the list: the depths they took change, and the list is settled. None taken leaves the course as it is. */
  takeDepths(subject: string, keys: readonly string[]): void {
    const changed = settleDepthReview(this.o.db, subject, new Set(keys), this.clock);
    if (changed.length > 0) this.o.onDepthsChanged?.(subject, changed);
    this.changed();
  }

  /** Puts away a list that failed, or that found nothing to change. */
  dismissDepths(subject: string): void {
    if (this.runningDepths.has(subject)) return;
    forgetDepthReview(this.o.db, subject);
    this.changed();
  }

  private async runDepths(subject: string): Promise<void> {
    const learner = learnerContext(this.o.db);
    const subjectInfo = learner?.subjects.find((s) => s.code === subject);
    if (learner === null || subjectInfo === undefined) throw new Error(`no subject ${subject}`);
    setDepthReview(this.o.db, subject, { status: "running" });
    this.changed();
    const result = await runDepthReview(this.callDeps(), depthInput(this.o.db, learner, subjectInfo));
    if (result.ok) return setDepthReview(this.o.db, subject, { status: "ready", answer: result.value, callId: result.callId, finishedAt: this.clock() });
    setDepthReview(this.o.db, subject, { status: "failed", note: `${this.longJobFailure(result)} The depths are as they were.`, finishedAt: this.clock() });
  }

  /**
   * Works the user's input into a plan that waits for its yes. The plan the user sees stays as it
   * is until the refined one replaces it; then their earlier edits are carried to the concepts that
   * remain, and what the refine added, changed and dropped is found by code and kept for the page.
   */
  private async runRefine(id: number): Promise<void> {
    const refine = refineRow(this.o.db, id);
    if (refine === null || refine.status !== "queued") return;
    const { subject } = refine;
    const learner = learnerContext(this.o.db);
    if (learner === null) throw new Error("the first run is not done");
    const subjectInfo = learner.subjects.find((s) => s.code === subject);
    if (subjectInfo === undefined) throw new Error(`no subject ${subject}`);
    const target = this.refineTarget(refine);
    if (target === null) {
      updateRefine(this.o.db, id, { status: "failed", note: "The plan changed before the refine could start, so nothing was changed. Your files stay as sources.", finishedAt: this.clock() });
      return;
    }
    updateRefine(this.o.db, id, { status: "running", note: null });
    this.changed();
    const own = this.ownPages(subject);
    const newPages = own.filter((p) => refine.sources.includes(p.id));
    const imported = subjectInfo.mode === "course";
    const size = imported ? importedSize(this.o.planSize) : planSize(this.o.planSize);
    // Capture the index now, but replace the waiting plan's snapshot only if its refine succeeds.
    const index = libraryIndex(this.o.db, this.o.notes);
    const libraryIds = index.map((n) => n.id);
    // A comparison has neither words nor files. Only an explicit yes authorises confirmation.
    const comparing = refine.text === "" && refine.sources.length === 0;
    const part = refine.target === "more" ? "more" : "course";
    const text = comparing
      ? comparisonRequest(libraryChange(this.o.db, index, target.libraryIds, proposal(this.o.db, subject, target.plan, target.edits, part).kept))
      : refine.text;
    const result = await runRefinePlanner(
      { call: this.callDeps(), sources: this.o.sources, readNote: readNoteTool(this.o.db, this.o.notes), ...(this.o.page === undefined ? {} : { page: this.o.page }) },
      {
        learner,
        subject: subjectInfo,
        index,
        layout: libraryLayout(this.o.db),
        text,
        newPages,
        otherPages: own.filter((p) => !refine.sources.includes(p.id)),
        current: { plan: target.plan, edits: target.edits },
        ...(refine.target === "more" ? { soFar: this.courseSoFar(subject) } : {}),
        maxConcepts: conceptsOf(target.plan).length + size.max,
        ...(this.o.planSize === undefined ? {} : { tiny: true }),
      },
    );
    if (result.ok) {
      // The user may have changed edits while the planner worked: they are carried from the plan as it is now.
      const now = this.refineTarget(refine);
      if (now === null) {
        updateRefine(this.o.db, id, { status: "failed", note: "The plan changed while the refine ran, so nothing was changed. Your files stay as sources.", finishedAt: this.clock() });
        return;
      }
      if (refine.target === "more") this.takeImprovements(subject, result.value.improves);
      const plan = tidySections(mergedPlan(now.plan, result.value.plan), refine.target === "more" ? knownSections(plannedSections(this.o.db, subject)) : undefined);
      const edits = carriedEdits(now.edits, plan, comparing ? [] : result.value.putBack, now.plan);
      const marks = refineMarks({ plan: now.plan, edits: now.edits }, plan, result.value.whatChanged);
      const pages = [...new Set([...now.pages, ...refine.sources])];
      const repairs = repairsOrNull(result.repairs);
      const patch = { plan, edits, marks: refine.confirmOnSuccess ? null : marks, pages, repairs, libraryIds };
      if (refine.target === "plan") updatePlan(this.o.db, subject, patch);
      else updateMore(this.o.db, refine.moreId as number, patch);
      updateRefine(this.o.db, id, { status: "done", summary: result.value.whatChanged, callId: result.callId, finishedAt: this.clock() });
      logEvent(this.o.db, "course_refine_done", { subject, refine: id, added: marks.added.length, changed: marks.changed.length, dropped: marks.dropped.length, repaired: result.repairs?.problems.length ?? 0 }, this.clock);
      if (refine.confirmOnSuccess) {
        try {
          this.confirm(subject, part, "compared");
        } catch (e) {
          updateRefine(this.o.db, id, { status: "failed", note: e instanceof Error ? e.message : String(e) });
        }
      }
      return;
    }
    const note = refine.confirmOnSuccess
      ? `The plan could not be confirmed. ${this.longJobFailure(result)}`
      : `The refine did not work out. ${this.longJobFailure(result)} The plan is as it was, and your files stay as sources.`;
    updateRefine(this.o.db, id, { status: "failed", note, finishedAt: this.clock() });
  }

  /** What an imported course has so far, so that a plan for new pages plans nothing twice, and what the user left out. */
  private courseSoFar(subject: string): CourseSoFar {
    const rows = conceptRows(this.o.db, subject);
    const leftOut: string[] = [];
    const collect = (plan: CoursePlan | null, edits: PlanEdits): void => {
      if (plan === null) return;
      for (const c of conceptsOf(plan)) if (edits.dropped.includes(c.key)) leftOut.push(c.title);
      for (const a of plan.additions ?? []) if (!edits.added.includes(a.key)) leftOut.push(a.title);
    };
    const main = planRow(this.o.db, subject);
    if (main !== null) collect(main.plan, main.edits);
    for (const more of moreRows(this.o.db, subject)) if (more.status === "approved") collect(more.plan, more.edits);
    for (const r of rows) if (r.status === "dropped") leftOut.push(r.title);
    return {
      concepts: rows.filter((r) => r.status !== "dropped").map((r) => ({ key: r.key, title: r.title, idea: r.entry.idea, noteId: r.noteId })),
      // A concept no section holds (a recommended addition) is listed after the sections, not under a section of its own.
      sections: courseSections(this.o.db, subject)
        .filter((s) => s.title !== OTHER_SECTION)
        .map((s) => ({ title: s.title, chapter: s.chapter, keys: s.concepts.map((c) => c.key) })),
      leftOut,
    };
  }

  // ---- Writing -----------------------------------------------------------------------

  private async runWrite(row: ConceptRow, batch: WriteBatch): Promise<void> {
    const { db } = this.o;
    const starts = row.attempts + 1;
    setConceptState(db, row.subject, row.key, { status: "writing", attempts: starts, problem: null }, this.clock());
    this.changed();

    const plan = batch.courses.get(row.subject)?.plan ?? planRow(db, row.subject)?.plan;
    if (plan === null || plan === undefined) throw new Error("the plan is missing");
    const { input, ctx } = this.gather(row, plan, batch);
    const deps = { call: this.callDeps(), sources: this.o.sources, readNote: readNoteTool(db, this.o.notes, "writer"), ...(this.o.page === undefined ? {} : { page: this.o.page }) };

    // A general note made by a split (SN-8) may be written already: the trim of the older note failed, or the app closed
    // after the note was committed. Then only the trim is left.
    const olderId = row.entry.splitFrom ?? null;
    const resuming = olderId !== null && this.o.notes.read(row.noteId) !== null;
    if (!resuming) {
      // One writer call. Code checks its output inside the call, and the call layer sends a refusal back to
      // the writer once, so a result here has passed every check.
      const written = await runWriter(deps, input, ctx);
      if (!written.ok) {
        this.settleFailure(row, this.failure(written, starts));
        return;
      }
      const made = resultOf(written.value, ctx, written.author, written.callId);
      const result = await this.o.notes.write({
        draft: made.draft,
        by: modelWriter(made.author),
        what: `Add the note on ${row.title}`,
        why: olderId === null ? `Written for the ${ctx.subjectName} course you approved, from your saved sources and the web.` : `Split out of the note ${olderId}, as a general note, for the ${ctx.subjectName} course you approved.`,
        claims: made.claims,
        ...(made.figures === null ? {} : { figures: made.figures }),
      });
      logEvent(db, "note_committed", { id: row.noteId, commit: result.commit, claims: made.claims.claims.length, figures: made.figures?.figures.length ?? 0 }, this.clock);
      this.o.onNoteCommitted?.(row.noteId);
    }
    if (olderId !== null) {
      const trouble = await this.finishSplit(row, olderId, deps, starts);
      if (trouble !== null) {
        this.settleFailure(row, trouble);
        return;
      }
    }
    setConceptState(db, row.subject, row.key, { status: "done", problem: null }, this.clock());
    // Only a completed trim transfers the older note's start. A failed trim leaves the general note ready for a retry.
    const splitStarted = olderId !== null && this.startSplit(row.noteId, olderId);
    // A note of a section studied before starts as known the moment it is written.
    // A note of a course learned in class starts the moment it is written too: the class teaches it, not a lesson.
    const studied = startIfStudied(db, row.subject, row.key, this.clock);
    const inClass = startIfInClass(db, row.subject, row.key, this.clock);
    if (olderId !== null) {
      const holders = [...lensesOf(db, olderId), ...lensesOf(db, row.noteId)];
      for (const subject of new Set(holders.map((h) => h.subject))) this.o.onConceptsAdded?.(subject);
    }
    if (splitStarted || studied !== null || inClass !== null) this.o.onConceptsStarted?.([row.noteId]);
  }

  /** Writes what extra reading adds to one written note, and puts it in. The note's own text is never written again (improve-note.ts). */
  private async runImprove(row: AdditionRow): Promise<void> {
    const { db, notes, sources } = this.o;
    const starts = row.attempts + 1;
    setAddition(db, row.id, { status: "writing", attempts: starts, problem: null }, this.clock());
    this.changed();
    const note = notes.read(row.noteId);
    if (note === null) throw new Error(`the note ${row.noteId} is gone`);
    const { mayRead, mayCite } = this.writerSources(row.subject, [row.noteId]);
    const passages = this.passageTexts(row.passages, mayRead);
    // The user set the file to another use in the meantime: nothing of it goes into a note.
    if (passages.length === 0) {
      setAddition(db, row.id, { status: "nothing" }, this.clock());
      return;
    }
    const subjects = learnerContext(db)?.subjects ?? [];
    const all = notes.list().map(({ id, title }) => ({ id, title }));
    const claims = notes.claimsOf(row.noteId);
    const input: ImproveInput = {
      note,
      claims,
      figures: notes.figuresOf(row.noteId),
      adds: row.adds,
      passages,
      courses: lensesOf(db, row.noteId),
      builtOn: this.builtOn(conceptRows(db).filter((r) => r.noteId === row.noteId && r.status !== "dropped"), subjects),
      linkable: all.filter((n) => n.id !== row.noteId),
    };
    const ctx: WriterCheckContext = {
      noteId: row.noteId,
      notes,
      sources,
      mayCite,
      plannedPrerequisites: note.prerequisites,
      subjectCodes: new Set([...subjects.map((s) => s.code), ...all.map((n) => n.id.slice(0, n.id.indexOf("-")))]),
      subjectName: note.subject,
      title: note.title,
      subjectCode: row.subject,
    };
    const result = await runImprove({ call: this.callDeps(), sources, readNote: readNoteTool(db, notes, "writer") }, input, ctx);
    // The user struck it while it was being written.
    if (additionRow(db, row.id)?.status === "struck") return;
    if (!result.ok) {
      const f = this.failure(result, starts);
      if (f.kind === "failed") setAddition(db, row.id, { status: "failed", problem: f.text }, this.clock());
      else setAddition(db, row.id, { status: "waiting", attempts: f.kind === "paused" ? row.attempts : starts }, this.clock());
      return;
    }
    if (result.value.pieces.length === 0) {
      setAddition(db, row.id, { status: "nothing" }, this.clock());
      logEvent(db, "note_addition_not_needed", { id: row.noteId, addition: row.id, why: result.value.said }, this.clock);
      return;
    }
    // The pieces were written for the note as it was read. If it changed meanwhile, they are written again for the note there is now.
    if (notes.read(row.noteId)?.body !== note.body) {
      if (starts < AUTOMATIC_STARTS) setAddition(db, row.id, { status: "waiting" }, this.clock());
      else setAddition(db, row.id, { status: "failed", problem: "The note changed while this was being written." }, this.clock());
      return;
    }
    const made = improvedNote(result.value, note, claims, sources);
    const written = await notes.write({
      draft: made.draft,
      by: modelWriter(result.author),
      what: `Add to the note on ${note.title} from extra reading`,
      why: result.value.said,
      // What the note taught, it still teaches: the lessons, questions and problems made from it stay as they are.
      meaningChanged: false,
      claims: made.claims,
    });
    setAddition(db, row.id, { status: "done", change: made.change }, this.clock());
    logEvent(db, "note_addition_written", { id: row.noteId, addition: row.id, commit: written.commit, pieces: made.change.pieces.length, claims: made.change.claims.length }, this.clock);
    this.o.onNoteCommitted?.(row.noteId);
  }

  /**
   * What a failed writing call means for the note's row. An outage puts the note back in the queue without counting the start;
   * the first ordinary failure puts it back for one more try; the second shows it as failed ("Try again" and "Drop" then apply).
   */
  private settleFailure(row: ConceptRow, f: { kind: Failure; text: string }): void {
    const { db } = this.o;
    if (f.kind === "paused") setConceptState(db, row.subject, row.key, { status: "queued", attempts: row.attempts }, this.clock());
    else if (f.kind === "retry") setConceptState(db, row.subject, row.key, { status: "queued" }, this.clock());
    else setConceptState(db, row.subject, row.key, { status: "failed", problem: f.text }, this.clock());
  }

  /**
   * Once both notes are ready, a general note split from a started note starts on the day of the split (SN-8), knowing the older
   * note as far as it was known then.
   */
  private startSplit(noteId: string, olderId: string): boolean {
    const { db } = this.o;
    if (!startedNoteIds(db).has(olderId)) return false;
    return startSplit(db, noteId, olderId, this.clock());
  }

  /** Trim the older note and add the general note as a prerequisite. A retry keeps the written general note. */
  private async finishSplit(row: ConceptRow, olderId: string, deps: WriterDeps, starts: number): Promise<{ kind: Failure; text: string } | null> {
    const { db, notes } = this.o;
    const older = notes.read(olderId);
    const general = notes.read(row.noteId);
    if (older === null || general === null) return { kind: "failed", text: `The Library could not find note ${older === null ? olderId : row.noteId} for this split.` };
    if (older.prerequisites.includes(row.noteId)) return null;
    const olderFigures = notes.figuresOf(olderId);
    const input = { older, olderClaims: notes.claimsOf(olderId), olderFigures, general, courses: lensesOf(db, olderId), skills: skillsForSplit(db, olderId, general.id) };
    const subjects = learnerContext(db)?.subjects ?? [];
    const learnerCodes = new Set<string>([...subjects.map((s) => s.code), ...notes.list().map((n) => n.id.slice(0, n.id.indexOf("-")))]);
    // The older note keeps the source choices of the course it came from, even if the split was proposed by another course.
    const subjectCode = subjects.find((s) => s.name === older.subject)?.code ?? older.id.slice(0, older.id.indexOf("-"));
    const { mayCite } = this.writerSources(subjectCode, [olderId]);
    const ctx = trimContext(input, { notes, sources: this.o.sources, subjectCodes: learnerCodes, subjectCode, mayCite });
    const trimmed = await runTrim(deps, input, ctx);
    if (!trimmed.ok) return this.failure(trimmed, starts);
    const made = resultOf(trimmed.value, ctx, trimmed.author, trimmed.callId);
    const figures = trimmedFigures(olderFigures, made.figures);
    const result = await notes.write({
      draft: made.draft,
      by: modelWriter(made.author),
      what: `Trim the note on ${older.title} to what the general note ${general.id} does not say`,
      why: `The general idea now has its own note, ${general.id} "${general.title}". This note builds on it and keeps the remaining material for every course that uses it.`,
      meaningChanged: true,
      claims: made.claims,
      ...(figures === undefined ? {} : { figures }),
    });
    const skills = moveSplitSkills(db, general.id, trimmed.value.skills ?? []);
    logEvent(db, "note_split_trimmed", { older: olderId, general: general.id, commit: result.commit, ...skills }, this.clock);
    this.o.onNoteCommitted?.(olderId);
    return null;
  }

  /**
   * Only the writing course's own files and uses apply, as in sourceTools. A quote already cited by a note being rewritten
   * or split stays citable without making its whole source available to another course.
   */
  private writerSources(subject: string, noteIds: string[]) {
    const allowed = readableBy(this.o.db, subject, "writer");
    const mayRead = (source: SourceRecord): boolean => (source.kind !== "yours" || source.subjects.includes(subject)) && allowed(source);
    const cited = new Set(noteIds.flatMap((id) => (this.o.notes.claimsOf(id)?.claims ?? []).flatMap((c) => (c.basis.kind === "quote" ? [c.basis.source] : []))));
    return { mayRead, mayCite: (source: SourceRecord) => mayRead(source) || cited.has(source.id) };
  }

  /** The planned passages with their text from the saved files, as a writer reads them. Those of a file it may not read are left out. */
  private passageTexts(planned: readonly PlanPassage[], may: (s: SourceRecord) => boolean, course: string | null = null) {
    const { sources } = this.o;
    return planned.flatMap((p) => {
      const record = sources.record(p.source);
      if (record === null || !may(record)) return [];
      const text = sources.text(p.source);
      if (text === null) return [];
      // Best effort: the passage's first words are the planner's, and may not be in the text word for word.
      // Then the writer gets them as given, with the source's name, and looks the passage up itself.
      const at = locateQuote(text, p.startsWith);
      const about = course === null ? p.about : `${course}: ${p.about}`;
      return [{ source: p.source, short: record.short, about, text: cleanText(at === null ? p.startsWith : text.slice(at.start, Math.max(at.end, at.start + PASSAGE_CHARS))) }];
    });
  }

  /** The concepts that build on a note, in every course that holds it, so that the note leaves each one's material to it. */
  private builtOn(holders: readonly ConceptRow[], subjects: readonly { code: string; name: string }[]): { title: string; course: string }[] {
    return holders.flatMap((holder) =>
      conceptRows(this.o.db, holder.subject)
        .filter((r) => r.status !== "dropped" && r.noteId !== holder.noteId && [...r.entry.prerequisites, r.entry.kindOf].some((ref) => ref === holder.key || ref === holder.noteId))
        .map((r) => ({ title: r.title, course: subjects.find((s) => s.code === r.subject)?.name ?? r.subject })),
    );
  }

  /** What the writer is given, and what code checks its note against. */
  private gather(row: ConceptRow, plan: CoursePlan, batch: WriteBatch): { input: WriterInput; ctx: WriterCheckContext } {
    const { db, notes, sources } = this.o;
    const learner = learnerContext(db);
    if (learner === null) throw new Error("the first run is not done");
    const course = batch.courses.get(row.subject);
    const rows = course?.rows ?? conceptRows(db, row.subject);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const concepts = new Map(conceptsOf(plan).map((c) => [c.key, c]));
    const entry: PlanConcept = row.entry;

    /** A plan reference as a note that exists: a written concept, or a note the Library had. */
    const noteFor = (ref: string): { id: string; title: string; body: string } | null => {
      const dep = byKey.get(ref);
      const id = dep !== undefined ? (dep.status === "done" || dep.status === "existing" ? dep.noteId : null) : ref;
      const note = id === null ? null : notes.read(id);
      return note === null ? null : { id: note.id, title: note.title, body: stripAnchors(note.body) };
    };

    const prerequisites = entry.prerequisites.flatMap((ref) => {
      const n = noteFor(ref);
      return n === null ? [] : [{ id: n.id, title: n.title, text: n.body }];
    });
    const parent = entry.kindOf === null ? null : noteFor(entry.kindOf);
    const forward = courseForwardLinks(db, row.subject, plan);
    const olderId = entry.splitFrom ?? null;
    const older = olderId === null ? null : notes.read(olderId);
    const noteIds = older === null ? [row.noteId] : [row.noteId, older.id];
    const { mayRead, mayCite: ownMayCite } = this.writerSources(row.subject, noteIds);
    // A note other courses hold is written from every holder's planned passages, each read with that course's own permissions,
    // so the shared idea is written from all its courses' material and not only from the course that happens to write it.
    const holders = otherHolders(db, row.noteId, row.subject)
      .map((r) => ({ row: r, name: learner.subjects.find((s) => s.code === r.subject)?.name ?? r.subject, ...this.writerSources(r.subject, noteIds) }));
    const mayCite = (source: SourceRecord): boolean => ownMayCite(source) || holders.some((h) => h.mayRead(source));
    const passages = [
      ...new Map(
        [...this.passageTexts(entry.passages, mayRead), ...holders.flatMap((h) => this.passageTexts(h.row.entry.passages, h.mayRead, h.name))].map((p) => [`${p.source}|${copyKey(p.text)}`, p]),
      ).values(),
    ];
    // What the yes pages decided about the user's own passages: left out for every note, or material for this one.
    const note = (c: { source: string; startsWith: string; about: string }): PassageNote => ({ source: c.source, short: sources.record(c.source)?.short ?? c.source, startsWith: c.startsWith, about: c.about });
    const choices = passageChoices(db, row.subject).filter((c) => {
      const source = sources.record(c.source);
      return source !== null && mayRead(source);
    });
    const all = (batch.library ??= notes.list().map(({ id, title }) => ({ id, title })));
    const pages = course?.pages ?? ownPagesOf(sources, row.subject, gapFileIds(db, row.subject), mayRead);
    if (!course) batch.courses.set(row.subject, { plan, rows, pages });
    const subject = learner.subjects.find((s) => s.code === row.subject);
    const subjectName = subject?.name ?? row.subject;
    const wants = (subject?.purpose ?? "").trim();
    const input: WriterInput = {
      learner,
      wants,
      subjectName,
      noteId: row.noteId,
      title: row.title,
      idea: entry.idea,
      terms: entry.terms,
      kind: entry.kind,
      keyInsight: entry.keyInsight ?? null,
      depth: row.depth,
      depthReason: row.depthReason,
      otherCourses: lensesOf(db, row.noteId)
        .filter((l) => l.subject !== row.subject)
        .map((l) => ({ ...l, idea: holders.find((h) => h.row.subject === l.subject)?.row.entry.idea })),
      prerequisites,
      kindOf: parent === null ? null : { id: parent.id, title: parent.title, text: parent.body },
      passages,
      // What builds on this note in every course that holds it, so the note leaves each later concept's material to that concept.
      builtOn: this.builtOn([row, ...holders.map((h) => h.row)], learner.subjects),
      setsUp: forward.filter((f) => f.earlier === row.key && byKey.has(f.later) && byKey.get(f.later)?.status !== "dropped").map((f) => ({ laterTitle: concepts.get(f.later)?.title ?? f.later, detail: f.detail })),
      buildsOn: forward.flatMap((f) => {
        if (f.later !== row.key) return [];
        const n = noteFor(f.earlier);
        return n === null ? [] : [{ earlierId: n.id, earlierTitle: n.title, detail: f.detail, text: withoutFigures(n.body) }];
      }),
      linkable: all.filter((n) => n.id !== row.noteId),
      origin: typeof (entry as Partial<PlanAddition>).reason === "string" ? "recommended" : learner.subjects.find((s) => s.code === row.subject)?.mode === "course" ? "pages" : "plan",
      // A gap file is first place only for a concept whose planned passages come from it (the concepts it added).
      ownPages: pages.map((p) => (p.forGaps && entry.passages.some((q) => q.source === p.id) ? { ...p, forGaps: false } : p)),
      leftOut: choices.filter((c) => c.verdict === "left_out").map(note),
      chosen: choices.filter((c) => c.verdict === "material" && c.conceptKey === row.key).map(note),
      splitFrom:
        older === null
          ? null
          : {
              id: older.id,
              title: older.title,
              course: older.subject,
              text: stripAnchors(older.body),
              quotes: (notes.claimsOf(older.id)?.claims ?? []).flatMap((c) => (c.basis.kind === "quote" ? [{ source: c.basis.source, short: sources.record(c.basis.source)?.short ?? c.basis.source, quote: c.basis.quote }] : [])),
            },
    };
    const codes = new Set<string>([...learner.subjects.map((s) => s.code), ...all.map((n) => n.id.slice(0, n.id.indexOf("-")))]);
    const ctx: WriterCheckContext = {
      noteId: row.noteId,
      notes,
      sources,
      mayCite,
      plannedPrerequisites: prerequisites.map((p) => p.id),
      subjectCodes: codes,
      subjectName,
      title: row.title,
      subjectCode: row.subject,
    };
    return { input, ctx };
  }
}

const stripAnchors = (body: string): string => withoutFigures(body.replace(CLAIM_ANCHOR, ""));

/** A failed call, in plain words for the progress view. */
function plainReason(outcome: string, reason: string): string {
  switch (outcome) {
    case "declined":
      // The call layer's sentence already names the model, its reason and where another model is chosen.
      return reason;
    case "refused_shape":
      return noAnswerWords({ outcome, reason }) ?? `The model's answer did not pass the app's checks, even after a rewrite (${reason.replace(/^the output was refused twice: /, "")}).`;
    case "timeout":
      return "It took too long and was stopped.";
    default:
      return `The model call failed (${reason}).`;
  }
}

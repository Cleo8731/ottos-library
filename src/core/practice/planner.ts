// The Practice planner's work (milestone 3, PD-13 to PD-16, PD-33, PD-44): it plans a subject's Practice and waits for the user's
// yes (step 1), makes the entries on the yes, and plans each section's ladders (step 2).
//
// When each call runs, and whether the usage stop holds it (PD-33):
// - Step 1 (`setUp`, "Plan practice again", Try again, a refine) follows the user's press (the yes of the course plan, or a button),
//   so it runs past the usage stop, in the background: nothing waits for it. The tool finder works the same way.
// - A section's ladders planned when the user starts the section's first concept, on the yes for each section that already has a
//   started concept, and when a refine of the course adds concepts, are background work: the usage stop holds them (the row
//   stays "waiting" and starts by itself when the window resets).
// - "Plan this section again" and "Plan it now" follow the user's press and run past the stop.
// A failed call shows with its button and is never started again by itself. An app closed during a call shows it as stopped.
import { studiedConceptKeys } from "../librarian/studied.ts";
import type { CallDeps } from "../calls/call.ts";
import { usageWaitNote, type PlanUsage } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { classCourses, learnerContext } from "../learner.ts";
import { pendingNotes } from "../librarian/ahead.ts";
import { conceptRows, planRow } from "../librarian/state.ts";
import { conceptsToWrite } from "../librarian/plan.ts";
import type { PageDeps } from "../sources/page.ts";
import type { Allowed, LadderOfferPlace, LadderOfferState, PracticePlanAnswer, PracticeEdits, PracticeResult, Recipe } from "../../shared/practice.ts";
import { withdrawUnstarted } from "./items.ts";
import type { NoteStore } from "../notes/store.ts";
import { syncTargets } from "./rules.ts";
import { relatedSkills } from "./overlap.ts";
import { failureText, programErrorText } from "../calls/failure.ts";
import { fileIndexOf, fileSourcesOf, setFileTicked, usableBank } from "./files-store.ts";
import { presetRecipes, PLANNED } from "./presets.ts";
import { recipeProblems, sourceUrlSet } from "./shapes.ts";
import { runStep1 } from "./step1.ts";
import { topRung } from "./ladder.ts";
import { checkSkillStarts, isStudied, placeEntry, suggestedStart, untouched } from "./start.ts";
import { runStep2, type Step2Answer } from "./step2.ts";
import { applySuggestion, endSuggestion, forgetUnfinishedSuggestions, runSuggest, startSuggestion, suggestStatus } from "./suggest.ts";
import {
  addLink,
  allPlans,
  allowedFor,
  applyConcepts,
  brokenOf,
  clearRecipeNotice,
  courseConcepts,
  deleteRungs,
  dropWaitingSections,
  entriesOf,
  entryById,
  entryByKey,
  getPlan,
  getSettings,
  insertEntry,
  holdSkill,
  appendRungs,
  fullLadder,
  linkFileSkills,
  linkProblem,
  problemId,
  taskName,
  normalizeUrl,
  patchEntry,
  removeLink,
  replaceRungs,
  rungsOf,
  saveBankProblem,
  saveLadderProblem,
  saveLinkLine,
  saveNone,
  saveSectionRun,
  saveSource,
  saveSwitch,
  saveWords,
  sectionRun,
  sectionRuns,
  setChosenStart,
  setEntryRecipe,
  setPlannedStart,
  practiceWanted,
  setPracticeWanted,
  sourcesOf,
  startPlan,
  startedNotes,
  updatePlan,
  userLinks,
  type EntryRow,
  type PracticePlanRow,
  type SwitchName,
} from "./store.ts";

export type { SwitchName };

function sharedSkill(db: StudyDb, id: number): boolean {
  return !!db.prepare("SELECT 1 FROM practice_holds WHERE entry_id = ? LIMIT 1 OFFSET 1").get(id);
}

function missing(db: StudyDb, entry: EntryRow): boolean {
  return fullLadder(db, entry.id).length < (entry.target ?? 1);
}

export interface PracticePlannerOptions {
  notes?: NoteStore;
  db: StudyDb;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database, clock and usage are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  /** The user's plan usage: it is given to every call, and it holds the background section calls (PD-33). */
  usage?: PlanUsage;
  page?: PageDeps;
  /** Called after what the window shows has changed. */
  onChange?: () => void;
  /** Called after ladders were planned, with the entries that got one: their next items are written (PD-17). */
  onLaddersPlanned?: (entryIds: number[]) => void;
  /** Called after a concept was started, which may have brought entries onto the New list. */
  onConceptStarted?: () => void;
  /** Whether the subject's practice files are still being taken in or read; a plan made then would not see them. */
  filesBusy?: (subject: string) => boolean;
  /** Runs a function later; tests replace it. */
  schedule?: (run: () => void, ms: number) => { cancel(): void };
  /**
   * Settings > Advanced, "Plan practice ladders automatically", read at each use: off, no section is queued or run in the background, and
   * ladders are planned only when the user asks. On when not given.
   */
  autoLadders?: () => boolean;
}

const defaultSchedule: NonNullable<PracticePlannerOptions["schedule"]> = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
};

/** The recipe the plan uses for a concept: the user's choice, else the planner's. Unticked outside sites are not used (PD-15). */
export function effectiveRecipe(recipe: Recipe, ticked: ReadonlySet<string>): Recipe {
  const sources = recipe.sources.filter((s) => ticked.has(normalizeUrl(s) ?? s));
  if (!recipe.workspaces.includes("outside_site") || sources.length > 0) return { ...recipe, sources };
  const workspaces = recipe.workspaces.filter((w) => w !== "outside_site");
  const checks = recipe.checks.filter((c) => c !== "outside_verdict");
  return {
    ...recipe,
    sources: [],
    workspaces: workspaces.length === 0 ? ["text_box"] : workspaces,
    checks: checks.includes("judge") || checks.length === 0 ? (checks.length === 0 ? ["judge"] : checks) : [...checks, "judge"],
    reason: "The site you unticked is not used, so this is practised in the app.",
  };
}

/** The addresses of the sources the plan keeps: those the user has not unticked, normalized. */
export function tickedUrls(plan: PracticePlanAnswer, edits: PracticeEdits): Set<string> {
  const off = new Set(edits.unticked.flatMap((u) => normalizeUrl(u) ?? u));
  return new Set(plan.sources.flatMap((s) => normalizeUrl(s.url) ?? []).filter((u) => !off.has(u)));
}

/** A concept's recipe on the yes page: the user's choice when they made one, else the planner's, with unticked sites left out. */
export function recipeFor(plan: PracticePlanAnswer, edits: PracticeEdits, concept: string): Recipe | null {
  const planned = plan.recipes.find((r) => r.concept === concept)?.recipe;
  const recipe = edits.recipes[concept] ?? planned;
  return recipe === undefined ? null : effectiveRecipe(recipe, tickedUrls(plan, edits));
}

/** The user's changes that still apply to a new plan (PD-15): a chosen recipe for a concept the plan still has and the subject still allows, an unticked source the plan still lists, a capstone still proposed. */
export function carriedEdits(previous: PracticeEdits, answer: PracticePlanAnswer, allowed: Allowed): PracticeEdits {
  const urls = sourceUrlSet(answer.sources);
  const concepts = new Set(answer.recipes.map((r) => r.concept));
  const recipes: Record<string, Recipe> = {};
  for (const [concept, recipe] of Object.entries(previous.recipes)) {
    if (concepts.has(concept) && recipeProblems(recipe, concept, { allowed, sourceUrls: urls, saved: recipe }).length === 0) recipes[concept] = recipe;
  }
  return {
    recipes,
    unticked: previous.unticked.filter((u) => urls.has(normalizeUrl(u) ?? u)),
    capstonesDropped: previous.capstonesDropped.filter((k) => answer.capstones.some((c) => c.key === k)),
  };
}

/** The two kinds of work, as their failures name them. */
const PLAN = "The Practice plan";
const LADDERS = "Planning these ladders";
const FILES_BUSY = "The course's files that hold problems are still being read. Plan again when they are done, so the plan sees their problems.";
const sectionKey = (subject: string, section: string): string => `${subject}\u0000${section}`;
const ASK_FOR_CAPSTONES = "Please propose capstones for this subject: whole problems that use several skills at once, and say which skills each needs.";

/** Why a refine that the app's closing ended did not work out. */
const REFINE_STOPPED = "The app was closed while the plan was being refined, so it stopped. The plan is as it was.";

type Refined = Pick<PracticePlanRow, "status" | "note" | "refines">;

/**
 * The words of the refine that ran last, while it runs and after it failed; null once a refine worked out. They are the last of
 * `refines`, and the plan's note says why they are not in the plan: a plan that is there has no other note.
 */
const unsettledRefine = (plan: Refined): string | null => (plan.status === "failed" || plan.note === null ? null : plan.refines.at(-1) ?? null);

/** The refines a new plan is made from. The words of one that failed went back to the user (`failedWords`), so they count only if sent again. */
const settledRefines = (plan: Refined): string[] => (unsettledRefine(plan) === null ? plan.refines : plan.refines.slice(0, -1));

/** The user's own words of a refine that failed, for the box they were typed in; null when none failed, or when the words were the app's. */
export function failedWords(plan: Refined): string | null {
  const words = plan.status === "ready" ? unsettledRefine(plan) : null;
  return words === ASK_FOR_CAPSTONES ? null : words;
}

export class PracticePlanner {
  private readonly o: PracticePlannerOptions;
  private readonly clock: Clock;
  private readonly planning = new Set<string>();
  private readonly refiningNow = new Set<string>();
  private readonly starts = new Set<number>();
  private readonly sectionsRunning = new Set<string>();
  // A second split can finish during a section call. Check that section again when the call settles.
  private readonly additionsDuringPlanning = new Set<string>();
  private pumping: Promise<void> | null = null;
  private wake: { cancel(): void } | null = null;
  private stopped = false;
  private readonly running = new Set<Promise<unknown>>();

  constructor(options: PracticePlannerOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
  }

  // ---- Starting and stopping -----------------------------------------------------------------------

  /**
   * At the app's start: a plan or a section that was being made when the app closed is shown as stopped, with its button (a call
   * can take long, so it is not started again by itself), and the sections that waited in the background go on.
   */
  start(): void {
    const db = this.o.db;
    forgetUnfinishedSuggestions(db);
    for (const plan of allPlans(db)) {
      if (plan.status === "planning") updatePlan(db, plan.subject, { status: "failed", note: "The app was closed while this plan was being made, so it stopped." });
    }
    for (const run of sectionRuns(db)) {
      if (run.status === "planning") saveSectionRun(db, run.subject, run.section, { status: "failed", note: "The app was closed while these ladders were being planned, so it stopped." }, this.clock);
    }
    // A course learned in class needs no lessons, so each of its sections lacking ladders is queued, a course switched to that kind included.
    const inClass = classCourses(db);
    for (const plan of allPlans(db)) if (plan.status === "approved" && inClass.has(plan.subject)) this.queueNeeded(plan.subject, { open: true });
    this.changed();
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    this.wake?.cancel();
    this.wake = null;
  }

  /** Resolves when nothing is running (tests wait on this). */
  async idle(): Promise<void> {
    while (this.running.size > 0 || this.pumping !== null) await Promise.all([...this.running, ...(this.pumping === null ? [] : [this.pumping])]);
  }

  private track<T>(promise: Promise<T>): Promise<T> {
    const tracked = promise.finally(() => this.running.delete(tracked));
    this.running.add(tracked);
    return tracked;
  }

  private changed(): void {
    this.o.onChange?.();
  }

  /** Whether sections are planned in the background without the user asking (Settings > Advanced). */
  private auto(): boolean {
    return this.o.autoLadders?.() ?? true;
  }

  /**
   * "Plan practice ladders automatically" was turned on or off. Off: the sections that wait are taken out of the queue, and a call already
   * running finishes. On: each approved course catches up, as if the switch had been on all along (its started sections, every section of a
   * course learned in class, and the sections of skills a refine added with no way of practising yet), subject to the usage stop.
   */
  autoLaddersChanged(on: boolean): void {
    const db = this.o.db;
    if (!on) {
      this.wake?.cancel();
      this.wake = null;
      if (dropWaitingSections(db) > 0) this.changed();
      return;
    }
    for (const plan of allPlans(db)) {
      if (plan.status !== "approved") continue;
      this.queueNeeded(plan.subject, { open: true });
      const unproposed = new Set(entriesOf(db, plan.subject).flatMap((e) => (e.recipe === null && e.section !== null ? [e.section] : [])));
      if (unproposed.size > 0) this.queueNeeded(plan.subject, { sections: unproposed });
    }
    this.kick();
  }

  private callDeps(): CallDeps {
    return { ...this.o.call, db: this.o.db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) };
  }

  /** True while the planner works on a refine of this subject's waiting plan. */
  refining(subject: string): boolean {
    return this.refiningNow.has(subject);
  }

  // ---- The first choice of how a new course is practised (suggest.ts) ------------------------------------

  /**
   * The course's plan is shown for its yes: the first time, while the user has changed none of the course's Practice settings, one
   * call ticks the ways to practise and adds the sites it is sure of. It runs in the background; the Practice tab shows the result.
   */
  suggestSetup(subject: string): void {
    const db = this.o.db;
    const course = planRow(db, subject);
    if (course?.status !== "ready" || course.plan === null) return;
    // The plan as the yes would keep it: the concepts not dropped, at the depths the user chose.
    const kept = new Map(conceptsToWrite(course.plan, course.edits).map((c) => [c.key, c] as const));
    if (![...kept.values()].some((c) => c.depth === "Apply")) return;
    if (!practiceWanted(db, subject) || suggestStatus(db, subject) !== null) return;
    const settings = getSettings(db, subject);
    if (settings.updatedAt !== null) return;
    const learner = learnerContext(db);
    const info = learner?.subjects.find((s) => s.code === subject);
    if (learner === null || info === undefined) return;
    const startedAt = startSuggestion(db, subject, this.clock);
    this.changed();
    const plan = { ...course.plan, sections: course.plan.sections.map((s) => ({ ...s, concepts: s.concepts.flatMap((c) => kept.get(c.key) ?? []) })) };
    this.track(
      runSuggest(this.callDeps(), { learner, subject: info, plan, words: settings.words })
        .then((result) => {
          if (result.ok) {
            applySuggestion(db, subject, result.value, startedAt, this.clock);
            endSuggestion(db, subject, "done", result.value, result.callId, this.clock);
          } else endSuggestion(db, subject, "failed", null, result.callId, this.clock);
        })
        .catch(() => {
          try {
            endSuggestion(db, subject, "failed", null, null, this.clock);
          } catch {
            // The app is closing and the database may already be shut; the row is forgotten at the next start.
          }
        })
        .finally(() => this.changed()),
    );
  }

  // ---- Step 1: the subject's practice plan (PD-13) ----------------------------------------------------

  /**
   * Plans a subject's Practice: after the tool finder for a new course, the one-time offer's button, "Plan practice again" and Try
   * again. It follows the user's press, so it runs past the usage stop. It needs the course's yes, and it makes no plan for a course with
   * no Apply concepts (the card says so).
   */
  setUp(subject: string): PracticeResult {
    return this.startPlanning(subject, { previous: false });
  }

  private startPlanning(subject: string, options: { previous: boolean; words?: string }): PracticeResult {
    const db = this.o.db;
    if (planRow(db, subject)?.status !== "approved") return { ok: false, reason: "This course's plan is not confirmed yet." };
    if (this.planning.has(subject)) return { ok: false, reason: "Practice is being planned for this course now." };
    if (this.o.filesBusy?.(subject) === true) return { ok: false, reason: FILES_BUSY };
    if (applyConcepts(db, subject).length === 0) {
      saveNone(db, subject, this.clock);
      this.changed();
      return { ok: true };
    }
    const before = getPlan(db, subject);
    const refines = [...(before === null ? [] : settledRefines(before)), ...(options.words === undefined ? [] : [options.words])];
    startPlan(db, subject, { ...(before === null ? {} : { edits: before.edits }), refines }, this.clock);
    this.planning.add(subject);
    logEvent(db, "practice_plan_started", { subject, refine: options.words !== undefined }, this.clock);
    this.changed();
    this.track(
      this.runPlan(subject, options.previous ? (before?.plan ?? null) : null, refines).finally(() => {
        this.planning.delete(subject);
        this.changed();
      }),
    );
    return { ok: true };
  }

  private async runPlan(subject: string, previous: PracticePlanAnswer | null, refines: string[]): Promise<void> {
    const db = this.o.db;
    try {
      const learner = learnerContext(db);
      const info = learner?.subjects.find((s) => s.code === subject);
      if (learner === null || info === undefined) throw new Error(`no subject ${subject}`);
      const { allowed, ready } = allowedFor(db, subject);
      const result = await runStep1(
        { call: this.callDeps(), ...(this.o.page === undefined ? {} : { page: this.o.page }) },
        {
          learner,
          subject: info,
          concepts: courseConcepts(db, subject),
          settings: getSettings(db, subject),
          allowed,
          readyLanguages: ready,
          links: userLinks(db, subject).map((l) => ({ url: l.url, line: l.line })),
          fileIndex: this.fileIndex(subject),
          ...(refines.length === 0 && previous === null ? {} : { revision: { previous, words: refines } }),
        },
      );
      if (!result.ok) {
        updatePlan(db, subject, { status: "failed", note: failureText(result, PLAN), callId: result.callId });
        logEvent(db, "practice_plan_failed", { subject, outcome: result.outcome, reason: result.reason, callId: result.callId }, this.clock);
        return;
      }
      const edits = carriedEdits(getPlan(db, subject)?.edits ?? { recipes: {}, unticked: [], capstonesDropped: [] }, result.value, allowed);
      updatePlan(db, subject, { status: "ready", plan: result.value, edits, note: null, callId: result.callId, plannedAt: this.clock() });
      logEvent(db, "practice_plan_ready", { subject, callId: result.callId, sources: result.value.sources.length, bank: result.value.bank.length, capstones: result.value.capstones.length }, this.clock);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      try {
        updatePlan(db, subject, { status: "failed", note: programErrorText(e, PLAN) });
        logEvent(db, "practice_plan_failed", { subject, outcome: "program_error", reason }, this.clock);
      } catch (inner) {
        // The app is closing and the database may already be shut; the row is repaired at the next start.
        void inner;
      }
    }
  }

  /** The short index of the problems read from the subject's files, which step 1 reads in place of the problems (PD-14). */
  private fileIndex(subject: string): ReturnType<typeof fileIndexOf> {
    return fileIndexOf(this.o.db, subject, new Map(courseConcepts(this.o.db, subject).map((c) => [c.key, c.title])));
  }

  /** "Refine the plan" on the yes page: the planner reworks the waiting plan with the user's words, and the plan stays as it is until it is replaced. */
  refine(subject: string, words: string): PracticeResult {
    const db = this.o.db;
    const plan = getPlan(db, subject);
    const text = words.trim();
    if (plan === null || plan.status !== "ready" || plan.plan === null) return { ok: false, reason: "The plan is not waiting to be confirmed." };
    if (this.refiningNow.has(subject)) return { ok: false, reason: "The plan is being refined now." };
    if (this.o.filesBusy?.(subject) === true) return { ok: false, reason: FILES_BUSY };
    if (text === "") return { ok: false, reason: "Write what should change first." };
    this.refiningNow.add(subject);
    const refines = [...settledRefines(plan), text];
    // The note stands until the refine has worked out, so words whose refine the app's closing ends come back too. It is not shown while it runs.
    updatePlan(db, subject, { refines, note: REFINE_STOPPED });
    logEvent(db, "practice_refine_requested", { subject, words: text.length }, this.clock);
    this.changed();
    this.track(this.runRefine(subject, plan.plan, refines).finally(() => {
      this.refiningNow.delete(subject);
      this.changed();
    }));
    return { ok: true };
  }

  private async runRefine(subject: string, previous: PracticePlanAnswer, refines: string[]): Promise<void> {
    const db = this.o.db;
    try {
      const learner = learnerContext(db);
      const info = learner?.subjects.find((s) => s.code === subject);
      if (learner === null || info === undefined) throw new Error(`no subject ${subject}`);
      const { allowed, ready } = allowedFor(db, subject);
      const result = await runStep1(
        { call: this.callDeps(), ...(this.o.page === undefined ? {} : { page: this.o.page }) },
        { learner, subject: info, concepts: courseConcepts(db, subject), settings: getSettings(db, subject), allowed, readyLanguages: ready, links: userLinks(db, subject).map((l) => ({ url: l.url, line: l.line })), fileIndex: this.fileIndex(subject), revision: { previous, words: refines } },
      );
      if (!result.ok) {
        // The plan the user is looking at stays; the line says why the refine did not work out.
        updatePlan(db, subject, { note: `${failureText(result, "The refine")} The plan is as it was.`, callId: result.callId });
        logEvent(db, "practice_refine_failed", { subject, outcome: result.outcome, reason: result.reason, callId: result.callId }, this.clock);
        return;
      }
      const edits = carriedEdits(getPlan(db, subject)?.edits ?? { recipes: {}, unticked: [], capstonesDropped: [] }, result.value, allowed);
      updatePlan(db, subject, { plan: result.value, edits, note: null, callId: result.callId, plannedAt: this.clock() });
    } catch (e) {
      updatePlan(db, subject, { note: `${programErrorText(e, "The refine")} The plan is as it was.` });
    }
  }

  /** The yes page's way to ask for capstones when the plan has none (PD-38): a refine with fixed words. */
  askForCapstones(subject: string): PracticeResult {
    const plan = getPlan(this.o.db, subject);
    if (plan?.plan === undefined || plan?.plan === null || plan.plan.capstones.length > 0) return { ok: false, reason: "The plan already has capstones." };
    return this.refine(subject, ASK_FOR_CAPSTONES);
  }

  // ---- What the user decides on the yes page (PD-15) -----------------------------------------------

  private readyPlan(subject: string): { plan: PracticePlanAnswer; edits: PracticeEdits } | null {
    const row = getPlan(this.o.db, subject);
    return row === null || row.status !== "ready" || row.plan === null || this.refiningNow.has(subject) ? null : { plan: row.plan, edits: row.edits };
  }

  /** Changes a concept's recipe to one of the menu's ways ("planned" puts the planner's own back). */
  setRecipe(subject: string, concept: string, preset: string): void {
    const ready = this.readyPlan(subject);
    if (ready === null || !ready.plan.recipes.some((r) => r.concept === concept)) return;
    const recipes = { ...ready.edits.recipes };
    if (preset === PLANNED) delete recipes[concept];
    else {
      const keep = tickedUrls(ready.plan, ready.edits);
      const chosen = presetRecipes(allowedFor(this.o.db, subject).allowed, ready.plan.sources.filter((s) => keep.has(normalizeUrl(s.url) ?? s.url))).find((p) => p.id === preset);
      if (chosen === undefined) return;
      recipes[concept] = chosen.recipe;
    }
    updatePlan(this.o.db, subject, { edits: { ...ready.edits, recipes } });
    this.changed();
  }

  setSourceTicked(subject: string, url: string, ticked: boolean): void {
    const ready = this.readyPlan(subject);
    const n = normalizeUrl(url);
    if (ready === null || n === null || !ready.plan.sources.some((s) => normalizeUrl(s.url) === n)) return;
    const rest = ready.edits.unticked.filter((u) => normalizeUrl(u) !== n);
    updatePlan(this.o.db, subject, { edits: { ...ready.edits, unticked: ticked ? rest : [...rest, url] } });
    this.changed();
  }

  /** The tick on a file on the yes page: an unticked file's problems are not offered to the ladders. True when the tick was set. */
  setFileTicked(subject: string, id: number, ticked: boolean): boolean {
    if (this.readyPlan(subject) === null || !setFileTicked(this.o.db, subject, id, ticked)) return false;
    this.changed();
    return true;
  }

  setCapstoneDropped(subject: string, key: string, dropped: boolean): void {
    const ready = this.readyPlan(subject);
    if (ready === null || !ready.plan.capstones.some((c) => c.key === key)) return;
    const rest = ready.edits.capstonesDropped.filter((k) => k !== key);
    updatePlan(this.o.db, subject, { edits: { ...ready.edits, capstonesDropped: dropped ? [...rest, key] : rest } });
    this.changed();
  }

  /** Confirm the placements, sources and course capstones together. Work on
   * an existing task stays with its Library id, including through a replan. */
  approve(subject: string): PracticeResult {
    const db = this.o.db;
    const ready = this.readyPlan(subject);
    if (ready === null) return { ok: false, reason: "The plan is not waiting to be confirmed." };
    const { plan, edits } = ready;
    const concepts = applyConcepts(db, subject);
    const byKey = new Map(concepts.map((c) => [c.key, c]));
    const ticked = tickedUrls(plan, edits);
    const now = this.clock();
    let made = 0;
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE practice_sources SET ticked = 0 WHERE subject_code = ? AND kind = 'link'").run(subject);
      const sourceIds = new Map<string, number>();
      for (const s of plan.sources) {
        const n = normalizeUrl(s.url) ?? s.url;
        sourceIds.set(n, saveSource(db, subject, s, ticked.has(n), this.clock));
      }
      for (const c of concepts) {
        const proposal = plan.recipes.find((p) => p.concept === c.key);
        const recipe = recipeFor(plan, edits, c.key);
        if (!recipe || !proposal) continue;
        const task = taskName(proposal.task ?? c.title);
        const placement = { subject, key: c.key, section: c.section, position: c.position };
        const local = entryByKey(db, subject, c.key);
        const selected = proposal.reuse == null ? null : entryById(db, proposal.reuse);
        if (selected && selected.noteId !== c.noteId) throw new Error("The skill belongs to another note.");
        if (selected && selected.id !== local?.id) {
          holdSkill(db, selected.id, placement, proposal.target ?? (fullLadder(db, selected.id).length || null));
          if (edits.recipes[c.key]) setEntryRecipe(db, selected.id, recipe, false);
        } else if (local && local.noteId === c.noteId && (!proposal.task || local.task?.toLowerCase() === task.toLowerCase())) {
          holdSkill(db, local.id, placement, proposal.target ?? local.target);
          if ((!sharedSkill(db, local.id) || edits.recipes[c.key]) && JSON.stringify(local.recipe) !== JSON.stringify(recipe)) {
            setEntryRecipe(db, local.id, recipe, false);
            if (untouched(db, local) && !sharedSkill(db, local.id)) {
              deleteRungs(db, local.id);
              withdrawUnstarted(db, local.id, "its practice plan changed");
            }
          }
        } else {
          const title = task === c.title ? c.title : `${c.title} · ${task}`;
          insertEntry(db, { ...placement, kind: "skill", conceptKey: c.key, noteId: c.noteId, title, recipe, task }, this.clock);
          made++;
        }
      }
      linkFileSkills(db, subject);
      for (const p of plan.bank) {
        const n = normalizeUrl(p.source) ?? p.source;
        if (ticked.has(n)) saveBankProblem(db, subject, p, sourceIds.get(n) ?? null, this.clock);
      }
      for (const cap of plan.capstones) {
        if (edits.capstonesDropped.includes(cap.key)) continue;
        const needed = cap.needs.flatMap((k) => byKey.get(k) ?? []);
        const first = needed[0];
        if (first === undefined) continue;
        const last = needed.reduce((a, b) => (b.position > a.position ? b : a), first);
        const fields = { section: last.section, position: last.position + 0.5, title: cap.title, recipe: effectiveRecipe(cap.recipe, ticked), needs: cap.needs };
        const existing = entryByKey(db, subject, cap.key);
        if (existing) {
          db.prepare("UPDATE practice_entries SET section = ?, position = ?, title = ?, needs = ? WHERE id = ?").run(fields.section, fields.position, fields.title, JSON.stringify(fields.needs), existing.id);
          if (JSON.stringify(existing.recipe) !== JSON.stringify(fields.recipe)) {
            setEntryRecipe(db, existing.id, fields.recipe, false);
            if (untouched(db, existing)) {
              deleteRungs(db, existing.id);
              withdrawUnstarted(db, existing.id, "its practice plan changed");
            }
          }
        } else {
          insertEntry(db, { ...fields, subject, kind: "capstone", key: cap.key, conceptKey: null, noteId: null }, this.clock);
          made++;
        }
      }
      syncTargets({ db, clock: this.clock });
      updatePlan(db, subject, { status: "approved", approvedAt: now });
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    logEvent(db, "practice_plan_approved", { subject, entries: made, capstones: plan.capstones.length - edits.capstonesDropped.length }, this.clock);
    // The sections whose skills can be practised now are planned in the background (PD-44), and their skills join the New list.
    this.queueNeeded(subject, { open: true });
    this.conceptsAdded(subject);
    this.o.onConceptStarted?.();
    this.changed();
    return { ok: true };
  }

  /**
   * Switches a course's Practice on or off: the switch on the course plan's yes page, and "No thanks" on the offer of a course
   * from before Practice. Off, the yes of the course plans no Practice and reads no file for problems.
   */
  setWanted(subject: string, on: boolean): void {
    if (setPracticeWanted(this.o.db, subject, on, this.clock)) this.changed();
  }

  // ---- Settings (PD-12) -------------------------------------------------------------------------------------

  setSwitch(subject: string, which: SwitchName, on: boolean): void {
    if (saveSwitch(this.o.db, subject, which, on, this.clock)) this.changed();
  }

  setWords(subject: string, words: string): void {
    if (saveWords(this.o.db, subject, words, this.clock)) this.changed();
  }

  addLink(subject: string, url: string, line: string): PracticeResult {
    if (normalizeUrl(url) === null) return { ok: false, reason: "That is not a web address. It must start with https://." };
    if (!addLink(this.o.db, subject, url, line, this.clock)) return { ok: false, reason: "This link is already in the list." };
    this.changed();
    return { ok: true };
  }

  removeLink(subject: string, id: number): void {
    removeLink(this.o.db, subject, id, this.clock);
    this.changed();
  }

  setLinkLine(subject: string, id: number, line: string): void {
    saveLinkLine(this.o.db, subject, id, line, this.clock);
    this.changed();
  }

  // ---- Step 2: a section's ladders (PD-44) -----------------------------------------------------------------------

  /** A concept was started (a lesson ended): the first started concept of a section brings its ladders, in the background. */
  conceptStarted(noteId: string): void {
    // Several courses can have distinct skills on the same note.
    const subjects = this.o.db.prepare("SELECT DISTINCT subject_code FROM plan_concepts WHERE note_id = ? AND status <> 'dropped'").all(noteId) as { subject_code: string }[];
    const approved = subjects.filter((s) => getPlan(this.o.db, s.subject_code)?.status === "approved");
    if (approved.length === 0) return;
    // An early section ladder can predate work on related skills. Only the
    // start needs another look when the lesson opens this skill.
    const opened = checkSkillStarts(this.o.db, noteId);
    for (const entry of opened) {
      if (entry.subject && getPlan(this.o.db, entry.subject)?.status === "approved" && this.auto()
        && relatedSkills(this.o.db, [entry], this.o.notes).has(entry.key)) this.starts.add(entry.id);
    }
    for (const s of approved) this.queueNeeded(s.subject_code, { open: true });
    // The skill may have joined the New list: it gets its first item (its ladder may still be planned first).
    this.o.onConceptStarted?.();
  }

  /**
   * A course has Apply concepts it did not have: a refine or a split added them, a depth was raised, or they came while the Practice plan
   * waited for its yes. Each one without a skill gets an entry with no recipe yet, and its section's ladders are planned in the background,
   * with a proposed recipe the user can change. A skill in `raised` has rested since its concept was lowered: its section is planned
   * when it never got a ladder.
   */
  conceptsAdded(subject: string, raised: readonly string[] = []): void {
    const db = this.o.db;
    if (getPlan(db, subject)?.status !== "approved") return;
    const sections = new Set<string>();
    // One course can gain several split lenses together. Another split's trim may still move a skill into its place.
    const splitting = pendingNotes(conceptRows(db).filter((c) => c.entry.splitFrom));
    for (const c of applyConcepts(db, subject)) {
      if (splitting.has(c.noteId)) continue;
      const held = entryByKey(db, subject, c.key);
      if (held !== null) {
        if (raised.includes(c.key) && held.section !== null && missing(db, held)) sections.add(held.section);
        continue;
      }
      insertEntry(db, { kind: "skill", subject, section: c.section, key: c.key, conceptKey: c.key, noteId: c.noteId, title: c.title, position: c.position, recipe: null, recipeNotice: true }, this.clock);
      const key = sectionKey(subject, c.section);
      if (this.sectionsRunning.has(key)) this.additionsDuringPlanning.add(key);
      sections.add(c.section);
    }
    if (sections.size === 0) return;
    logEvent(db, "practice_concepts_added", { subject, sections: [...sections] }, this.clock);
    this.queueNeeded(subject, { sections });
    this.changed();
  }

  /**
   * The user changed how deep some of a course's ideas go. An idea newly at Apply gets a skill, one that was lowered rests by itself (the
   * view practice_placements), and the writer looks again at what can be practised now.
   */
  depthsChanged(subject: string, keys: readonly string[]): void {
    this.conceptsAdded(subject, keys);
    this.o.onConceptStarted?.();
    this.changed();
  }

  /**
   * Queues, in the background, the sections of an approved plan that have an entry with no ladder: the open sections (`open`: those with a
   * started concept, or every section of a course learned in class, whose skills need no lesson), or the given sections. They run in teaching
   * order. A section that waits, runs, or failed is left alone: a failure is the user's to try again. Nothing is queued while ladders are
   * planned only when the user asks.
   */
  private queueNeeded(subject: string, scope: { open: true } | { sections: ReadonlySet<string> }): void {
    if (!this.auto()) return;
    const db = this.o.db;
    const entries = entriesOf(db, subject).filter((e) => e.active);
    const started = startedNotes(db);
    const inClass = classCourses(db).has(subject);
    const startedSections = new Set(courseConcepts(db, subject).filter((c) => started.has(c.noteId)).map((c) => c.section));
    let queued = false;
    for (const section of new Set(entries.map((e) => e.section ?? ""))) {
      if (section === "") continue;
      if ("open" in scope ? !inClass && !startedSections.has(section) : !scope.sections.has(section)) continue;
      const lacking = entries.filter((e) => e.section === section && (missing(db, e) || this.starts.has(e.id)));
      if (lacking.length === 0) continue;
      const run = sectionRun(db, subject, section);
      if (run !== null && run.status !== "planned") continue;
      saveSectionRun(db, subject, section, { status: "waiting" }, this.clock);
      queued = true;
    }
    if (queued) {
      this.changed();
      this.kick();
    }
  }

  /** A failed section with complete ladders can only be a replan. Otherwise leave the ladders already made alone. */
  retrySections(sections: readonly { subject: string; section: string }[]): void {
    for (const { subject, section } of sections) {
      if (sectionRun(this.o.db, subject, section)?.status !== "failed") continue;
      const lacking = entriesOf(this.o.db, subject).some((e) => e.active && e.section === section && missing(this.o.db, e));
      this.planSection(subject, section, lacking ? "missing" : "all");
    }
  }

  /**
   * "Plan it now" (scope "missing") plans only the section's entries that have no ladder; "Plan this section again" (scope "all") plans
   * every entry of the section again. Both run now, past the usage stop, because the user pressed.
   */
  planSection(subject: string, section: string, scope: "missing" | "all"): void {
    const db = this.o.db;
    if (getPlan(db, subject)?.status !== "approved" && entriesOf(db, subject).length === 0) return;
    if (!entriesOf(db, subject).some((e) => e.section === section && e.active)) return;
    if (this.sectionsRunning.has(sectionKey(subject, section))) return;
    this.track(this.runSection(subject, section, scope));
  }

  /**
   * Where a finished lesson's page offers to plan ladders: while ladders are planned only when asked, the lesson's course has an approved
   * Practice plan, the lesson's concept is one of its skills with no ladder, and its section is not being planned. Null otherwise. Asked
   * again after each lesson, so a later skill of a section still lacking ladders brings the offer again.
   */
  ladderOffer(subject: string, noteId: string): LadderOfferPlace | null {
    const db = this.o.db;
    if (this.auto() || getPlan(db, subject)?.status !== "approved") return null;
    const local = entriesOf(db, subject).find((e) => e.kind === "skill" && e.noteId === noteId);
    const entry = local;
    if (entry == null || entry.subject === null || entry.section === null || !missing(db, entry)) return null;
    if (this.sectionsRunning.has(sectionKey(entry.subject, entry.section))) return null;
    return { subject: entry.subject, section: entry.section };
  }

  /** The offered section's ladders now: how many lack one, whether they are being planned or failed, and whether a press runs past the usage stop. */
  async ladderOfferState(subject: string, section: string): Promise<LadderOfferState | null> {
    const db = this.o.db;
    const entries = entriesOf(db, subject).filter((e) => e.section === section && e.active);
    if (entries.length === 0) return null;
    const lacking = entries.filter((e) => missing(db, e)).length;
    const run = sectionRun(db, subject, section);
    const status: LadderOfferState["status"] =
      this.sectionsRunning.has(sectionKey(subject, section)) || run?.status === "planning" || run?.status === "waiting"
        ? "planning"
        : run?.status === "failed"
          ? "failed"
          : lacking === 0
            ? "planned"
            : "not_planned";
    const stop = this.o.usage === undefined ? null : await this.o.usage.stopFor(resolveSetting(db, "practice_ladder_planner").model);
    return { section, missing: lacking, status, note: status === "failed" ? (run?.note ?? null) : null, pastStop: stop !== null };
  }

  /** Runs the sections that wait in the background, one at a time, unless the usage stop holds them. */
  kick(): void {
    if (this.stopped || this.pumping !== null) return;
    this.pumping = this.pump()
      .catch((e: unknown) => void logEvent(this.o.db, "practice_section_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock))
      .finally(() => {
        this.pumping = null;
      });
  }

  private async pump(): Promise<void> {
    const db = this.o.db;
    while (!this.stopped && this.auto()) {
      const next = sectionRuns(db).find((r) => r.status === "waiting" && !this.sectionsRunning.has(sectionKey(r.subject, r.section)));
      if (next === undefined) return;
      const stop = this.o.usage === undefined ? null : await this.o.usage.stopFor(resolveSetting(db, "practice_ladder_planner").model);
      if (stop !== null) {
        this.hold(stop.until);
        return;
      }
      await this.runSection(next.subject, next.section, "missing");
    }
  }

  /** The usage stop holds the waiting sections: they say so, and start by themselves when the window resets. */
  private hold(until: string): void {
    const note = usageWaitNote(this.o.db, "practice_ladder_planner", new Date(until), this.clock());
    for (const r of sectionRuns(this.o.db)) if (r.status === "waiting") saveSectionRun(this.o.db, r.subject, r.section, { status: "waiting", note, holdUntil: until }, this.clock);
    this.changed();
    this.wake?.cancel();
    const wait = Math.max(1000, Date.parse(until) - this.clock().getTime());
    this.wake = (this.o.schedule ?? defaultSchedule)(() => {
      this.wake = null;
      this.kick();
    }, wait);
  }

  /** The usage percents changed: sections held at the old ones are judged again at once. */
  usageSettingsChanged(): void {
    this.wake?.cancel();
    this.wake = null;
    this.kick();
  }

  /** Plans one section's ladders: the entries with no ladder ("missing"), or every entry of the section ("all"). */
  private async runSection(subject: string, section: string, scope: "missing" | "all"): Promise<void> {
    const db = this.o.db;
    const key = sectionKey(subject, section);
    if (this.sectionsRunning.has(key)) return;
    this.sectionsRunning.add(key);
    saveSectionRun(db, subject, section, { status: "planning" }, this.clock);
    this.changed();
    try {
      const all = entriesOf(db, subject).filter((e) => e.section === section && e.active);
      const starts = new Map(all.filter((e) => this.starts.delete(e.id) && !missing(db, e) && untouched(db, e))
        .map((e) => [e.key, rungsOf(db, e.id)]));
      const entries = all.filter((e) => starts.has(e.key) || missing(db, e) || (scope === "all" && !sharedSkill(db, e.id)));
      const extend = new Map(entries.filter((e) => missing(db, e) && fullLadder(db, e.id).length)
        .map((e) => [e.key, fullLadder(db, e.id)]));
      if (entries.length === 0) {
        saveSectionRun(db, subject, section, { status: "planned" }, this.clock);
        return;
      }
      const learner = learnerContext(db);
      const info = learner?.subjects.find((s) => s.code === subject);
      if (learner === null || info === undefined) throw new Error(`no subject ${subject}`);
      const concepts = courseConcepts(db, subject);
      const { allowed } = allowedFor(db, subject);
      const result = await runStep2(
        { call: this.callDeps(), ...(this.o.page === undefined ? {} : { page: this.o.page }) },
        {
          learner,
          subject: info,
          section,
          entries,
          extend,
          starts,
          related: relatedSkills(db, entries, this.o.notes),
          studied: studiedConceptKeys(db, subject),
          concepts: concepts.filter((c) => c.section === section),
          allConcepts: concepts,
          bank: usableBank(db, subject, entries),
          files: fileSourcesOf(db, subject),
          sources: sourcesOf(db, subject),
          allowed,
          words: getSettings(db, subject).words,
          broken: brokenOf(db, subject),
        },
      );
      if (!result.ok) {
        saveSectionRun(db, subject, section, { status: "failed", note: failureText(result, LADDERS), callId: result.callId }, this.clock);
        logEvent(db, "practice_section_failed", { subject, section, outcome: result.outcome, reason: result.reason, callId: result.callId }, this.clock);
        // An outage stops the background sections that wait for the same call, and says why (RD-48); Plan it now tries one.
        if (result.outage !== undefined) this.failWaiting(failureText(result, LADDERS));
        return;
      }
      const laid = this.saveLadders(subject, entries, result.value, result.callId, extend, starts);
      saveSectionRun(db, subject, section, { status: "planned", callId: result.callId }, this.clock);
      this.o.onLaddersPlanned?.(laid);
      logEvent(db, "practice_section_planned", { subject, section, entries: entries.length, callId: result.callId }, this.clock);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      try {
        saveSectionRun(db, subject, section, { status: "failed", note: programErrorText(e, LADDERS) }, this.clock);
      } catch (inner) {
        void inner;
      }
    } finally {
      this.sectionsRunning.delete(key);
      if (this.additionsDuringPlanning.delete(key)) this.queueNeeded(subject, { sections: new Set([section]) });
      this.changed();
    }
  }

  private failWaiting(note: string): void {
    for (const r of sectionRuns(this.o.db)) if (r.status === "waiting") saveSectionRun(this.o.db, r.subject, r.section, { status: "failed", note }, this.clock);
  }

  /**
   * Writes the ladders one call planned: each entry's rungs, the recipe proposed for an entry that had none, and a bank row for each
   * outside problem named. An entry with progress keeps its phase and its rung number, kept inside the new ladder; its waiting item that was
   * not started is withdrawn, and written again from the new rung (PD-17). Returns the entries that got a ladder.
   */
  private saveLadders(subject: string, entries: readonly EntryRow[], answer: Step2Answer, callId: number, extend: Map<string, ReturnType<typeof fullLadder>>, starts: ReadonlyMap<string, unknown>): number[] {
    const db = this.o.db;
    const laid: number[] = [];
    db.exec("BEGIN");
    try {
      for (const planned of answer.entries) {
        const planStart = entries.find((e) => e.key === planned.entry);
        if (planStart === undefined) continue;
        // The call took a while: the entry may have moved since, so its phase and rung are read again.
        let entry = entryByKey(db, subject, planned.entry);
        if (entry === null || !entry.active || entry.id !== planStart.id) continue;
        if (starts.has(entry.key)) {
          if (entry.startChosen === null && untouched(db, entry)) {
            setPlannedStart(db, entry.id, planned.start.rung, planned.start.reason.trim() || null);
            if (placeEntry(db, entry.id)) laid.push(entry.id);
          }
          continue;
        }
        let original = extend.get(entry.key);
        if (entry.kind === "skill" && entry.task === null) {
          if (planned.reuse != null) {
            const existing = entryById(db, planned.reuse);
            if (!existing || existing.noteId !== entry.noteId) throw new Error("The skill belongs to another note.");
            holdSkill(db, existing.id, { subject, key: entry.key, section: entry.section!, position: entry.position }, planned.target!);
            db.prepare("INSERT OR IGNORE INTO practice_problem_skills SELECT problem_id, ? FROM practice_problem_skills WHERE entry_id = ?").run(existing.id, entry.id);
            db.prepare("DELETE FROM practice_problem_skills WHERE entry_id = ?").run(entry.id);
            db.prepare("DELETE FROM practice_entries WHERE id = ?").run(entry.id);
            entry = existing;
            original = fullLadder(db, existing.id);
            linkFileSkills(db, subject);
          } else {
            const task = taskName(planned.task!);
            db.prepare("UPDATE practice_entries SET task = ?, title = ? WHERE id = ?").run(task, `${entry.title} · ${task}`, entry.id);
          }
        }
        if (entry.recipe === null && planned.recipe !== null) setEntryRecipe(db, entry.id, planned.recipe, true);
        const rungs = planned.rungs.map((r, i) => ({ number: i + 1, kind: r.kind, items: r.items }));
        for (const r of rungs) for (const item of r.items) {
          if (item.origin !== "outside" || !item.url || !item.name) continue;
          saveLadderProblem(db, subject, item.name, item.url, this.clock);
          const id = problemId(db, item);
          if (id !== null) linkProblem(db, id, subject, { needs: item.alsoUses ?? [] }, null);
        }
        if (original) {
          const top = fullLadder(db, entry.id).length;
          const added = rungs.map((r) => ({ ...r, number: r.number + original.length, items: r.items.map((item) => ({
            ...item, varies: item.varies?.replace(/^\d+/, (n) => String(Number(n) + original.length)) ?? null,
          })) })).filter((r) => r.number > top);
          appendRungs(db, entry.id, added, callId, this.clock);
          laid.push(entry.id);
          continue;
        }
        replaceRungs(db, entry.id, rungs, callId, this.clock);
        if (entry.phase === "mastered" || (entry.phase !== "new" && entry.rung > rungs.length)) patchEntry(db, entry.id, { rung: rungs.length });
        withdrawUnstarted(db, entry.id, "its ladder was planned again");
        // An untouched entry takes the start suggested for its new ladder; one with results keeps the start its record began from (replay.ts).
        if (untouched(db, entry)) setPlannedStart(db, entry.id, planned.start.rung, planned.start.reason.trim() || null);
        placeEntry(db, entry.id);
        laid.push(entry.id);
      }
      syncTargets({ db, clock: this.clock });
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return laid;
  }

  /**
   * The rung the user chose for an untouched entry to start on; null, or the suggested rung itself, goes back to the suggestion. Returns
   * the entry's id when it was saved, so its first item can be written again; null when the entry cannot take a start any more.
   */
  setEntryStart(subject: string, key: string, rung: number | null): number | null {
    const db = this.o.db;
    const entry = entryByKey(db, subject, key);
    if (entry === null || entry.kind === "rehearsal" || !untouched(db, entry)) return null;
    const top = topRung(rungsOf(db, entry.id));
    if (top < 2 || (rung !== null && (!Number.isInteger(rung) || rung < 1 || rung > top))) return null;
    const suggested = suggestedStart(entry, top, isStudied(db, entry));
    setChosenStart(db, entry.id, rung === null || rung === suggested ? null : rung);
    placeEntry(db, entry.id);
    logEvent(db, "practice_start_chosen", { subject, entry: key, rung: rung ?? suggested, suggested }, this.clock);
    this.changed();
    return entry.id;
  }

  /** The user has looked at a proposed recipe (or changed it): the notice goes. */
  dismissRecipeNotice(subject: string, key: string): void {
    const entry = entryByKey(this.o.db, subject, key);
    if (entry === null) return;
    clearRecipeNotice(this.o.db, entry.id);
    this.changed();
  }

  /** Changes the recipe of an entry to one of the menu's ways; its ladder is planned again when the entry was never tried. */
  setEntryRecipe(subject: string, key: string, preset: string): void {
    const db = this.o.db;
    const entry = entryByKey(db, subject, key);
    if (entry === null || !entry.active || entry.kind === "rehearsal") return;
    const sources = sourcesOf(db, subject).filter((s) => s.ticked);
    const chosen = presetRecipes(allowedFor(db, subject).allowed, sources).find((p) => p.id === preset);
    if (chosen === undefined) return;
    setEntryRecipe(db, entry.id, chosen.recipe, false);
    if (untouched(db, entry) && !sharedSkill(db, entry.id)) {
      deleteRungs(db, entry.id);
      withdrawUnstarted(db, entry.id, "its way of practising changed");
    }
    this.changed();
    if (entry.section !== null) this.queueNeeded(subject, { sections: new Set([entry.section]) });
  }
}

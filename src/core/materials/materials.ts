// A course's materials (milestone 5b, step 4): the one place where a file given to a course is followed up.
//
// The queue that takes files in (sources/inbox.ts) only saves each as a source. This object is told what became of every drop,
// and does the rest:
//   1. it keeps what the list of files cannot show by itself: a zip's or folder's counts, and a file that could not be read;
//   2. it gives each new file its row of uses. One call sorts all the files of a new course before it is planned, and one all the
//      files of a later drop (sort.ts); the user looks at the result and starts the plan (Librarian.planFiles). A course being
//      planned with files nobody has sorted leaves that to the planner, which reads every file anyway;
//   3. it sends each sorted file on by its uses: a file the course is taught from to the Librarian (a course made from the user's
//      pages plans what the file brings), a file that only fills gaps to the next refine, a file with problems or solutions to
//      Practice's reader.
// The user corrects any file's uses here too, and answers the questions a file can raise: whether a file with a known name and
// other words is a new version of the one the course has, whether a kept solution answers the problem the app thinks, and, on the
// form that makes a course, whether a whole book given beside other files is taught from or only fills gaps.
//
// A new file of a course that has its plan is read by nobody until it is sorted, so a writer of notes never reads an answer key
// in the short time before the sorting call answers. A file with no row at all was given before uses existed, or before the
// course's first plan: it is read as course material, as before.
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { learnerContext } from "../learner.ts";
import { wantsLines } from "../librarian/sifting.ts";
import { planRow, refineFiles } from "../librarian/state.ts";
import { failureText } from "../calls/failure.ts";
import { attachSolution, bankOfFile, fileSourceByFileId, keptSolution, setKeptState } from "../practice/files-store.ts";
import type { EntryOutcome } from "../sources/inbox.ts";
import { removeOwnSource } from "../sources/remove.ts";
import type { SourceRecord, SourceStore } from "../sources/store.ts";
import type { CoursePlan } from "../../shared/courses.ts";
import { mayRead, roleOfUses, type CopyAnswer, type MaterialRole, type MaterialsResult, type MaterialUse, type UsesTouch } from "../../shared/materials.ts";
import { studyDayOf } from "../study-day.ts";
import { deleteIntake, intakeById, intakesOf, recordIntake } from "./intakes.ts";
import { applySorted, runSort, SORT_BATCH, type SortFile } from "./sort.ts";
import { ensureMaterial, forgetLoneRole, isUnsorted, materialRow, materialRows, setCopyOf, setMaterial, setReplacedBy, tidyUses, usesInForce } from "./uses.ts";

/** What follows from a file's uses in the other parts of the app. */
export interface MaterialsRoutes {
  /** A course got files it is taught from: a course made from the user's pages plans what they bring, after the user's look at `files`, all the files sorted together. */
  pagesAdded(subject: string, files: readonly string[]): void;
  /** These files only fill gaps: they wait for the next refine, unless a plan has read them already. */
  pickForRefine(subject: string, ids: readonly string[]): void;
  /** A file is no longer read by planners: it leaves the next refine. */
  unpickForRefine(subject: string, id: string): void;
  /** The uses that decide what Practice reads have changed: it brings its rows in step and reads what waits. */
  problemFilesChanged(subject: string): void;
  /** The course's files of course facts may have changed: its timetable is read from them (timetable/timetables.ts). */
  factsFilesChanged(subject: string): void;
}

export interface MaterialsOptions {
  db: StudyDb;
  sources: SourceStore;
  routes: MaterialsRoutes;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  usage?: PlanUsage;
  /** How many notes of a course cite a saved source; the Library knows (view.ts). */
  citingNotes?: (subject: string, sourceId: string) => number;
  /** Called after what the window shows has changed. */
  onChange?: () => void;
}

const NO: (reason: string) => MaterialsResult = (reason) => ({ ok: false, reason });
const NOT_A_FILE = "That file is not one of this course's files.";

export class Materials {
  private readonly o: MaterialsOptions;
  private readonly clock: Clock;
  /** The files a sorting call is deciding on now, by course. */
  private readonly sortingNow = new Map<string, Set<string>>();
  /** Why a course's last sorting did not work out, until the next one starts. */
  private readonly problems = new Map<string, string>();
  private tail: Promise<void> = Promise.resolve();

  constructor(options: MaterialsOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
  }

  /** Resolves when every sorting started so far is done (tests wait on this). */
  idle(): Promise<void> {
    return this.tail;
  }

  private changed(): void {
    this.o.onChange?.();
  }

  private callDeps(): CallDeps {
    return { ...this.o.call, db: this.o.db, clock: this.clock, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) };
  }

  /** True while a call is sorting this file, or any file of the course when no file is named. */
  sorting(subject: string, sourceId?: string): boolean {
    const now = this.sortingNow.get(subject);
    return now !== undefined && (sourceId === undefined ? now.size > 0 : now.has(sourceId));
  }

  sortProblem(subject: string): string | null {
    return this.problems.get(subject) ?? null;
  }

  /** The course's own file by its id, or null when it is not one. */
  private file(subject: string, sourceId: string): SourceRecord | null {
    const record = this.o.sources.record(sourceId, subject);
    return record?.kind === "yours" ? record : null;
  }

  /** True while a file given now needs no sorting of its own: the course is still being made, or its first plan reads every file and sorts the ones nobody has. */
  private beforeFirstPlan(subject: string): boolean {
    const status = planRow(this.o.db, subject)?.status;
    return status === undefined || status === "queued" || status === "failed";
  }

  // ---- A drop of files ----------------------------------------------------------------------------------------------

  /** The hook of the queue that takes files in: told what became of each thing of one drop, once all of it is done. */
  async afterDrop(subject: string, entries: readonly EntryOutcome[]): Promise<void> {
    const db = this.o.db;
    for (const entry of entries) recordIntake(db, subject, entry, this.clock);
    const fresh = entries.flatMap((e) => e.taken).filter((t) => !t.had);
    this.changed();
    if (fresh.length === 0 || this.beforeFirstPlan(subject)) return;
    const sameDrop = new Set(fresh.map((t) => t.source.id));
    const toSort: string[] = [];
    for (const { source } of fresh) {
      if (materialRow(db, subject, source.id) !== null) continue;
      // Read by nobody until it is sorted.
      ensureMaterial(db, subject, source.id, [], null, this.clock);
      const older = this.changedCopyOf(subject, source, sameDrop);
      if (older === null) toSort.push(source.id);
      else setCopyOf(db, subject, source.id, older.id);
    }
    this.changed();
    await this.track(this.sortAndRoute(subject, toSort));
  }

  /**
   * The file of the course that this new file looks like a changed copy of: the same name, in the same place of its folder when both
   * have one, and other words (the same words would have been the same source). It is a guess, so the user is asked. The files of
   * one drop are never each other's copies.
   */
  private changedCopyOf(subject: string, fresh: SourceRecord, sameDrop: ReadonlySet<string>): SourceRecord | null {
    const name = fresh.fileName?.toLowerCase();
    if (name === undefined) return null;
    const rows = materialRows(this.o.db, subject);
    const like = this.o.sources.forSubject(subject).filter((r) => {
      if (r.kind !== "yours" || r.id === fresh.id || sameDrop.has(r.id) || r.fileName?.toLowerCase() !== name) return false;
      if (r.path !== undefined && fresh.path !== undefined && r.path !== fresh.path) return false;
      const row = rows.get(r.id);
      return row === undefined || (row.replacedBy === null && row.copyOf === null);
    });
    return like.sort((a, b) => a.takenAt.localeCompare(b.takenAt)).at(-1) ?? null;
  }

  // ---- Sorting ------------------------------------------------------------------------------------------------------

  private track(work: Promise<void>): Promise<void> {
    const done = work.catch((e: unknown) => {
      logEvent(this.o.db, "materials_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock);
    });
    this.tail = this.tail.then(() => done);
    return done;
  }

  /** "Sort them": one call (several for a very large course) proposes the uses of every file of the course nobody has sorted. */
  sortCourse(subject: string): MaterialsResult {
    if (this.sorting(subject)) return NO("These files are being sorted now.");
    const rows = materialRows(this.o.db, subject);
    const ids = this.o.sources
      .forSubject(subject)
      .filter((r) => r.kind === "yours" && isUnsorted(rows.get(r.id) ?? null) && (rows.get(r.id)?.copyOf ?? null) === null)
      .map((r) => r.id);
    if (ids.length === 0) return NO("Every file of this course is sorted.");
    void this.track(this.sortAndRoute(subject, ids));
    return { ok: true };
  }

  /**
   * What the user wants from the course has changed, and it leads how files are used. The files that wait for the user's look before
   * a plan is made from them are sorted again, apart from the ones the user has set by hand.
   */
  wantsChanged(subject: string): void {
    if (planRow(this.o.db, subject)?.status !== "files") return;
    const again = (): Promise<void> => this.sortAndRoute(subject, this.notByHand(subject));
    // A sorting that runs now goes by the earlier words, so the new one starts after it.
    void this.track(this.sorting(subject) ? this.tail.then(again) : again());
  }

  /** "Sort again", before a plan is made from the files: every file the user has not set by hand is sorted anew. */
  sortAgain(subject: string): MaterialsResult {
    if (this.sorting(subject)) return NO("These files are being sorted now.");
    if (planRow(this.o.db, subject)?.status !== "files") return NO("The course is planned from these files already. Change a file's use in its row.");
    const ids = this.notByHand(subject);
    if (ids.length === 0) return NO("You have set every file of this course by hand.");
    void this.track(this.sortAndRoute(subject, ids));
    return { ok: true };
  }

  /** The course's files whose uses the user has not set, without those that wait for an answer on being a newer version. */
  private notByHand(subject: string): string[] {
    const rows = materialRows(this.o.db, subject);
    return this.o.sources
      .forSubject(subject)
      .filter((r) => r.kind === "yours" && rows.get(r.id)?.sortedBy !== "user" && (rows.get(r.id)?.copyOf ?? null) === null)
      .map((r) => r.id);
  }

  /** Sorts these files of a course, in calls of at most SORT_BATCH files, and sends each sorted file on. */
  private async sortAndRoute(subject: string, ids: readonly string[]): Promise<void> {
    const learner = learnerContext(this.o.db);
    const info = learner?.subjects.find((s) => s.code === subject);
    if (ids.length === 0 || learner === null || info === undefined) return;
    const now = this.sortingNow.get(subject) ?? new Set<string>();
    this.sortingNow.set(subject, now);
    for (const id of ids) now.add(id);
    this.problems.delete(subject);
    this.changed();
    try {
      for (let at = 0; at < ids.length; at += SORT_BATCH) {
        const batch = ids.slice(at, at + SORT_BATCH);
        const files: SortFile[] = batch.flatMap((id) => {
          const record = this.file(subject, id);
          return record === null ? [] : [{ id, name: record.fileName ?? record.title, path: record.path ?? null, text: this.o.sources.text(id) ?? "" }];
        });
        if (files.length === 0) continue;
        const asked = new Set(files.map((f) => f.id));
        const rows = materialRows(this.o.db, subject);
        const sorted = this.o.sources
          .forSubject(subject)
          .filter((r) => r.kind === "yours" && !asked.has(r.id) && !isUnsorted(rows.get(r.id) ?? null))
          .map((r) => ({ id: r.id, name: r.fileName ?? r.title, kind: rows.get(r.id)?.kind ?? "", uses: usesInForce(rows.get(r.id) ?? null) }));
        const sections = (planRow(this.o.db, subject)?.plan?.sections ?? []).map((s) => s.title);
        const result = await runSort({ call: this.callDeps(), sources: this.o.sources }, { subject: info, wants: wantsLines(info), sections, files, sorted });
        if (!result.ok) {
          this.problems.set(subject, failureText(result, "Sorting these files"));
          logEvent(this.o.db, "materials_sort_failed", { subject, files: files.length, outcome: result.outcome, reason: result.reason, callId: result.callId }, this.clock);
          return;
        }
        const done = applySorted(this.o.db, subject, result.value.files, asked, new Set(), this.clock);
        logEvent(this.o.db, "materials_sorted", { subject, files: done.length, callId: result.callId }, this.clock);
        this.route(subject, done, new Map());
      }
    } finally {
      for (const id of ids) now.delete(id);
      this.changed();
    }
  }

  /**
   * What a course's plan said of its files (the planner sorts the ones that a failed sorting left, in its own call), and what follows
   * for Practice. A file somebody has sorted keeps its uses, whatever the plan says of it.
   */
  planSorted(subject: string, plan: CoursePlan): void {
    const rows = materialRows(this.o.db, subject);
    const known = new Set(
      this.o.sources
        .forSubject(subject)
        .filter((r) => r.kind === "yours" && isUnsorted(rows.get(r.id) ?? null))
        .map((r) => r.id),
    );
    const taughtFrom = new Set(plan.sections.flatMap((s) => s.concepts.flatMap((c) => (c.passages ?? []).map((p) => p.source))));
    const done = applySorted(this.o.db, subject, plan.files ?? [], known, taughtFrom, this.clock);
    if (done.length > 0) logEvent(this.o.db, "materials_sorted", { subject, files: done.length, by: "planner" }, this.clock);
    this.o.routes.problemFilesChanged(subject);
    this.changed();
  }

  /** The course's plan was confirmed: its files that hold problems can be read now. */
  courseConfirmed(subject: string): void {
    this.o.routes.problemFilesChanged(subject);
  }

  /**
   * Sends files on by their uses. `before` holds the uses a file had until now, for a file whose uses changed; a file not in it is
   * new to its uses.
   */
  private route(subject: string, ids: readonly string[], before: ReadonlyMap<string, readonly MaterialUse[]>): void {
    let taught = false;
    let practice = false;
    let facts = false;
    for (const id of ids) {
      const was = before.get(id) ?? [];
      const now = usesInForce(materialRow(this.o.db, subject, id));
      if (now.includes("teach") && !was.includes("teach")) taught = true;
      if (now.includes("gaps") && !now.includes("teach") && !(was.includes("gaps") && !was.includes("teach"))) this.o.routes.pickForRefine(subject, [id]);
      if (mayRead(was, "planner") && !mayRead(now, "planner")) this.o.routes.unpickForRefine(subject, id);
      if (mayRead(now, "problems") !== mayRead(was, "problems") || now.includes("problems") !== was.includes("problems")) practice = true;
      if (now.includes("facts") !== was.includes("facts")) facts = true;
    }
    if (practice) this.o.routes.problemFilesChanged(subject);
    if (facts) this.o.routes.factsFilesChanged(subject);
    if (taught) this.o.routes.pagesAdded(subject, ids);
  }

  // ---- The user's own word ------------------------------------------------------------------------------------------

  /** What setting a file's uses to these would touch. Nothing of it is undone by the change: notes and attempts stay. */
  touch(subject: string, sourceId: string, uses: readonly MaterialUse[]): UsesTouch {
    const none: UsesTouch = { notes: 0, problems: 0, refine: false };
    if (this.file(subject, sourceId) === null) return none;
    const was = usesInForce(materialRow(this.o.db, subject, sourceId));
    const now = tidyUses(uses);
    const practiceRow = fileSourceByFileId(this.o.db, subject, sourceId);
    return {
      notes: mayRead(was, "writer") && !mayRead(now, "writer") ? (this.o.citingNotes?.(subject, sourceId) ?? 0) : 0,
      problems: was.includes("problems") && !now.includes("problems") && practiceRow !== null ? bankOfFile(this.o.db, subject, practiceRow.id).length : 0,
      refine: !mayRead(now, "planner") && refineFiles(this.o.db, subject).includes(sourceId),
    };
  }

  /** The user's own choice of a file's uses. It stands: no later sorting changes it. Its teach or gaps becomes the file's role. */
  setUses(subject: string, sourceId: string, uses: readonly MaterialUse[]): MaterialsResult {
    if (this.file(subject, sourceId) === null) return NO(NOT_A_FILE);
    const now = tidyUses(uses);
    if (now.includes("teach") && now.includes("gaps")) return NO("A file is taught from, or it is extra reading. Choose one of the two.");
    const row = materialRow(this.o.db, subject, sourceId);
    if (row?.replacedBy != null) return NO("A newer version replaced this file, so it is used for no new work.");
    const was = usesInForce(row);
    setMaterial(this.o.db, subject, sourceId, { uses: now, sortedBy: "user", role: roleOfUses(now) }, this.clock);
    // Setting its uses also answers whether it is a file of its own: it is.
    if (row?.copyOf != null) setCopyOf(this.o.db, subject, sourceId, null);
    logEvent(this.o.db, "material_uses_set", { subject, source: sourceId, before: was, after: now }, this.clock);
    this.route(subject, [sourceId], new Map([[sourceId, was]]));
    this.changed();
    return { ok: true };
  }

  /**
   * The learner's answer, on the form that makes a course, to what a whole book given beside other files is for: it sets what the
   * course covers (teach), or it only fills gaps (gaps). It is said before the course is planned: the file is used for that one use
   * until then, and stays unsorted, so the planner still says what else it holds and keeps the role (sort.ts, applySorted). A file
   * given to a course that has its plan is sorted as any other.
   */
  setBookRole(subject: string, sourceId: string, role: MaterialRole): MaterialsResult {
    if (this.file(subject, sourceId) === null) return NO(NOT_A_FILE);
    if (!this.beforeFirstPlan(subject)) return NO("This course is planned already. Choose what the file is used for on its Materials.");
    setMaterial(this.o.db, subject, sourceId, { uses: [role], sortedBy: null, role }, this.clock);
    logEvent(this.o.db, "material_role_set", { subject, source: sourceId, role }, this.clock);
    this.changed();
    return { ok: true };
  }

  /** The tick on Practice's yes page: the file gives its problems to Practice, or it does not. The file's other uses stay. */
  setProblemsUse(subject: string, sourceId: string, on: boolean): MaterialsResult {
    const now = usesInForce(materialRow(this.o.db, subject, sourceId));
    if (now.includes("problems") === on) return { ok: true };
    return this.setUses(subject, sourceId, on ? [...now, "problems"] : now.filter((u) => u !== "problems"));
  }

  /** The user's answer for a file that looks like a changed copy of another: it is that file's new version, or both are kept. */
  answerCopy(subject: string, sourceId: string, answer: CopyAnswer): MaterialsResult {
    const db = this.o.db;
    const row = materialRow(db, subject, sourceId);
    if (this.file(subject, sourceId) === null || row === null || row.copyOf === null) return NO(NOT_A_FILE);
    const olderId = row.copyOf;
    setCopyOf(db, subject, sourceId, null);
    logEvent(db, "material_copy_answered", { subject, source: sourceId, of: olderId, answer }, this.clock);
    if (answer === "both") {
      void this.track(this.sortAndRoute(subject, [sourceId]));
      this.changed();
      return { ok: true };
    }
    // The new version takes over what the older file was used for. The older one stays, because notes cite it, and does no new work.
    const older = materialRow(db, subject, olderId);
    setMaterial(db, subject, sourceId, { uses: usesInForce(older), sortedBy: older?.sortedBy ?? null, kind: older?.kind ?? "" }, this.clock);
    ensureMaterial(db, subject, olderId, usesInForce(older), older?.sortedBy ?? null, this.clock);
    setReplacedBy(db, subject, olderId, sourceId);
    this.o.routes.unpickForRefine(subject, olderId);
    this.o.routes.problemFilesChanged(subject);
    this.o.routes.factsFilesChanged(subject);
    this.route(subject, [sourceId], new Map());
    this.changed();
    return { ok: true };
  }

  /** The user's answer on a kept solution whose problem was not clear: it answers that problem, or it does not. */
  answerSolution(subject: string, id: number, answers: boolean): MaterialsResult {
    const kept = keptSolution(this.o.db, subject, id);
    if (kept === null || kept.state !== "ask" || kept.bankKey === null) return NO("That question is answered already.");
    if (answers) {
      attachSolution(this.o.db, subject, kept.bankKey, kept.solution);
      setKeptState(this.o.db, id, "matched", kept.bankKey);
    } else {
      // It goes on waiting: a later file may bring the problem it answers.
      setKeptState(this.o.db, id, "kept");
    }
    logEvent(this.o.db, "kept_solution_answered", { subject, id, answers }, this.clock);
    this.changed();
    return { ok: true };
  }

  /** Where a zip, folder or file that was given is on the computer, so it can be given again; the old line about it goes. */
  takeIntakeForRetry(subject: string, id: number): string | null {
    const intake = intakeById(this.o.db, subject, id);
    if (intake === null || intake.path === null) return null;
    deleteIntake(this.o.db, subject, id);
    logEvent(this.o.db, "material_intake_retry", { subject, id }, this.clock);
    this.changed();
    return intake.path;
  }

  /** Give a zip or folder once, however many of its files failed. Keep every line with no path to retry. */
  takeFailedIntakes(subject: string): string[] {
    const paths = new Set<string>();
    for (const intake of intakesOf(this.o.db, subject)) {
      if (!intake.refused.length && !intake.notes.length) continue;
      const path = this.takeIntakeForRetry(subject, intake.id);
      if (path !== null) paths.add(path);
    }
    return [...paths];
  }

  dismissIntake(subject: string, id: number): void {
    deleteIntake(this.o.db, subject, id);
    this.changed();
  }

  /** Takes a file out of a course, while nothing has used it (sources/remove.ts). */
  remove(subject: string, sourceId: string): MaterialsResult {
    const result = removeOwnSource(this.o.db, this.o.sources, subject, sourceId);
    if (!result.ok) return result;
    forgetLoneRole(this.o.db, this.o.sources, subject);
    this.o.routes.problemFilesChanged(subject);
    this.o.routes.factsFilesChanged(subject);
    this.changed();
    return { ok: true };
  }
}

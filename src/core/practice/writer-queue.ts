// The writing queue for Practice's items (PD-17, PD-33): every entry on the lists always has its next item written, so whichever row the
// user picks opens at once. It follows Review's question queue (review/queue.ts).
//
// When items are written, and what holds them:
//   - A new entry's first item is written when it joins the New list: when its concept is started (`rescan`), or, for a capstone, when
//     its last needed skill is mastered. An entry whose ladder is not planned yet waits; when the ladder lands, `enqueue` writes it.
//   - An entry's next item is written when its last one is finished: the item screen calls `afterResult` when the user leaves the result
//     screen. Too easy, which has no result screen, asks for the next rung's item at once.
//   - After a miss, the next item is a variant of the item that was missed (PD-19). When the user opens the probing conversation, the writing
//     waits for the conversation and the re-teach to end, so the variant is written with the new assessment; `afterResult` is called then.
//   - A ladder planned again withdraws the waiting items that were not started; they are written again from the new rung.
//   - All of that is background work: the usage stop holds it (it waits for the window to reset and starts by itself).
//   - What the user presses runs past the stop: opening a row whose item is not written yet (`openItem`), and "Try again" (`writeNow`).
// A call that failed is recorded once for the study day and never started again by the queue the same day (a refusal or a timeout would
// meet the same wall, and an outage waits for the user); one passing failure (a dropped connection) is tried once more. A call the model
// declined is not started again by the queue on any day: it waits for the user's Try again (`failureHoldsWriting`).
import type { PlanUsage, UsageStop } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { studyDayOf } from "../study-day.ts";
import { AUTOMATIC_TRIES, QUEUE_CONCURRENCY } from "../review/queue.ts";
import { clearWriteFailure, failureHoldsWriting, itemsOfEntry, recordWriteFailure, setItemState, waitingItem, writeFailures, type ItemRow } from "./items.ts";
import { openConversationOfEntry } from "./conversation-records.ts";
import { waitingDuplicate } from "./exposure.ts";
import { writeItem, type WriteItemDeps } from "./item-writer.ts";
import { nextPlanOf, waitsForSkill } from "./partners.ts";
import { isListed, syncNew } from "./rules.ts";
import { allEntries, entryById, rungsOf, type EntryRow } from "./store.ts";

export interface WriterQueueOptions extends Omit<WriteItemDeps, "clock" | "call"> {
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database, clock and usage are set here. */
  call?: Omit<NonNullable<WriteItemDeps["call"]>, "usage">;
  /** The user's plan usage: writing ahead does not start while it says stop (PD-33). */
  usage?: PlanUsage;
  concurrency?: number;
  /** Called after an item was written or a failure recorded, so a screen can refresh. */
  onChange?: () => void;
  /** Runs a function later; tests replace it. */
  schedule?: (run: () => void, ms: number) => { cancel(): void };
}

export type WriteOutcome = { entryId: number; ok: true; itemId: number } | { entryId: number; ok: false; message: string; outage: boolean };

export interface WriterStatus {
  /** Entries waiting to be written. */
  waiting: number;
  /** Entries being written now. */
  writing: number;
  /** When the usage stop holds the writing: until when, whether that is the window's own reset time, and the sentence for the screen. */
  held: { until: string; known: boolean; text: string } | null;
}

const defaultSchedule: NonNullable<WriterQueueOptions["schedule"]> = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
};

/**
 * Whether an entry needs an item now: it is on a list, its ladder is planned, it has no waiting item, no probing conversation about it is
 * open (the item is written when the conversation and the re-teach end, so it can use the new assessment, PD-17, PD-19), and its next
 * problem does not wait for a skill the user has not started (partners.ts; `rescan` looks again when a concept is started).
 */
function needsItem(db: StudyDb, e: EntryRow): boolean {
  if (!e.active || e.kind === "rehearsal" || !isListed(e)) return false;
  if (rungsOf(db, e.id).length === 0 || waitingItem(db, e.id) !== null || openConversationOfEntry(db, e.id) !== null) return false;
  const plan = nextPlanOf(db, e);
  return plan !== null && waitsForSkill(db, e, plan) === null;
}

export class PracticeWriter {
  private readonly o: WriterQueueOptions;
  private readonly clock: Clock;
  private readonly concurrency: number;
  private readonly pending = new Set<number>();
  /** Items being written now (by the queue or by a press), so an entry is never written twice at once. */
  private readonly inflight = new Map<number, Promise<WriteOutcome>>();
  /** Entries handed to a press that has not started yet: the background pump leaves them alone. */
  private readonly claimed = new Set<number>();
  private pumping: Promise<void> | null = null;
  private held: { until: string; known: boolean; text: string } | null = null;
  private wake: { cancel(): void } | null = null;
  private stopped = false;
  private lastScanDay: string | null = null;

  constructor(options: WriterQueueOptions) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    this.concurrency = options.concurrency ?? QUEUE_CONCURRENCY;
    options.notes.onPracticeWithdrawn = (ids) => this.enqueue(ids);
  }

  // ---- Triggers ---------------------------------------------------------------------------------------

  /**
   * Finds every entry on a list that has no next item and queues it: at the app's start, when a new study day opens, and when a concept
   * is started or a capstone opens. An entry that joins New is found here.
   */
  rescan(): void {
    const { db } = this.o;
    syncNew({ db, clock: this.clock });
    const today = studyDayOf(this.clock());
    this.lastScanDay = today;
    const failed = writeFailures(db);
    const todo = allEntries(db)
      .filter((e) => needsItem(db, e))
      .filter((e) => !failureHoldsWriting(failed.get(e.id), today));
    this.enqueue(todo.map((e) => e.id));
  }

  /** Runs `rescan` when the study day has changed since the last one (the Practice page and Home call this when they open). */
  rescanIfNewDay(): void {
    if (this.lastScanDay !== studyDayOf(this.clock())) this.rescan();
  }

  /** Queues these entries, if they still need an item when their turn comes. A ladder that landed and a finished item call this. */
  enqueue(entryIds: readonly number[]): void {
    // A skill whose concept was started before its plan had its yes has not joined New yet: it joins now.
    syncNew({ db: this.o.db, clock: this.clock });
    for (const id of entryIds) this.pending.add(id);
    if (this.pending.size > 0) this.kick();
  }

  /**
   * The one function the item screen calls when the user leaves a result screen (or, after the probing conversation, when it and the
   * re-teach end): the entry's next item is written, in the background.
   */
  afterResult(entryId: number): void {
    this.enqueue([entryId]);
  }

  kick(): void {
    if (this.stopped || this.pumping !== null) return;
    // Writing ahead is background work: a failure is recorded, and the user meets it when they open the row.
    this.pumping = this.pump()
      .catch((e: unknown) => void logEvent(this.o.db, "practice_writer_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock))
      .finally(() => {
        this.pumping = null;
      });
  }

  stop(): void {
    this.stopped = true;
    delete this.o.notes.onPracticeWithdrawn;
    this.wake?.cancel();
    this.wake = null;
  }

  /** The usage stop changed (new percents, or Resume now): writing held by it is judged again at once, and the screens stop saying it waits. */
  usageSettingsChanged(): void {
    this.wake?.cancel();
    this.wake = null;
    this.held = null;
    this.o.onChange?.();
    this.kick();
  }

  /** True while the entry's next item is being written now (not only waiting in the queue). */
  isWriting(entryId: number): boolean {
    return this.inflight.has(entryId);
  }

  /** Resolves when the queue has run out of work it can do now (tests wait on this). */
  async idle(): Promise<void> {
    while (this.pumping !== null || this.inflight.size > 0) await Promise.all([...(this.pumping === null ? [] : [this.pumping]), ...this.inflight.values()]);
  }

  status(): WriterStatus {
    return { waiting: this.pending.size, writing: this.inflight.size, held: this.held };
  }

  /** True while the entry's next item is waiting to be written or being written. */
  isBusy(entryId: number): boolean {
    return this.pending.has(entryId) || this.inflight.has(entryId) || this.claimed.has(entryId);
  }

  // ---- What the user presses ------------------------------------------------------------------------

  /**
   * Opens a row (PD-17): the entry's waiting item, written now past the usage stop when it is not written yet, because the user pressed.
   * The item becomes served.
   */
  async openItem(entryId: number): Promise<{ ok: true; item: ItemRow } | { ok: false; message: string }> {
    const { db } = this.o;
    const entry = entryById(db, entryId);
    if (entry === null || !entry.active || !isListed(entry)) return { ok: false, message: "That entry is not on the lists." };
    if (rungsOf(db, entryId).length === 0) return { ok: false, message: "Its ladder is not planned yet. Press Plan it now." };
    let item = waitingItem(db, entryId);
    if (item && waitingDuplicate(db, entry, item)) {
      setItemState(db, item.id, "withdrawn", "another skill already has this problem", this.clock);
      item = null;
    }
    if (item === null) {
      clearWriteFailure(db, entryId);
      const outcome = (await this.writeNow([entryId]))[0] as WriteOutcome;
      if (!outcome.ok) return { ok: false, message: outcome.message };
      item = waitingItem(db, entryId);
    }
    if (item === null) return { ok: false, message: "The problem could not be found after it was written." };
    setItemState(db, item.id, "served", null, this.clock);
    this.o.onChange?.();
    return { ok: true, item: waitingItem(db, entryId) ?? item };
  }

  /** Retry only the failures on the lists the user saw. Leave the new items waiting for their rows to be opened. */
  async retryFailed(entryIds: readonly number[]): Promise<void> {
    const db = this.o.db;
    const failures = writeFailures(db);
    const todo = entryIds.filter((id) => {
      const entry = failures.has(id) ? entryById(db, id) : null;
      return entry !== null && needsItem(db, entry);
    });
    for (const id of todo) clearWriteFailure(db, id);
    await this.writeNow(todo);
  }

  /** Writes these entries' next items now, a few at a time, past the usage stop. Resolves when all are done. */
  async writeNow(entryIds: readonly number[]): Promise<WriteOutcome[]> {
    const todo = [...new Set(entryIds)];
    const outcomes: WriteOutcome[] = [];
    let next = 0;
    for (const id of todo) this.claimed.add(id);
    const worker = async (): Promise<void> => {
      while (next < todo.length) {
        const id = todo[next++] as number;
        this.claimed.delete(id);
        outcomes.push(await this.write(id, true));
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, todo.length) }, worker));
    return outcomes;
  }

  // ---- The loop ----------------------------------------------------------------------------------------

  private async pump(): Promise<void> {
    const running = new Set<Promise<void>>();
    const launch = (entryId: number): void => {
      const job: Promise<void> = this.write(entryId, false)
        .then((outcome) => {
          if (!outcome.ok && outcome.outage) this.failAllPending(outcome);
        })
        .finally(() => running.delete(job));
      running.add(job);
    };
    try {
      while (!this.stopped) {
        if (running.size >= this.concurrency) {
          await Promise.race(running);
          continue;
        }
        const entryId = this.takeNext();
        if (entryId === undefined) {
          if (running.size === 0) break;
          await Promise.race(running);
          continue;
        }
        const stop = await this.usageStop();
        if (stop !== null) {
          // Background writing waits for the window to reset; what is running finishes.
          this.pending.add(entryId);
          this.hold(stop);
          break;
        }
        this.held = null;
        // A press may have taken this entry while the usage was read.
        if (this.claimed.has(entryId)) continue;
        launch(entryId);
      }
    } finally {
      await Promise.all(running);
    }
  }

  /** The pending entry that is most worth writing first and still needs an item; the others that no longer do are dropped. */
  private takeNext(): number | undefined {
    if (this.pending.size === 0) return undefined;
    const { db } = this.o;
    const today = studyDayOf(this.clock());
    const failed = writeFailures(db);
    let best: { id: number; order: number } | undefined;
    for (const id of [...this.pending]) {
      const e = entryById(db, id);
      if (e === null || !needsItem(db, e) || failureHoldsWriting(failed.get(id), today) || this.inflight.has(id) || this.claimed.has(id)) {
        this.pending.delete(id);
        continue;
      }
      // Entries being climbed first, then the new ones, then mastered ones; within each, in teaching order.
      const order = (e.phase === "climbing" ? 0 : e.phase === "new" ? 1 : 2) * 1e6 + e.position;
      if (best === undefined || order < best.order) best = { id, order };
    }
    if (best !== undefined) this.pending.delete(best.id);
    return best?.id;
  }

  private async usageStop(): Promise<{ stop: UsageStop; text: string } | null> {
    const usage = this.o.usage;
    if (usage === undefined) return null;
    const stop = await usage.stopFor(resolveSetting(this.o.db, "practice_writer").model);
    return stop === null ? null : { stop, text: usage.describe(stop, "librarian") };
  }

  private hold(stopped: { stop: UsageStop; text: string }): void {
    this.held = { until: stopped.stop.until, known: stopped.stop.known, text: stopped.text };
    this.o.onChange?.();
    this.wake?.cancel();
    const wait = Math.max(1000, Date.parse(stopped.stop.until) - this.clock().getTime());
    this.wake = (this.o.schedule ?? defaultSchedule)(() => {
      this.wake = null;
      this.held = null;
      this.kick();
    }, wait);
  }

  /** An outage fails the rest of the queue the same way: they wait for the user's press (RD-48). */
  private failAllPending(cause: Extract<WriteOutcome, { ok: false }>): void {
    for (const id of this.pending) recordWriteFailure(this.o.db, id, "outage", cause.message, this.clock);
    this.pending.clear();
    this.o.onChange?.();
  }

  // ---- Writing one item ----------------------------------------------------------------------------------

  /** Writes an entry's next item, once at a time for each entry; a second request waits for the first. */
  private write(entryId: number, pressed: boolean): Promise<WriteOutcome> {
    const running = this.inflight.get(entryId);
    if (running !== undefined) return running;
    const job = this.writeWithRetry(entryId, pressed).finally(() => {
      this.inflight.delete(entryId);
      this.o.onChange?.();
    });
    this.inflight.set(entryId, job);
    return job;
  }

  private async writeWithRetry(entryId: number, pressed: boolean): Promise<WriteOutcome> {
    const { db } = this.o;
    for (let tries = 1; ; tries++) {
      const entry = entryById(db, entryId);
      if (entry === null || !entry.active) return { entryId, ok: false, message: "That entry is not there any more.", outage: false };
      // An item written meanwhile (by a press, or by an earlier try) is the entry's next item already.
      const waiting = waitingItem(db, entryId);
      if (waiting !== null) return { entryId, ok: true, itemId: waiting.id };
      const items = itemsOfEntry(db, entryId);
      const plan = nextPlanOf(db, entry);
      if (plan === null) return { entryId, ok: false, message: "Its ladder is not planned yet.", outage: false };
      // A problem that needs a skill the user has not started is not written; it is not a failure, so nothing is recorded.
      const waits = waitsForSkill(db, entry, plan);
      if (waits !== null) return { entryId, ok: false, message: waits, outage: false };
      const result = await writeItem(
        { db, studyDir: this.o.studyDir, notes: this.o.notes, clock: this.clock, call: { ...this.o.call, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) }, ...(this.o.page === undefined ? {} : { page: this.o.page }), ...(this.o.figures === undefined ? {} : { figures: this.o.figures }) },
        entry,
        plan,
        items,
      );
      if (result.ok) {
        clearWriteFailure(db, entryId);
        logEvent(db, "practice_item_written", { entryId, itemId: result.itemId, callId: result.callId, pressed }, this.clock);
        return { entryId, ok: true, itemId: result.itemId };
      }
      // A changed ladder or an exercise already taken calls for a fresh choice, not a failure on the skill.
      if (result.changed) continue;
      // A dropped connection or a crashed process is tried once more by itself; nothing else is.
      if (result.outcome === "error" && tries < AUTOMATIC_TRIES) continue;
      recordWriteFailure(db, entryId, result.outcome ?? "unreadable", result.message, this.clock);
      logEvent(db, "practice_item_failed", { entryId, outcome: result.outcome ?? "unreadable", message: result.message }, this.clock);
      return { entryId, ok: false, message: result.message, outage: result.outage !== undefined };
    }
  }
}

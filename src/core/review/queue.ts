// The writing queue (RD-23, RD-27, RD-28): each started concept's next Review question is written ahead, in
// the background, and kept, so Review opens with its questions ready and works while Claude cannot be reached.
//
// Triggers (all call `enqueue` or `rescan`):
//   - a finished lesson starts a concept: its first question (the app's lesson hook);
//   - a sitting's quiz ends: the next question of each concept it asked (session.ts);
//   - the app starts (and a new study day opens): the started, scheduled concepts due today or overdue that
//     have no waiting question; a concept due later gets its question when its day comes.
// The queue writes the soonest due first, so tomorrow's relearning questions come before ones due in weeks.
// Writing ahead is held by the usage stop, like the app's other background writing. What the user presses
// runs past it: the rewrite at Review's opening and Try again (`writeNow`).
import { PROVIDER_LABEL } from "../../shared/settings.ts";
import { whenText } from "../calls/usage-windows.ts";
import type { PlanUsage, UsageStop } from "../calls/plan-usage.ts";
import { resolveSetting } from "../calls/settings.ts";
import type { CallDeps } from "../calls/call.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import type { NoteStore } from "../notes/store.ts";
import { studyDayOf } from "../study-day.ts";
import type { Response } from "../../shared/lesson.ts";
import type { PastAssessment, PastQuestion, WrittenReviewQuestion } from "../../shared/review.ts";
import { lastAnswerId } from "./history.ts";
import { pendingKeyMistake } from "./key-wrong.ts";
import { missingQuestions, outOfDateQuestions, type OutOfDate } from "./freshness.ts";
import { describePastQuestion } from "./past.ts";
import { latestAssessment } from "./probe.ts";
import { questionFailures } from "./plan.ts";
import { currentReviewQuestion } from "./question-store.ts";
import { writeAndKeepQuestion } from "./question-service.ts";
import type { TextFigures } from "../figures/figures.ts";
import { loadScheduleContext, schedulesOf } from "./schedule.ts";

/** The user's own figure: the writer is given a concept's last 3 answered questions (RD-24). */
export const HISTORY_LENGTH = 3;

/**
 * How many questions are written at the same time: the Librarian's number, which it found right for calls of
 * this kind (a note takes 35 to 58 seconds, measured 2026-11-24). It spreads the usage over a minute or so
 * and keeps a first start with many concepts from starting them all at once.
 */
export const QUEUE_CONCURRENCY = 3;

/**
 * A question is started at most this many times by the queue itself: the first, and one more after a passing
 * failure (the call layer's outcome "error": a dropped connection or a crashed process). A refusal or a timeout
 * would meet the same wall, and an outage waits for the user. A question takes a minute or so (measured on the
 * model test, 2026-11-29).
 */
export const AUTOMATIC_TRIES = 2;

/** The concept's last answered Review questions, latest first, with the day, grade and what the user gave on a miss. Skips and answers taken out are left out (RD-24). */
export function recentQuestions(db: StudyDb, noteId: string, count = HISTORY_LENGTH): PastQuestion[] {
  const rows = db
    .prepare(
      `SELECT a.study_day, a.outcome, a.response, q.question
       FROM review_answers a JOIN review_questions q ON q.id = a.question_id
       WHERE a.note_id = ? AND a.outcome IN ('pass', 'miss', 'idk') AND a.key_wrong = 0
       ORDER BY a.study_day DESC, a.id DESC LIMIT ?`,
    )
    .all(noteId, count) as { study_day: string; outcome: string; response: string | null; question: string }[];
  return rows.map((r) => {
    const written = JSON.parse(r.question) as WrittenReviewQuestion;
    const response = r.response === null ? (r.outcome === "idk" ? ({ kind: "idk" } as Response) : undefined) : (JSON.parse(r.response) as Response);
    return describePastQuestion(written.question, response, r.study_day);
  });
}

export interface QueueDeps {
  db: StudyDb;
  studyDir: string;
  notes: NoteStore;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database, clock and usage are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  /** The user's plan usage: writing ahead does not start while it says stop (RD-23). */
  usage?: PlanUsage;
  /** The concept's latest probing assessment; by default the latest one kept (probe.ts). A test passes its own. */
  assessment?: (noteId: string) => PastAssessment | undefined;
  concurrency?: number;
  /** Called after a question was kept or a failure recorded, so a screen can refresh. */
  onChange?: () => void;
  /** Runs a function later; tests replace it. */
  schedule?: (run: () => void, ms: number) => { cancel(): void };
  /** The figures service: with it a question may have figures, drawn before the question is kept. */
  figures?: TextFigures;
}

export type WriteOutcome = { noteId: string; ok: true; questionId: number } | { noteId: string; ok: false; message: string; outage: boolean };

export interface QueueStatus {
  /** Concepts waiting to be written. */
  waiting: number;
  /** Concepts being written now. */
  writing: number;
  /** When the usage stop holds writing ahead: until when, and the sentence for the screen. */
  held: { until: string; text: string } | null;
}

const defaultSchedule: NonNullable<QueueDeps["schedule"]> = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
};

export class QuestionQueue {
  private readonly o: QueueDeps;
  private readonly clock: Clock;
  private readonly concurrency: number;
  private readonly pending = new Set<string>();
  /** During a usage check the background worker still owns this place in the queue. */
  private checking: string | undefined;
  /** Questions being written now (by the queue or by a press), so a concept is never written twice at once. */
  private readonly inflight = new Map<string, Promise<WriteOutcome>>();
  /** Concepts handed to `writeNow` that have not started yet: the background pump leaves them alone, so one concept is not written twice. */
  private readonly claimed = new Set<string>();
  private pumping: Promise<void> | null = null;
  private held: { until: string; text: string; notice: string } | null = null;
  private wake: { cancel(): void } | null = null;
  private stopped = false;

  constructor(options: QueueDeps) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    this.concurrency = options.concurrency ?? QUEUE_CONCURRENCY;
  }

  // ---- Triggers --------------------------------------------------------------------------

  /** Finds the started, scheduled concepts due today or overdue with no waiting question and queues them (the app's start, a new study day). */
  rescan(): void {
    const today = studyDayOf(this.clock());
    const schedules = schedulesOf(loadScheduleContext(this.o.db, today, this.clock));
    const failed = questionFailures(this.o.db, today);
    const due = [...schedules.values()].filter((c) => c.dueDay <= today).map((c) => c.noteId);
    this.enqueue(missingQuestions(this.o.db, due, new Set(failed.keys())));
  }

  /** Queues these concepts, if they still need a question when their turn comes. A lesson that started a concept and a sitting that asked one call this. */
  enqueue(noteIds: readonly string[]): void {
    for (const id of noteIds) this.pending.add(id);
    if (this.pending.size > 0) this.kick();
  }

  /** Starts working if there is work and the queue is not already at it. */
  kick(): void {
    if (this.stopped || this.pumping !== null) return;
    // Writing ahead is background work: a failure is logged and the user meets it when Review opens.
    this.pumping = this.pump()
      .catch((e: unknown) => void logEvent(this.o.db, "review_queue_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock))
      .finally(() => {
        this.pumping = null;
      });
  }

  stop(): void {
    this.stopped = true;
    this.wake?.cancel();
    this.wake = null;
  }

  /** The usage stop changed (new percents, or Resume now): writing held by it is judged again at once. */
  usageSettingsChanged(): void {
    this.wake?.cancel();
    this.wake = null;
    this.held = null;
    this.o.onChange?.();
    this.kick();
  }

  /** Resolves when the queue has run out of work it can do now (tests wait on this). */
  async idle(): Promise<void> {
    while (this.pumping !== null) await this.pumping;
  }

  status(): QueueStatus {
    return { waiting: this.pending.size, writing: this.inflight.size, held: this.held };
  }

  /** True while the concept's question is waiting to be written or being written (the quiz shows "Writing question…" for it). */
  isBusy(noteId: string): boolean {
    return this.stateOf(noteId) !== null;
  }

  stateOf(noteId: string): "writing" | "held" | null {
    if (this.inflight.has(noteId) || this.claimed.has(noteId) || this.checking === noteId) return "writing";
    if (!this.pending.has(noteId)) return null;
    return this.held ? "held" : "writing";
  }

  pauseNotice(): string | null {
    return this.held?.notice ?? null;
  }

  // ---- What the user presses --------------------------------------------------------------

  /**
   * Review's opening (RD-27): the concepts of today's plan whose waiting question is out of date, and those
   * with none, are written now, past the usage stop because the user pressed. `onEach` is told as each one is
   * ready, so Review can start with the first. Concepts whose question failed today are not tried (Try again does).
   */
  async prepareForOpening(noteIds: readonly string[], onEach?: (outcome: WriteOutcome, done: number, total: number) => void): Promise<{ outOfDate: OutOfDate[]; outcomes: WriteOutcome[] }> {
    const today = studyDayOf(this.clock());
    const failed = new Set(questionFailures(this.o.db, today).keys());
    const outOfDate = outOfDateQuestions(this.o.db, this.o.studyDir, noteIds).filter((s) => !failed.has(s.noteId));
    const todo = [...new Set([...outOfDate.map((s) => s.noteId), ...missingQuestions(this.o.db, noteIds, failed)])];
    return { outOfDate, outcomes: await this.writeNow(todo, onEach) };
  }

  /** A retry keeps the failure visible until the new question is ready. */
  async tryAgain(noteIds: readonly string[], onEach?: (outcome: WriteOutcome, done: number, total: number) => void): Promise<WriteOutcome[]> {
    return this.writeNow(noteIds.filter((id) => !this.claimed.has(id)), onEach);
  }

  /**
   * After "The key is wrong" (RD-36): the concept's fresh question is written now, past the usage stop because the
   * user pressed. The writer is told about the dropped question (`pendingKeyMistake`).
   */
  async rewriteAfterKeyWrong(noteId: string): Promise<WriteOutcome> {
    this.o.db.prepare("DELETE FROM review_question_failures WHERE note_id = ?").run(noteId);
    return (await this.writeNow([noteId]))[0] as WriteOutcome;
  }

  /** Writes these concepts' questions now, a few at a time, past the usage stop. Resolves when all are done. */
  async writeNow(noteIds: readonly string[], onEach?: (outcome: WriteOutcome, done: number, total: number) => void): Promise<WriteOutcome[]> {
    const todo = [...new Set(noteIds)];
    const outcomes: WriteOutcome[] = [];
    let next = 0;
    for (const id of todo) {
      if (this.checking === id) this.checking = undefined;
      this.pending.delete(id);
      this.claimed.add(id);
    }
    if (this.pending.size === 0) this.held = null;
    const worker = async (): Promise<void> => {
      while (next < todo.length) {
        const noteId = todo[next++] as string;
        this.claimed.delete(noteId);
        const outcome = await this.write(noteId, true);
        outcomes.push(outcome);
        onEach?.(outcome, outcomes.length, todo.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, todo.length) }, worker));
    return outcomes;
  }

  // ---- The loop ------------------------------------------------------------------------------

  private async pump(): Promise<void> {
    const running = new Set<Promise<void>>();
    const launch = (noteId: string): void => {
      const job: Promise<void> = this.write(noteId, false)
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
        const noteId = this.takeNext();
        if (noteId === undefined) {
          if (running.size === 0) break;
          await Promise.race(running);
          continue;
        }
        this.checking = noteId;
        const stop = await this.usageStop();
        // A press can take this question while the usage reading is in progress.
        if (this.checking !== noteId) continue;
        this.checking = undefined;
        if (stop !== null) {
          // Writing ahead waits for the window to reset; what is running finishes.
          this.pending.add(noteId);
          this.hold(stop);
          break;
        }
        this.held = null;
        launch(noteId);
      }
    } finally {
      this.checking = undefined;
      await Promise.all(running);
    }
  }

  /**
   * The pending concept that is due soonest and still needs a question; the others that no longer do are dropped. A concept whose waiting
   * question is out of date needs one too: a lesson that goes deeper asks for its next question at the new level as soon as it is finished.
   */
  private takeNext(): string | undefined {
    if (this.pending.size === 0) return undefined;
    const today = studyDayOf(this.clock());
    const schedules = schedulesOf(loadScheduleContext(this.o.db, today, this.clock));
    const failed = questionFailures(this.o.db, today);
    let best: { noteId: string; due: string; rank: number } | undefined;
    for (const noteId of [...this.pending]) {
      const c = schedules.get(noteId);
      const waiting = currentReviewQuestion(this.o.db, noteId) !== undefined && outOfDateQuestions(this.o.db, this.o.studyDir, [noteId]).length === 0;
      if (c === undefined || failed.has(noteId) || waiting || this.inflight.has(noteId) || this.claimed.has(noteId)) {
        this.pending.delete(noteId);
        continue;
      }
      if (best === undefined || c.dueDay < best.due || (c.dueDay === best.due && c.teachingRank < best.rank)) best = { noteId, due: c.dueDay, rank: c.teachingRank };
    }
    if (best !== undefined) this.pending.delete(best.noteId);
    return best?.noteId;
  }

  private async usageStop(): Promise<{ stop: UsageStop; text: string } | null> {
    const usage = this.o.usage;
    if (usage === undefined) return null;
    const stop = await usage.stopFor(resolveSetting(this.o.db, "review_writer").model);
    return stop === null ? null : { stop, text: usage.describe(stop, "librarian") };
  }

  private hold(stopped: { stop: UsageStop; text: string }): void {
    const { until, known, window } = stopped.stop;
    const when = whenText(new Date(until), this.clock());
    const pause = known ? `Writing questions is paused until ${when}.` : "Writing questions is paused.";
    const why = `Your ${PROVIDER_LABEL[window.provider ?? "claude"]} usage has reached the stop you set.`;
    const notice = `${pause} ${why}${known ? "" : ` The next check is at ${when}.`}`;
    this.held = { until, text: stopped.text, notice };
    this.o.onChange?.();
    this.wake?.cancel();
    const wait = Math.max(1000, Date.parse(stopped.stop.until) - this.clock().getTime());
    this.wake = (this.o.schedule ?? defaultSchedule)(() => {
      this.wake = null;
      this.held = null;
      this.kick();
    }, wait);
  }

  /** An outage fails the rest of the queue the same way: they wait for tomorrow, or for Try again (RD-28, RD-48). */
  private failAllPending(cause: Extract<WriteOutcome, { ok: false }>): void {
    for (const noteId of this.pending) this.recordFailure(noteId, "outage", cause.message);
    this.pending.clear();
  }

  // ---- Writing one question -----------------------------------------------------------------

  /** Writes a concept's question, once at a time for each concept; a second request waits for the first. */
  private write(noteId: string, pressed: boolean): Promise<WriteOutcome> {
    const running = this.inflight.get(noteId);
    if (running !== undefined) return running;
    const job = this.writeWithRetry(noteId, pressed).finally(() => {
      this.inflight.delete(noteId);
      this.o.onChange?.();
    });
    this.inflight.set(noteId, job);
    return job;
  }

  private async writeWithRetry(noteId: string, pressed: boolean): Promise<WriteOutcome> {
    const { db } = this.o;
    for (let tries = 1; ; tries++) {
      const assessment = (this.o.assessment ?? ((id: string) => latestAssessment(db, id)))(noteId);
      const keyMistake = pendingKeyMistake(db, noteId);
      const result = await writeAndKeepQuestion(
        {
          db,
          studyDir: this.o.studyDir,
          notes: this.o.notes,
          clock: this.clock,
          call: { ...this.o.call, ...(this.o.usage === undefined ? {} : { usage: this.o.usage }) },
          ...(this.o.figures === undefined ? {} : { figures: this.o.figures }),
        },
        noteId,
        { history: recentQuestions(db, noteId), ...(assessment === undefined ? {} : { assessment }), ...(keyMistake === undefined ? {} : { keyMistake }), ...(lastAnswerId(db, noteId) === null ? {} : { lastAnswerId: lastAnswerId(db, noteId) as number }) },
      );
      if (result.ok) {
        db.prepare("DELETE FROM review_question_failures WHERE note_id = ?").run(noteId);
        logEvent(db, "review_question_queued_written", { noteId, questionId: result.questionId, pressed }, this.clock);
        return { noteId, ok: true, questionId: result.questionId };
      }
      // A dropped connection or a crashed process is tried once more by itself; nothing else is.
      if (result.outcome === "error" && tries < AUTOMATIC_TRIES) continue;
      this.recordFailure(noteId, result.outcome ?? "unreadable", result.message);
      return { noteId, ok: false, message: result.message, outage: result.outage !== undefined };
    }
  }

  private recordFailure(noteId: string, outcome: string, message: string): void {
    const at = this.clock();
    this.o.db
      .prepare(
        `INSERT INTO review_question_failures (note_id, study_day, failed_at, outcome, message) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (note_id) DO UPDATE SET study_day = excluded.study_day, failed_at = excluded.failed_at, outcome = excluded.outcome, message = excluded.message`,
      )
      .run(noteId, studyDayOf(at), timestamp(at), outcome, message);
  }
}

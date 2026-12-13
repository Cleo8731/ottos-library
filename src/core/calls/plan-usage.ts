// The usage of the user's plans, and the stop that comes from it (the user, 2026-11-27): work wraps
// up at the nearest stopping point that throws nothing away, before the plan's limit is reached.
//
// - The newest reading of every window is kept in the study database with its time (Claude's in
//   `plan_usage`, ChatGPT's and Gemini's in `app_options`). A full read of Claude's comes from the Agent
//   SDK's usage method, without any prompt (usage-reader.ts); the rate-limit messages a running call
//   receives update the window they name, as a second source. ChatGPT's and Gemini's are read from
//   their tools, also without a prompt (tool-usage.ts).
// - Before the app starts a job (a plan, a refine, a plan for new pages, a note, a lesson), the job asks
//   `stopFor(model)`. When a window of the model's own provider that counts for the model is at or over
//   the user's percent, the job is not started. Work already running is never stopped here. One plan's
//   usage never stops a job on another's. With no trusted reading there is no stop: the app then pauses
//   only when the provider itself refuses.
// - Each Claude call records the readings at its start and end (`call_usage`), from which Settings shows
//   roughly what a note, a plan and a lesson cost.
import type { SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { PROVIDER_LABEL, PROVIDERS, type ToolProvider } from "../../shared/settings.ts";
import { SETTINGS_JOBS, type JobName } from "./jobs.ts";
import { providerOf, type Provider } from "./models.ts";
import { resolveSetting } from "./settings.ts";
import { codexUsageReader, geminiUsageReader, type ToolUsageReader } from "./tool-usage.ts";
import { sdkUsageReader, type UsageReader } from "./usage-reader.ts";
import { appliesTo, percentText, whenText, windowsFromEvent, windowsFromUsage, type UsageWindow } from "./usage-windows.ts";

export type { UsageWindow } from "./usage-windows.ts";

/** The user's defaults (2026-11-27). */
export const DEFAULT_FIVE_HOUR_STOP = 90;
export const DEFAULT_WEEKLY_STOP = 97;

/**
 * A window's reading is trusted for this long. A read takes 885 ms (measured 2026-11-27) and the usage
 * of one note is a fraction of a percent, so a minute of three notes at a time moves a window by a
 * point or two at most, well inside the 10 points the 5-hour default leaves and the 3 the weekly one
 * does. A longer age would let several notes start on a reading that no longer holds.
 */
export const FRESH_MS = 60_000;
/** A full read this recent is reused as the end reading of a call, so calls that end together share one read (a read takes 885 ms). */
export const END_REUSE_MS = 5_000;
/** After a read fails, the next job does not try again for this long, so a sign-in with no plan limits (an API key) does not start a process for every job. */
export const RETRY_AFTER_FAILURE_MS = 60_000;
/** When a source gives a window with no reset time (none seen: every reading so far had one), the pause is this long. The same wait as an unknown usage limit in the Librarian. */
export const UNKNOWN_RESET_WAIT_MS = 30 * 60_000;
/** Two reset times closer than this are one window (the server's own reset times move by a fraction of a second between reads). */
const SAME_WINDOW_MS = 60_000;
/** Where "Resume now" keeps its passes in `app_options`: JSON, each window's id to the time its pass ends. */
const GO_ON_OPTION = "usage_go_on";

export interface UsageLimits {
  fiveHour: number;
  weekly: number;
}

/** A refused change to the percents, with a plain sentence for the screen. */
export class UsageLimitRefused extends Error {}

export interface UsageReading {
  windows: UsageWindow[];
  /** When anything in the reading was last read, ISO 8601 in UTC. */
  readAt: string;
  /** When every window was last read at once; null if that never worked. */
  fullAt: string | null;
}

/** Why a job on this model may not start now, and until when. */
export interface UsageStop {
  window: UsageWindow;
  percent: number;
  threshold: number;
  /** When work may start again, ISO 8601 in UTC: the window's reset time, or a wait when it gave none. */
  until: string;
  /** True when `until` is the window's own reset time. */
  known: boolean;
}

/** What the Claude call was doing when it started, kept until it ends. */
export interface CallMark {
  startedAt: Date;
  /** The windows as last read when the call started. */
  before: UsageWindow[];
}

export interface PlanUsageOptions {
  db: StudyDb;
  clock?: Clock;
  /** Reads Claude's usage windows; by default the Agent SDK without a prompt. Tests pass a fake. */
  reader?: UsageReader;
  /** Reads ChatGPT's and Gemini's usage windows; by default their tools without a prompt. Tests pass fakes. */
  toolReaders?: Partial<Record<ToolProvider, ToolUsageReader>>;
}

/** Where a tool's newest reading is kept in `app_options`: JSON, `{ readAt, windows }`. */
const toolReadingOption = (provider: ToolProvider): string => `usage_reading_${provider}`;

/** What is remembered of one tool's reads while the app runs. */
interface ToolReads {
  reading: Promise<UsageReading | null> | undefined;
  lastTry: number;
  lastFailure: string | null;
}

interface ReadingRow {
  read_at: string;
  full_at: string | null;
  windows: string;
}

export class PlanUsage {
  private readonly db: StudyDb;
  private readonly clock: Clock;
  private readonly reader: UsageReader;
  private readonly toolReaders: Record<ToolProvider, ToolUsageReader>;
  private readonly tools: Record<ToolProvider, ToolReads> = { codex: { reading: undefined, lastTry: 0, lastFailure: null }, gemini: { reading: undefined, lastTry: 0, lastFailure: null } };
  private reading: Promise<UsageReading | null> | undefined;
  private lastTry = 0;
  private lastFailure: string | null = null;
  /** The calls running now, and the ones that ended while another still runs, for each call's overlap. */
  private readonly running = new Set<CallMark>();
  private readonly ended: { start: number; end: number }[] = [];

  constructor(options: PlanUsageOptions) {
    this.db = options.db;
    this.clock = options.clock ?? systemClock;
    this.reader = options.reader ?? sdkUsageReader();
    // With a Claude reader of its own (a test, a tour's pretend usage) nothing real is read: a tool then has a reading only when it is given a reader too.
    const none: ToolUsageReader = () => Promise.reject(new Error("no reader was given for it"));
    const real = options.reader === undefined;
    this.toolReaders = { codex: options.toolReaders?.codex ?? (real ? codexUsageReader() : none), gemini: options.toolReaders?.gemini ?? (real ? geminiUsageReader() : none) };
  }

  /** The providers a job is set to now, in the screens' order: the ones whose usage is worth reading. */
  providersInUse(): Provider[] {
    const used = new Set(SETTINGS_JOBS.map((job) => resolveSetting(this.db, job).provider));
    return PROVIDERS.filter((p) => used.has(p));
  }

  // ---- The user's percents -------------------------------------------------------------

  limits(): UsageLimits {
    const row = this.db.prepare("SELECT five_hour, weekly FROM usage_limits WHERE id = 1").get() as { five_hour: number; weekly: number } | undefined;
    return row === undefined ? { fiveHour: DEFAULT_FIVE_HOUR_STOP, weekly: DEFAULT_WEEKLY_STOP } : { fiveHour: row.five_hour, weekly: row.weekly };
  }

  /** Saves the two percents. A value that is not a number from 1 to 100 is refused with a sentence, never changed to fit. */
  setLimits(fiveHour: unknown, weekly: unknown): UsageLimits {
    const check = (v: unknown, name: string): number => {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 1 || v > 100) throw new UsageLimitRefused(`Enter a number from 1 to 100 for ${name}.`);
      return v;
    };
    const five = check(fiveHour, "the 5-hour window");
    const week = check(weekly, "the weekly windows");
    this.db.prepare("INSERT INTO usage_limits (id, five_hour, weekly) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET five_hour = excluded.five_hour, weekly = excluded.weekly").run(five, week);
    return { fiveHour: five, weekly: week };
  }

  // ---- The readings ----------------------------------------------------------------------

  /** The newest reading of a provider's usage kept in the study database; null when none was ever made. */
  latest(provider: Provider = "claude"): UsageReading | null {
    if (provider !== "claude") {
      const saved = (this.db.prepare("SELECT value FROM app_options WHERE name = ?").get(toolReadingOption(provider)) as { value: string } | undefined)?.value;
      if (saved === undefined) return null;
      try {
        const kept = JSON.parse(saved) as { readAt: string; windows: UsageWindow[] };
        return { readAt: kept.readAt, fullAt: kept.readAt, windows: kept.windows };
      } catch {
        return null;
      }
    }
    const row = this.db.prepare("SELECT read_at, full_at, windows FROM plan_usage WHERE id = 1").get() as ReadingRow | undefined;
    if (row === undefined) return null;
    return { readAt: row.read_at, fullAt: row.full_at, windows: JSON.parse(row.windows) as UsageWindow[] };
  }

  /** Why the last full read of a provider's usage did not work, in a sentence; null when it worked or none was tried. */
  lastProblem(provider: Provider = "claude"): string | null {
    return provider === "claude" ? this.lastFailure : this.tools[provider].lastFailure;
  }

  private save(windows: UsageWindow[], readAt: string, fullAt: string | null): void {
    this.db
      .prepare(
        `INSERT INTO plan_usage (id, read_at, full_at, windows) VALUES (1, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET read_at = excluded.read_at, full_at = excluded.full_at, windows = excluded.windows`,
      )
      .run(readAt, fullAt, JSON.stringify(windows));
  }

  /**
   * Reads every window of a provider's plan now (no prompt is sent) and keeps the reading. Calls made at
   * the same time share one read. Resolves to the new reading, or null when the plan's usage could not be
   * read; the reason is in `lastProblem(provider)`. Never rejects.
   */
  refresh(provider: Provider = "claude"): Promise<UsageReading | null> {
    if (provider !== "claude") {
      const tool = this.tools[provider];
      tool.reading ??= this.readTool(provider).finally(() => {
        tool.reading = undefined;
      });
      return tool.reading;
    }
    this.reading ??= this.read().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  /** Reads every provider's plan that a job is set to. Never rejects. */
  async refreshAll(): Promise<void> {
    await Promise.all(this.providersInUse().map((p) => this.refresh(p)));
  }

  private async readTool(provider: ToolProvider): Promise<UsageReading | null> {
    const tool = this.tools[provider];
    tool.lastTry = this.clock().getTime();
    try {
      const at = timestamp(this.clock());
      const windows = await this.toolReaders[provider](at);
      this.db
        .prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value")
        .run(toolReadingOption(provider), JSON.stringify({ readAt: at, windows }));
      tool.lastFailure = null;
      return this.latest(provider);
    } catch (e) {
      tool.lastFailure = `${PROVIDER_LABEL[provider]}'s usage could not be read: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
  }

  private async read(): Promise<UsageReading | null> {
    this.lastTry = this.clock().getTime();
    try {
      const raw = await this.reader();
      const at = timestamp(this.clock());
      const windows = windowsFromUsage(raw, at);
      if (windows === null) {
        this.lastFailure = "Claude gave no usage windows for this sign-in (a plan's usage limits do not apply to an API key).";
        return null;
      }
      this.save(windows, at, at);
      this.lastFailure = null;
      return this.latest();
    } catch (e) {
      this.lastFailure = `Claude's usage could not be read: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
  }

  /**
   * Makes sure a full reading of a provider's usage no older than `FRESH_MS` exists, reading again when it does not (and when a
   * read failed lately, not before `RETRY_AFTER_FAILURE_MS`). With no provider named: of every provider a job is set to.
   */
  async ensureFresh(provider?: Provider): Promise<void> {
    if (provider === undefined) {
      await Promise.all(this.providersInUse().map((p) => this.ensureFresh(p)));
      return;
    }
    const now = this.clock().getTime();
    const fullAt = this.latest(provider)?.fullAt ?? null;
    if (fullAt !== null && now - Date.parse(fullAt) <= FRESH_MS) return;
    const reads = provider === "claude" ? { reading: this.reading, lastTry: this.lastTry, lastFailure: this.lastFailure } : this.tools[provider];
    if (reads.reading === undefined && reads.lastFailure !== null && now - reads.lastTry < RETRY_AFTER_FAILURE_MS) return;
    await this.refresh(provider);
  }

  /** The newest windows of every provider a job is set to. */
  windowsInUse(): UsageWindow[] {
    return this.providersInUse().flatMap((p) => this.latest(p)?.windows ?? []);
  }

  /** A rate-limit message from a running call: the window it names is updated, and the rest of the reading stays. Never throws. */
  noteEvent(info: SDKRateLimitInfo): void {
    try {
      const at = timestamp(this.clock());
      const fresh = windowsFromEvent(info, at);
      if (fresh.length === 0) return;
      const now = this.latest();
      const merged = new Map((now?.windows ?? []).map((w) => [w.id, w]));
      for (const w of fresh) merged.set(w.id, w);
      this.save([...merged.values()], at, now?.fullAt ?? null);
    } catch {
      // A reading that cannot be kept only means the next job reads again.
    }
  }

  // ---- Going on past the stop ----------------------------------------------------------------

  /**
   * "Resume now" (the user, 2026-12-07): background work goes on past
   * the stop until each window that is at or over its percent now resets, or for `UNKNOWN_RESET_WAIT_MS` when a window gives no
   * reset time. A window that reaches its percent only later stops work as usual. The pass is kept in the study record, so a
   * restart keeps it. Resolves to how many windows it passes.
   */
  async goOn(): Promise<number> {
    await this.ensureFresh();
    const now = this.clock().getTime();
    const limits = this.limits();
    const passes = this.passes(now);
    let count = 0;
    for (const w of this.windowsInUse()) {
      const resetAt = w.resetsAt === null ? null : Date.parse(w.resetsAt);
      if (resetAt !== null && resetAt <= now) continue;
      if (w.percent < (w.kind === "five_hour" ? limits.fiveHour : limits.weekly)) continue;
      passes[w.id] = new Date(resetAt ?? now + UNKNOWN_RESET_WAIT_MS).toISOString();
      count++;
    }
    this.db
      .prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value")
      .run(GO_ON_OPTION, JSON.stringify(passes));
    return count;
  }

  /** The passes "Resume now" made that have not ended yet: each window's id to the time its pass ends. */
  private passes(now: number): Record<string, string> {
    const row = this.db.prepare("SELECT value FROM app_options WHERE name = ?").get(GO_ON_OPTION) as { value: string } | undefined;
    const out: Record<string, string> = {};
    if (row === undefined) return out;
    try {
      for (const [id, until] of Object.entries(JSON.parse(row.value) as Record<string, unknown>)) {
        if (typeof until === "string" && Date.parse(until) > now) out[id] = until;
      }
    } catch {
      // A pass that cannot be read is no pass: the stop holds as usual.
    }
    return out;
  }

  // ---- The stop ---------------------------------------------------------------------------

  /**
   * Why a job on `model` may not start now, from the newest readings; null when it may. Only a window read
   * within `FRESH_MS` counts, a window whose reset time has passed has reset, and a window "Resume now" passed
   * stops nothing until its pass ends. Call `ensureFresh()` first.
   */
  stopNow(model: string): UsageStop | null {
    const reading = this.latest(providerOf(model));
    if (reading === null) return null;
    const now = this.clock().getTime();
    const limits = this.limits();
    const passes = this.passes(now);
    let worst: UsageStop | null = null;
    let worstUntil = -Infinity;
    for (const w of reading.windows) {
      if (now - Date.parse(w.at) > FRESH_MS || !appliesTo(w, model)) continue;
      if (passes[w.id] !== undefined) continue;
      const resetAt = w.resetsAt === null ? null : Date.parse(w.resetsAt);
      if (resetAt !== null && resetAt <= now) continue;
      const threshold = w.kind === "five_hour" ? limits.fiveHour : limits.weekly;
      if (w.percent < threshold) continue;
      // When several windows are over, work waits for the one that resets last.
      const until = resetAt ?? now + UNKNOWN_RESET_WAIT_MS;
      if (until > worstUntil) {
        worstUntil = until;
        worst = { window: w, percent: w.percent, threshold, until: new Date(until).toISOString(), known: resetAt !== null };
      }
    }
    return worst;
  }

  /** `ensureFresh()`, then `stopNow(model)`: why a job on this model may not start now, or null. */
  async stopFor(model: string): Promise<UsageStop | null> {
    await this.ensureFresh(providerOf(model));
    return this.stopNow(model);
  }

  /** The plain sentence for a stop. `next` says what happens after the reset: the Librarian goes on by itself, a lesson waits for the user. */
  describe(stop: UsageStop, next: "librarian" | "lesson"): string {
    const now = this.clock();
    const when = whenText(new Date(stop.until), now);
    const whose = PROVIDER_LABEL[stop.window.provider ?? "claude"];
    const used = `Your ${whose} usage is at ${percentText(stop.percent)}% of the ${stop.window.label}. The app stops starting new work at ${percentText(stop.threshold)}%, to leave room for what is running and for your own use of ${whose}.`;
    if (next === "lesson") return `${used} ${stop.known ? `Try again after ${when}.` : `It does not know when the window resets. Try again after ${when}.`}`;
    return `${used} ${stop.known ? `Writing goes on by itself at ${when}.` : `It does not know when the window resets, so writing tries again by itself at ${when}.`}`;
  }

  // ---- What a call costs -------------------------------------------------------------------

  /** A Claude call is starting: the newest windows are taken as its "before" reading. */
  callStarted(): CallMark {
    const mark: CallMark = { startedAt: this.clock(), before: this.latest()?.windows ?? [] };
    this.running.add(mark);
    return mark;
  }

  /**
   * A Claude call has ended; `callId` is its model_calls row, or null when the call took no usage worth measuring (nothing was written, or it threw). A full read is taken now (or the one made in the last `END_REUSE_MS` is used),
   * and the call's cost is saved when a window could be measured. Never throws.
   *
   * The method: a call's cost is the rise in a window between its two readings. Calls run three at a
   * time, so that rise holds the others' usage too. Each call's rise is divided by its overlap, the
   * average number of this app's Claude calls running during it (itself included), which gives each of
   * a group of equal calls its own share. The figure Settings shows is the average of those shares over
   * all the calls of a job. It is rough: the readings are whole percents, so one call alone says 0 or 1
   * and only many calls together give a fraction; and any use of Claude outside the app during a call
   * adds to its rise. That is why Settings shows it as "about", with how many calls it rests on.
   * A window is left out of a call when its "before" reading was older than `FRESH_MS` at the start, when
   * it was not read again during or after the call, when it reset meanwhile, or when it went down.
   */
  async callEnded(mark: CallMark, callId: number | null, job: string): Promise<void> {
    const endedAt = this.clock();
    this.running.delete(mark);
    const overlap = this.overlapOf(mark, endedAt);
    if (callId === null) return;
    try {
      const fullAt = this.latest()?.fullAt ?? null;
      if (fullAt === null || this.clock().getTime() - Date.parse(fullAt) > END_REUSE_MS) await this.refresh();
      const after = (this.latest()?.windows ?? []).filter((w) => Date.parse(w.at) >= mark.startedAt.getTime());
      const measure = (id: string): { before: number; after: number } | null => {
        const b = mark.before.find((w) => w.id === id);
        const a = after.find((w) => w.id === id);
        if (b === undefined || a === undefined) return null;
        if (mark.startedAt.getTime() - Date.parse(b.at) > FRESH_MS) return null;
        const bReset = b.resetsAt === null ? null : Date.parse(b.resetsAt);
        const aReset = a.resetsAt === null ? null : Date.parse(a.resetsAt);
        if (bReset === null || aReset === null || Math.abs(bReset - aReset) > SAME_WINDOW_MS) return null;
        return a.percent < b.percent ? null : { before: b.percent, after: a.percent };
      };
      const five = measure("five_hour");
      const week = measure("seven_day");
      if (five === null && week === null) return;
      this.db
        .prepare("INSERT OR REPLACE INTO call_usage (call_id, job, overlap, five_hour_before, five_hour_after, weekly_before, weekly_after) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(callId, job, overlap, five?.before ?? null, five?.after ?? null, week?.before ?? null, week?.after ?? null);
    } catch {
      // A cost that cannot be saved only leaves the figure out.
    }
  }

  /** How many Claude calls of this app ran during this one on average over its time, itself included (at least 1). */
  private overlapOf(mark: CallMark, endedAt: Date): number {
    const start = mark.startedAt.getTime();
    const end = endedAt.getTime();
    const length = end - start;
    const within = (a: number, b: number): number => Math.max(0, Math.min(b, end) - Math.max(a, start));
    let shared = 0;
    for (const m of this.running) shared += within(m.startedAt.getTime(), end);
    for (const e of this.ended) shared += within(e.start, e.end);
    this.ended.push({ start, end });
    // A call that ended before every call still running (and this one) began can overlap no call that ends later.
    const earliest = Math.min(start, ...[...this.running].map((m) => m.startedAt.getTime()));
    for (let i = this.ended.length - 1; i >= 0; i--) if ((this.ended[i] as { end: number }).end < earliest) this.ended.splice(i, 1);
    return length <= 0 ? 1 : 1 + shared / length;
  }

  /** What a call of each job cost, from every call recorded; a job with no recorded reading is left out. */
  costs(): JobCost[] {
    const rows = this.db
      .prepare(
        `SELECT job, COUNT(*) AS calls,
                SUM(five_hour_before IS NOT NULL) AS five_calls,
                SUM((five_hour_after - five_hour_before) / overlap) AS five_share,
                SUM(five_hour_after - five_hour_before) AS five_rise,
                SUM(weekly_before IS NOT NULL) AS weekly_calls,
                SUM((weekly_after - weekly_before) / overlap) AS weekly_share,
                SUM(weekly_after - weekly_before) AS weekly_rise
           FROM call_usage GROUP BY job`,
      )
      .all() as { job: string; calls: number; five_calls: number; five_share: number | null; five_rise: number | null; weekly_calls: number; weekly_share: number | null; weekly_rise: number | null }[];
    const figure = (calls: number, share: number | null, rise: number | null): CostFigure | null =>
      calls === 0 || share === null ? null : { calls, percent: (rise ?? 0) > 0 ? share / calls : null };
    return rows.map((r) => ({ job: r.job, calls: r.calls, fiveHour: figure(r.five_calls, r.five_share, r.five_rise), weekly: figure(r.weekly_calls, r.weekly_share, r.weekly_rise) }));
  }
}

/** The average cost of one call of a job in one window, from `calls` calls. `percent` is null when the calls together moved the window by less than the readings can show. */
export interface CostFigure {
  calls: number;
  percent: number | null;
}

export interface JobCost {
  job: string;
  /** Calls with at least one measured window. */
  calls: number;
  fiveHour: CostFigure | null;
  weekly: CostFigure | null;
}

/**
 * What work that the usage stop holds back says while it waits: whose usage it waits on (the provider of the job's model), and when
 * it starts by itself.
 */
export function usageWaitNote(db: StudyDb, job: JobName, until: Date, now: Date): string {
  return `Waiting for your ${PROVIDER_LABEL[resolveSetting(db, job).provider]} usage to come down. This starts by itself at ${whenText(until, now)}.`;
}

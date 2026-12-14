// Lifetime stats (shared/lifetime.ts): every number is worked out from the study record when the page asks, so nothing is kept
// twice and the numbers count from the record's first day. The record's log of events is never pruned, nor are its model calls,
// its answers and its attempts, which is what makes that possible.
//
// The time spent in the app is the one thing the record did not keep. From version 0.21.0 the window counts it (the user,
// 2026-12-14): every TIME_TICK_SECONDS, while the window is in front, is not hidden and has had a key, a press, a scroll or a move
// of the pointer in the last IDLE_AFTER_SECONDS, it adds the seconds since its last report to the page in front. The main process
// takes at most twice the tick from one report, a guard against a report that counts a gap twice.
import { modelName } from "../shared/byline.ts";
import { STUDY_PLACES, TIME_TICK_SECONDS, type DayCount, type JobTally, type LifetimeView, type ModelTally } from "../shared/lifetime.ts";
import { VIEWS, type View } from "../shared/api.ts";
import { JOB_INFO } from "./calls/jobs.ts";
import { systemClock, type Clock } from "./clock.ts";
import type { StudyDb } from "./db.ts";
import { studyDayOf } from "./study-day.ts";

/** The most one report may add: twice the tick, so a late timer is not lost and a doubled one cannot run up hours. */
const MOST_IN_ONE_REPORT = TIME_TICK_SECONDS * 2;

/**
 * The longest a Review answer counts for: a question left open while the user is away should not add hours. The longest real
 * answer measured was under 5 minutes (the dummy record and the planning test's record, 2026-12-14); 15 minutes is well above it.
 */
const LONGEST_ANSWER_SECONDS = 15 * 60;

/** The events that count as something studied: a lesson finished, a Review answer and a Practice problem finished. */
const STUDY_EVENTS = ["lesson_finished", "review_answered", "practice_item_finished"] as const;

/** Adds the seconds the window counted on a page to today's count for that page. */
export function countTime(db: StudyDb, place: string, seconds: number, clock: Clock = systemClock): void {
  if (!(VIEWS as readonly string[]).includes(place) || !Number.isFinite(seconds) || seconds <= 0) return;
  const add = Math.min(Math.round(seconds), MOST_IN_ONE_REPORT);
  db.prepare("INSERT INTO time_studied (study_day, place, seconds) VALUES (?, ?, ?) ON CONFLICT (study_day, place) DO UPDATE SET seconds = seconds + excluded.seconds").run(studyDayOf(clock()), place, add);
}

const one = (db: StudyDb, sql: string, ...args: (string | number)[]): number => {
  const row = db.prepare(sql).get(...args) as { n: number | null } | undefined;
  return Number(row?.n ?? 0);
};

const events = (db: StudyDb, kind: string): number => one(db, "SELECT COUNT(*) AS n FROM events WHERE kind = ?", kind);

/** Whole days from one study day to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The longest run of days that follow one another, and the run that ends today or yesterday. */
export function streaks(days: readonly string[], today: string): { longest: number; current: number } {
  const sorted = [...new Set(days)].sort();
  let longest = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && daysBetween(sorted[i - 1] as string, sorted[i] as string) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  const last = sorted.at(-1);
  const current = last !== undefined && daysBetween(last, today) <= 1 ? run : 0;
  return { longest, current };
}

/** The value that comes up most often, and how often; null for none. Ties go to the smallest value. */
function most<T extends string | number>(values: Iterable<T>): { value: T; count: number } | null {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: T; count: number } | null = null;
  for (const [value, count] of [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (best === null || count > best.count) best = { value, count };
  return best;
}

export function lifetimeView(db: StudyDb, clock: Clock = systemClock): LifetimeView {
  const today = studyDayOf(clock());
  const firstEvent = db.prepare("SELECT MIN(at) AS at FROM events").get() as { at: string | null };
  const firstCall = db.prepare("SELECT MIN(started_at) AS at FROM model_calls").get() as { at: string | null };
  const firstAt = [firstEvent.at, firstCall.at].filter((a): a is string => a !== null).sort()[0];
  const since = firstAt === undefined ? null : studyDayOf(new Date(firstAt));

  // ---- Days: when something was studied ----
  const marks = STUDY_EVENTS.map(() => "?").join(", ");
  const studied = db.prepare(`SELECT at, study_day FROM events WHERE kind IN (${marks})`).all(...STUDY_EVENTS) as { at: string; study_day: string }[];
  const timeRows = db.prepare("SELECT study_day, place, seconds FROM time_studied").all() as { study_day: string; place: View; seconds: number }[];
  const studyMinuteDays = timeRows.filter((r) => STUDY_PLACES.includes(r.place) && r.seconds >= 60).map((r) => r.study_day);
  const studyDays = [...new Set([...studied.map((e) => e.study_day), ...studyMinuteDays])];
  const run = streaks(studyDays, today);
  const busiestDay = most(studied.map((e) => e.study_day));
  const weekday = most(studied.map((e) => new Date(`${e.study_day}T12:00:00Z`).getUTCDay()));
  const hour = most(studied.map((e) => new Date(e.at).getHours()));

  // ---- The app ----
  const favourite = db.prepare("SELECT json_extract(data, '$.view') AS view, COUNT(*) AS n FROM events WHERE kind = 'view_opened' GROUP BY view ORDER BY n DESC, view LIMIT 1").get() as { view: string | null; n: number } | undefined;

  // ---- Time ----
  const byPlace = new Map<View, number>();
  const byDay = new Map<string, number>();
  for (const r of timeRows) {
    byPlace.set(r.place, (byPlace.get(r.place) ?? 0) + r.seconds);
    if (STUDY_PLACES.includes(r.place)) byDay.set(r.study_day, (byDay.get(r.study_day) ?? 0) + r.seconds);
  }
  const bestDay = [...byDay].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  const firstCounted = db.prepare("SELECT MIN(study_day) AS day FROM time_studied").get() as { day: string | null };

  // ---- Review ----
  const answers = db.prepare("SELECT outcome, shown_at, submitted_at FROM review_answers WHERE outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0 ORDER BY COALESCE(submitted_at, shown_at), id").all() as { outcome: "pass" | "miss" | "idk"; shown_at: string; submitted_at: string | null }[];
  let longestRun = 0;
  let rightRun = 0;
  let secondsAnswering = 0;
  for (const a of answers) {
    rightRun = a.outcome === "pass" ? rightRun + 1 : 0;
    longestRun = Math.max(longestRun, rightRun);
    if (a.submitted_at !== null) secondsAnswering += Math.min(Math.max(0, (Date.parse(a.submitted_at) - Date.parse(a.shown_at)) / 1000), LONGEST_ANSWER_SECONDS);
  }

  // ---- Practice ----
  const attempts = db.prepare("SELECT counted_as AS c, COUNT(*) AS n FROM practice_attempts GROUP BY counted_as").all() as { c: string; n: number }[];
  const attemptsOf = (c: string): number => attempts.find((a) => a.c === c)?.n ?? 0;

  // ---- Library ----
  let words = 0;
  const notes = db.prepare("SELECT body FROM note_search").all() as { body: string | null }[];
  for (const n of notes) words += (n.body ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

  // ---- Models ----
  const SECONDS = "MAX(0, (julianday(ended_at) - julianday(started_at)) * 86400)";
  const calls = db.prepare(`SELECT COUNT(*) AS calls, SUM(outcome <> 'ok') AS failed, SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens + cache_write_tokens) AS cache, SUM(${SECONDS}) AS seconds, MAX(${SECONDS}) AS longest FROM model_calls`).get() as Record<string, number | null>;
  const modelRows = db.prepare(`SELECT model, provider, COUNT(*) AS calls, SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens + cache_write_tokens) AS cache, SUM(${SECONDS}) AS seconds FROM model_calls GROUP BY model, provider ORDER BY calls DESC, model`).all() as { model: string; provider: string; calls: number; input: number; output: number; cache: number; seconds: number }[];
  const byModel: ModelTally[] = modelRows.map((r) => ({ model: r.model, name: modelName(r.model), provider: r.provider, calls: r.calls, inputTokens: r.input, outputTokens: r.output, cacheTokens: r.cache, seconds: Math.round(r.seconds) }));
  const jobRows = db.prepare("SELECT job, COUNT(*) AS calls, SUM(input_tokens + output_tokens) AS tokens FROM model_calls GROUP BY job ORDER BY calls DESC, job").all() as { job: string; calls: number; tokens: number }[];
  const labels = JOB_INFO as Partial<Record<string, { label: string }>>;
  const byJob: JobTally[] = jobRows.map((r) => ({ job: r.job, label: labels[r.job]?.label ?? r.job.replaceAll("_", " "), calls: r.calls, tokens: r.tokens }));
  const busiestCalls = db.prepare("SELECT study_day AS day, COUNT(*) AS n FROM model_calls GROUP BY study_day ORDER BY n DESC, study_day LIMIT 1").get() as { day: string; n: number } | undefined;

  const dayCount = (m: { value: string; count: number } | null): DayCount | null => (m === null ? null : { day: m.value, count: m.count });
  const sum = (places: readonly View[] | null): number => [...byPlace].filter(([p]) => places === null || places.includes(p)).reduce((t, [, s]) => t + s, 0);
  return {
    since,
    today,
    days: {
      sinceStart: since === null ? 0 : daysBetween(since, today) + 1,
      opened: one(db, "SELECT COUNT(DISTINCT study_day) AS n FROM events"),
      studied: studyDays.length,
      longestStreak: run.longest,
      currentStreak: run.current,
      busiest: dayCount(busiestDay),
      weekday: weekday?.value ?? null,
      hour: hour?.value ?? null,
    },
    app: {
      opens: events(db, "app_started"),
      versions: one(db, "SELECT COUNT(DISTINCT json_extract(data, '$.version')) AS n FROM events WHERE kind = 'app_started'"),
      pagesOpened: events(db, "view_opened"),
      favouritePage: favourite === undefined || favourite.view === null ? null : { view: favourite.view, count: favourite.n },
    },
    time: {
      countedSince: firstCounted.day,
      studying: sum(STUDY_PLACES),
      inApp: sum(null),
      byPlace: [...byPlace].map(([place, seconds]) => ({ place, seconds })).sort((a, b) => b.seconds - a.seconds),
      bestDay: bestDay === undefined ? null : { day: bestDay[0], seconds: bestDay[1] },
    },
    learn: { lessonsWritten: events(db, "lesson_written"), lessonsOpened: events(db, "lesson_opened"), lessonsFinished: events(db, "lesson_finished") },
    review: {
      questionsWritten: events(db, "review_question_written"),
      answers: answers.length,
      right: answers.filter((a) => a.outcome === "pass").length,
      wrong: answers.filter((a) => a.outcome === "miss").length,
      dontKnow: answers.filter((a) => a.outcome === "idk").length,
      longestRun,
      quizzes: events(db, "review_sitting_started"),
      secondsAnswering: Math.round(secondsAnswering),
      replies: one(db, "SELECT COUNT(*) AS n FROM events WHERE kind = 'probe_replied' AND json_extract(data, '$.mode') IS NULL"),
      reteaches: one(db, "SELECT COUNT(*) AS n FROM events WHERE kind = 'reteach_finished' AND json_extract(data, '$.mode') IS NULL"),
    },
    practice: {
      problemsWritten: events(db, "practice_item_written"),
      finished: attempts.reduce((t, a) => t + a.n, 0),
      solved: attemptsOf("pass"),
      withHelp: attemptsOf("assisted"),
      missed: attemptsOf("miss"),
      hints: one(db, "SELECT SUM(CASE WHEN json_valid(hints) AND json_type(hints) = 'array' THEN json_array_length(hints) ELSE 0 END) AS n FROM practice_attempts"),
      minutes: Math.round(one(db, "SELECT SUM(minutes) AS n FROM practice_attempts")),
      conversations: events(db, "practice_conversation_started"),
    },
    library: {
      courses: one(db, "SELECT COUNT(*) AS n FROM subjects"),
      goals: one(db, "SELECT COUNT(*) AS n FROM goals"),
      notes: notes.length,
      words,
      notesWritten: events(db, "note_committed"),
      notesOpened: events(db, "note_opened"),
      figures: events(db, "figure_drawn"),
      files: one(db, "SELECT COUNT(DISTINCT source_id) AS n FROM materials"),
      containers: one(db, "SELECT COUNT(*) AS n FROM events WHERE kind = 'checking_container_built' AND json_extract(data, '$.alreadyThere') IS NOT 1"),
    },
    models: {
      calls: Number(calls.calls ?? 0),
      failed: Number(calls.failed ?? 0),
      inputTokens: Number(calls.input ?? 0),
      outputTokens: Number(calls.output ?? 0),
      cacheTokens: Number(calls.cache ?? 0),
      seconds: Math.round(Number(calls.seconds ?? 0)),
      longestSeconds: Math.round(Number(calls.longest ?? 0)),
      busiest: busiestCalls === undefined ? null : { day: busiestCalls.day, count: busiestCalls.n },
      byModel,
      byJob,
    },
  };
}

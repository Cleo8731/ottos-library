// Stats (shared/lifetime.ts): every number is worked out from the study record when the page asks, so nothing is kept twice and
// the numbers count from the record's first day. The record's log of events is never pruned, nor are its model calls, its answers
// and its attempts, which is what makes that possible.
//
// The time spent doing something is the one thing the record did not keep. From version 0.26.0 the window counts it (the user,
// 2026-12-15, in place of the time on each page counted from 0.21.0): every TIME_TICK_SECONDS, while a lesson is open, a Review
// quiz is under way or a Practice problem is open, and the window is in front, is not hidden and has had a key, a press, a scroll
// or a move of the pointer in the last IDLE_AFTER_SECONDS, it adds the seconds since its last report to that activity. The main
// process takes at most twice the tick from one report, a guard against a report that counts a gap twice.
import { modelName } from "../shared/byline.ts";
import { DEPTHS, type Depth } from "../shared/courses.ts";
import {
  ACTIVITIES,
  MATURE_DAYS,
  TIME_TICK_SECONDS,
  type Activity,
  type CalendarDay,
  type DayCount,
  type DepthCounts,
  type JobTally,
  type LifetimeView,
  type MemoryCounts,
  type ModelTally,
  type RetentionRow,
} from "../shared/lifetime.ts";
import { JOB_INFO } from "./calls/jobs.ts";
import { systemClock, type Clock } from "./clock.ts";
import type { StudyDb } from "./db.ts";
import { dayNumber } from "./review/days.ts";
import { currentFit } from "./review/fit.ts";
import { loadHistories, memoryOf, movesOf } from "./review/history.ts";
import { dueDay, recallOn, type ConceptMemory } from "./review/memory.ts";
import { studyDayOf } from "./study-day.ts";

/** The most one report may add: twice the tick, so a late timer is not lost and a doubled one cannot run up hours. */
const MOST_IN_ONE_REPORT = TIME_TICK_SECONDS * 2;

/** The events that count as something studied: a lesson finished, a Review answer and a Practice problem finished. */
const STUDY_EVENTS = ["lesson_finished", "review_answered", "practice_item_finished"] as const;

/** The recall at which a memory's days are read for the Library's breakdown: Anki's 90%. */
const HELD_RECALL = 0.9;

/** Adds the seconds the window counted on an activity to today's count for it. */
export function countActivity(db: StudyDb, activity: string, seconds: number, clock: Clock = systemClock): void {
  if (!(ACTIVITIES as readonly string[]).includes(activity) || !Number.isFinite(seconds) || seconds <= 0) return;
  const add = Math.min(Math.round(seconds), MOST_IN_ONE_REPORT);
  db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES (?, ?, ?) ON CONFLICT (study_day, activity) DO UPDATE SET seconds = seconds + excluded.seconds").run(studyDayOf(clock()), activity, add);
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
  // A day studied is one with time spent on a lesson, Review or Practice, or with something finished: the calendar marks the same days.
  const studied = db.prepare(`SELECT DISTINCT study_day FROM events WHERE kind IN (${marks})`).all(...STUDY_EVENTS) as { study_day: string }[];
  const activityRows = db.prepare("SELECT study_day, activity, seconds FROM activity_time").all() as { study_day: string; activity: Activity; seconds: number }[];
  const byDay = new Map<string, number>();
  for (const r of activityRows) byDay.set(r.study_day, (byDay.get(r.study_day) ?? 0) + r.seconds);
  const studyDays = [...new Set([...studied.map((e) => e.study_day), ...[...byDay].filter(([, sec]) => sec > 0).map(([day]) => day)])];
  const run = streaks(studyDays, today);
  // A weekday counts as the favourite only when no other has as many days.
  const weekdays = studyDays.map((day) => new Date(`${day}T12:00:00Z`).getUTCDay());
  const weekday = most(weekdays);
  const tied = weekday !== null && new Set(weekdays.filter((w) => weekdays.filter((x) => x === w).length === weekday.count)).size > 1;
  const favouriteWeekday = weekday === null || tied ? null : weekday.value;

  // ---- The app ----
  const favourite = db.prepare("SELECT json_extract(data, '$.view') AS view, COUNT(*) AS n FROM events WHERE kind = 'view_opened' GROUP BY view ORDER BY n DESC, view LIMIT 1").get() as { view: string | null; n: number } | undefined;

  // ---- Time ----
  const seconds: Record<Activity, number> = { lesson: 0, review: 0, practice: 0 };
  for (const r of activityRows) seconds[r.activity] += r.seconds;
  const bestDay = [...byDay].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  const countedSince = [firstCountingDay(db), ...activityRows.map((r) => r.study_day)].filter((d): d is string => d !== null).sort()[0] ?? null;

  // ---- Review ----
  const answers = db.prepare("SELECT outcome FROM review_answers WHERE outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0 ORDER BY COALESCE(submitted_at, shown_at), id").all() as { outcome: "pass" | "miss" | "idk" }[];
  let longestRun = 0;
  let rightRun = 0;
  for (const a of answers) {
    rightRun = a.outcome === "pass" ? rightRun + 1 : 0;
    longestRun = Math.max(longestRun, rightRun);
  }

  // ---- Practice ----
  const attempts = db.prepare("SELECT counted_as AS c, COUNT(*) AS n FROM practice_attempts GROUP BY counted_as").all() as { c: string; n: number }[];
  const attemptsOf = (c: string): number => attempts.find((a) => a.c === c)?.n ?? 0;

  // ---- Library ----
  let words = 0;
  const notes = db.prepare("SELECT id, body FROM note_search").all() as { id: string; body: string | null }[];
  for (const n of notes) words += (n.body ?? "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  const depthOf = highestDepths(db);
  const memory = memoryStats(db, notes.map((n) => n.id), depthOf, since, today, clock);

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
  return {
    since,
    today,
    days: {
      sinceStart: since === null ? 0 : daysBetween(since, today),
      opened: one(db, "SELECT COUNT(DISTINCT study_day) AS n FROM events"),
      studied: studyDays.length,
      longestStreak: run.longest,
      currentStreak: run.current,
      weekday: favouriteWeekday,
    },
    app: {
      opens: events(db, "app_started"),
      versions: one(db, "SELECT COUNT(DISTINCT json_extract(data, '$.version')) AS n FROM events WHERE kind = 'app_started'"),
      pagesOpened: events(db, "view_opened"),
      favouritePage: favourite === undefined || favourite.view === null ? null : { view: favourite.view, count: favourite.n },
    },
    time: {
      countedSince,
      seconds,
      studying: seconds.lesson + seconds.review + seconds.practice,
      bestDay: bestDay === undefined ? null : { day: bestDay[0], seconds: bestDay[1] },
    },
    calendar: calendarDays(db, activityRows),
    learn: { lessonsWritten: events(db, "lesson_written"), lessonsOpened: events(db, "lesson_opened"), lessonsFinished: events(db, "lesson_finished") },
    review: {
      questionsWritten: events(db, "review_question_written"),
      answers: answers.length,
      right: answers.filter((a) => a.outcome === "pass").length,
      wrong: answers.filter((a) => a.outcome === "miss").length,
      dontKnow: answers.filter((a) => a.outcome === "idk").length,
      longestRun,
      quizzes: events(db, "review_sitting_started"),
      replies: one(db, "SELECT COUNT(*) AS n FROM events WHERE kind = 'probe_replied' AND json_extract(data, '$.mode') IS NULL"),
      reteaches: one(db, "SELECT COUNT(*) AS n FROM events WHERE kind = 'reteach_finished' AND json_extract(data, '$.mode') IS NULL"),
      retention: memory.retention,
    },
    practice: {
      problemsWritten: events(db, "practice_item_written"),
      finished: attempts.reduce((t, a) => t + a.n, 0),
      solved: attemptsOf("pass"),
      withHelp: attemptsOf("assisted"),
      missed: attemptsOf("miss"),
      hints: one(db, "SELECT SUM(CASE WHEN json_valid(hints) AND json_type(hints) = 'array' THEN json_array_length(hints) ELSE 0 END) AS n FROM practice_attempts"),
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
      memory: memory.counts,
      depths: depthCounts(notes.map((n) => n.id), depthOf),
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

/** The first version that counts time spent doing something. */
const COUNTING_FROM = [0, 26, 0];

/** The first study day the app was opened in a version that counts time spent doing something; null before it was. */
function firstCountingDay(db: StudyDb): string | null {
  const starts = db.prepare("SELECT study_day, json_extract(data, '$.version') AS version FROM events WHERE kind = 'app_started' ORDER BY at").all() as { study_day: string; version: string | null }[];
  const counts = (version: string | null): boolean => {
    const parts = (version ?? "").split(".").map(Number);
    for (let i = 0; i < COUNTING_FROM.length; i += 1) {
      const a = parts[i] ?? 0;
      const b = COUNTING_FROM[i] ?? 0;
      if (Number.isNaN(a)) return false;
      if (a !== b) return a > b;
    }
    return true;
  };
  return starts.find((s) => counts(s.version))?.study_day ?? null;
}

// ---- The calendars ----

/** Every study day with time counted or something finished, oldest first: the seconds of each activity and the counts of the day. */
function calendarDays(db: StudyDb, activityRows: readonly { study_day: string; activity: Activity; seconds: number }[]): CalendarDay[] {
  const days = new Map<string, CalendarDay>();
  const dayOf = (day: string): CalendarDay => {
    let found = days.get(day);
    if (found === undefined) {
      found = { day, seconds: { lesson: 0, review: 0, practice: 0 }, lessonsFinished: 0, answers: 0, problemsFinished: 0 };
      days.set(day, found);
    }
    return found;
  };
  for (const r of activityRows) dayOf(r.study_day).seconds[r.activity] += r.seconds;
  const counted = (sql: string): { day: string; n: number }[] => db.prepare(sql).all() as { day: string; n: number }[];
  for (const r of counted("SELECT study_day AS day, COUNT(*) AS n FROM events WHERE kind = 'lesson_finished' GROUP BY study_day")) dayOf(r.day).lessonsFinished = r.n;
  for (const r of counted("SELECT study_day AS day, COUNT(*) AS n FROM review_answers WHERE outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0 GROUP BY study_day")) dayOf(r.day).answers = r.n;
  for (const r of counted("SELECT study_day AS day, COUNT(*) AS n FROM practice_attempts GROUP BY study_day")) dayOf(r.day).problemsFinished = r.n;
  return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

// ---- The Library's notes: their depth and their memory ----

/** The highest depth any course gives each note it holds. */
function highestDepths(db: StudyDb): Map<string, Depth> {
  const rows = db.prepare("SELECT note_id, depth FROM plan_concepts WHERE note_id IS NOT NULL AND status <> 'dropped'").all() as { note_id: string; depth: Depth }[];
  const found = new Map<string, Depth>();
  for (const r of rows) {
    const had = found.get(r.note_id);
    if (DEPTHS.includes(r.depth) && (had === undefined || DEPTHS.indexOf(r.depth) > DEPTHS.indexOf(had))) found.set(r.note_id, r.depth);
  }
  return found;
}

function depthCounts(ids: readonly string[], depthOf: ReadonlyMap<string, Depth>): DepthCounts {
  const counts: DepthCounts = { Reference: 0, Recognize: 0, Understand: 0, Apply: 0, none: 0 };
  for (const id of ids) counts[depthOf.get(id) ?? "none"] += 1;
  return counts;
}

/** The days, from its last move, until a memory's chance of recall falls to HELD_RECALL: what puts a note under or over MATURE_DAYS. */
function daysHeld(memory: ConceptMemory, theta: number): number {
  return dueDay({ ...memory, relearn: false }, HELD_RECALL, theta) - memory.moved;
}

/**
 * Where each note's memory stands today, and recall on later days by period: each note's first answer of a study day after the day it
 * started (RD-3: a second answer that day is not a test of memory), right or not, with the recall the model expected just before
 * it. A period that reaches back to the record's first day says the same as All time, so it is left out; All time is left out on
 * the record's first day, when it says the same as Today. Reference notes are never asked, so they have a slice of their own.
 */
function memoryStats(db: StudyDb, ids: readonly string[], depthOf: ReadonlyMap<string, Depth>, since: string | null, today: string, clock: Clock): { counts: MemoryCounts; retention: RetentionRow[] } {
  const histories = loadHistories(db);
  const theta = histories.size === 0 ? 0 : currentFit(db, today, histories, clock).theta;
  const todayNumber = dayNumber(today);

  const counts: MemoryCounts = { notStarted: 0, learning: 0, relearning: 0, young: 0, mature: 0, reference: 0 };
  for (const id of ids) {
    const history = histories.get(id);
    if (depthOf.get(id) === "Reference") counts.reference += 1;
    else if (history === undefined) counts.notStarted += 1;
    else {
      const now = memoryOf(history);
      if (movesOf(history).length === 0) counts.learning += 1;
      else if (now.relearn) counts.relearning += 1;
      else if (daysHeld(now, theta) >= MATURE_DAYS) counts.mature += 1;
      else counts.young += 1;
    }
  }

  const first = since === null ? todayNumber : dayNumber(since);
  const periods = (
    [
      { period: "today", from: todayNumber },
      { period: "week", from: todayNumber - 6 },
      { period: "month", from: todayNumber - 29 },
      { period: "all", from: first },
    ] as const
  ).filter((p) => (p.period === "today" ? true : p.period === "all" ? first < todayNumber : p.from > first));
  const expectedOf = new Map((db.prepare("SELECT id, predicted_recall AS p FROM review_answers WHERE predicted_recall IS NOT NULL").all() as { id: number; p: number }[]).map((r) => [r.id, r.p]));
  const tallies = periods.map(() => ({ right: 0, total: 0, expectedSum: 0, expectedCount: 0 }));
  for (const history of histories.values()) {
    for (const m of movesOf(history)) {
      const expected = expectedOf.get(m.answerId);
      periods.forEach((p, i) => {
        const t = tallies[i];
        if (t === undefined || m.dayNumber < p.from || m.dayNumber > todayNumber) return;
        t.total += 1;
        if (m.result === "pass") t.right += 1;
        if (expected !== undefined) {
          t.expectedSum += expected;
          t.expectedCount += 1;
        }
      });
    }
  }
  // The expected recall is shown only when every answer of the row has one, so the two figures are of the same answers.
  const retention = periods.map((p, i): RetentionRow => {
    const t = tallies[i] ?? { right: 0, total: 0, expectedSum: 0, expectedCount: 0 };
    return { period: p.period, right: t.right, total: t.total, expected: t.total > 0 && t.expectedCount === t.total ? t.expectedSum / t.total : null };
  });
  return { counts, retention };
}

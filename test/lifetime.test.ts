// Lifetime stats (core/lifetime.ts, renderer/lifetime/): the numbers come from what the record keeps, counted from its first day,
// and the window's count of time is added by the day and the page, with a guard on each report.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { countTime, lifetimeView, streaks } from "../src/core/lifetime.ts";
import type { LifetimeView } from "../src/shared/lifetime.ts";
import type { StudyDb } from "../src/core/db.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { tempStudy } from "./helpers/temp.ts";

let r: Renderer;
before(async () => {
  r = await startRenderer();
});
after(async () => {
  await r.close();
});

const at = (day: string, time = "15:00:00"): string => `${day}T${time}.000Z`;

function event(db: StudyDb, kind: string, day: string, data: Record<string, unknown> = {}, time?: string): void {
  db.prepare("INSERT INTO events (at, study_day, kind, data) VALUES (?, ?, ?, ?)").run(at(day, time), day, kind, JSON.stringify(data));
}

function call(db: StudyDb, job: string, model: string, day: string, seconds: number, tokens: { input: number; output: number; cache?: number }, outcome = "ok"): void {
  const start = new Date(at(day));
  db.prepare("INSERT INTO model_calls (job, model, effort, started_at, ended_at, study_day, input, input_tokens, output_tokens, cache_read_tokens, outcome) VALUES (?, ?, 'high', ?, ?, ?, '{}', ?, ?, ?, ?)").run(
    job,
    model,
    start.toISOString(),
    new Date(start.getTime() + seconds * 1000).toISOString(),
    day,
    tokens.input,
    tokens.output,
    tokens.cache ?? 0,
    outcome,
  );
}

function answer(db: StudyDb, day: string, outcome: string, minute: number, seconds: number | null): void {
  const shown = new Date(`${day}T10:${String(minute).padStart(2, "0")}:00.000Z`);
  db.prepare("INSERT INTO review_answers (note_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome) VALUES ('n1', ?, ?, ?, 1, '{}', ?)").run(day, shown.toISOString(), seconds === null ? null : new Date(shown.getTime() + seconds * 1000).toISOString(), outcome);
}

test("a streak is a run of days that follow one another; the current one ends today or yesterday", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-05"];
  assert.deepEqual(streaks(days, "2026-12-06"), { longest: 3, current: 3 });
  assert.deepEqual(streaks(days, "2026-12-07"), { longest: 3, current: 3 }, "nothing studied yet today keeps yesterday's run");
  assert.deepEqual(streaks(days, "2026-12-09"), { longest: 3, current: 0 });
  assert.deepEqual(streaks([], "2026-12-09"), { longest: 0, current: 0 });
});

test("the window's time is added by the day and the page; a report adds at most 30 seconds, and a page the app does not have adds nothing", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    const clock = () => new Date("2026-12-14T15:00:00.000Z");
    countTime(db, "review", 15, clock);
    countTime(db, "review", 15, clock);
    countTime(db, "review", 600, clock);
    countTime(db, "learn", 14.6, clock);
    countTime(db, "nowhere", 15, clock);
    countTime(db, "learn", -5, clock);
    const rows = db.prepare("SELECT place, seconds FROM time_studied ORDER BY place").all() as { place: string; seconds: number }[];
    assert.deepEqual(rows.map((x) => [x.place, x.seconds]), [["learn", 15], ["review", 60]]);
    const view = lifetimeView(db, clock);
    assert.equal(view.time.studying, 75);
    assert.equal(view.time.inApp, 75);
  } finally {
    study.dispose();
  }
});

test("the numbers count from the record's first day: days studied, Review's answers and run of right answers, and the models' calls by model and by job", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    db.prepare("DELETE FROM events").run();
    event(db, "app_started", "2026-12-10", { version: "0.20.0" });
    event(db, "lesson_finished", "2026-12-10", {}, "20:10:00");
    event(db, "app_started", "2026-12-11", { version: "0.21.0" });
    event(db, "review_answered", "2026-12-11", {}, "20:20:00");
    event(db, "review_answered", "2026-12-11", {}, "20:30:00");
    event(db, "view_opened", "2026-12-11", { view: "review" });
    event(db, "view_opened", "2026-12-11", { view: "review" });
    event(db, "view_opened", "2026-12-11", { view: "learn" });
    event(db, "app_started", "2026-12-13", { version: "0.21.0" });
    answer(db, "2026-12-11", "pass", 1, 30);
    answer(db, "2026-12-11", "pass", 2, 3600);
    answer(db, "2026-12-11", "miss", 3, 20);
    answer(db, "2026-12-11", "pass", 4, 10);
    answer(db, "2026-12-11", "skipped", 5, 10);
    call(db, "course_planner", "claude-opus-5-5", "2026-12-10", 600, { input: 1000, output: 200, cache: 500 });
    call(db, "teacher", "claude-opus-5-5", "2026-12-11", 60, { input: 100, output: 50 });
    call(db, "teacher", "claude-sonnet-5-5", "2026-12-11", 30, { input: 10, output: 5 }, "timeout");

    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    assert.equal(view.since, "2026-12-10");
    assert.deepEqual([view.days.sinceStart, view.days.opened, view.days.studied, view.days.longestStreak, view.days.currentStreak], [5, 3, 2, 2, 0]);
    assert.deepEqual(view.days.busiest, { day: "2026-12-11", count: 2 });
    assert.equal(view.days.weekday, 5, "11 December 2026 is a Friday");
    assert.deepEqual([view.app.opens, view.app.versions, view.app.pagesOpened, view.app.favouritePage], [3, 2, 3, { view: "review", count: 2 }]);
    assert.equal(view.learn.lessonsFinished, 1);
    // A skipped question is not an answer; an answer left open for an hour counts 15 minutes.
    assert.deepEqual([view.review.answers, view.review.right, view.review.wrong, view.review.dontKnow, view.review.longestRun], [4, 3, 1, 0, 2]);
    assert.equal(view.review.secondsAnswering, 30 + 900 + 20 + 10);
    assert.deepEqual([view.models.calls, view.models.failed, view.models.inputTokens, view.models.outputTokens, view.models.cacheTokens, view.models.seconds, view.models.longestSeconds], [3, 1, 1110, 255, 500, 690, 600]);
    assert.deepEqual(view.models.busiest, { day: "2026-12-11", count: 2 });
    assert.deepEqual(view.models.byModel.map((m) => [m.name, m.calls, m.seconds]), [["Opus 5.5", 2, 660], ["Sonnet 5.5", 1, 30]]);
    assert.deepEqual(view.models.byJob.map((j) => [j.label, j.calls, j.tokens]), [["Lesson writing", 2, 165], ["Course planning", 1, 1200]]);
  } finally {
    study.dispose();
  }
});

test("the page draws each section as a heading over cards, one number to a card, and the models' tables", async () => {
  const study = tempStudy();
  try {
    const db = study.db;
    event(db, "lesson_finished", "2026-12-12");
    call(db, "teacher", "claude-opus-5-5", "2026-12-12", 125, { input: 1_500_000, output: 4000 });
    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    const mod = await r.load<{ Stats: ComponentType<{ view: LifetimeView }>; count(n: number): string; duration(s: number): string; hourWords(h: number): string }>("src/renderer/lifetime/LifetimeScreen.tsx");
    assert.deepEqual([mod.count(1284), mod.count(3_400_000), mod.duration(0), mod.duration(20), mod.duration(2700), mod.duration(12_000), mod.duration(190_800)], ["1,284", "3.4 million", "0 min", "under 1 min", "45 min", "3 h 20 min", "2 days 5 h"]);
    assert.deepEqual([0, 9, 12, 21].map(mod.hourWords), ["midnight", "9 a.m.", "12 noon", "9 p.m."]);
    const html = r.html(createElement(mod.Stats, { view }));
    for (const title of ["Your days", "Time", "Learn", "Review", "Practice", "Library", "Models"]) assert.match(html, new RegExp(`<h2 class="tray-head">${title}`));
    assert.match(html, /<span class="stat-figure">1<\/span><span class="stat-label">Lesson finished<\/span>/);
    assert.match(html, /<span class="stat-figure">1.5 million<\/span><span class="stat-label">Tokens read<\/span>/);
    assert.match(html, /<span class="stat-detail">About 3,000 words<\/span>/);
    assert.match(html, /<th scope="row" class="plan-name">Opus 5.5<\/th><td class="num">1<\/td>/);
    assert.match(html, /<th scope="row" class="plan-name">Lesson writing<\/th>/);
  } finally {
    study.dispose();
  }
});

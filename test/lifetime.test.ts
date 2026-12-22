// Stats (core/lifetime.ts, renderer/lifetime/): the numbers come from what the record keeps, counted from its first day, and the
// window's count of time is added by the day and the activity, with a guard on each report.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../src/core/db.ts";
import { countActivity, lifetimeView, streaks } from "../src/core/lifetime.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { LEAST_AVERAGE_MINUTES, shadeBounds, shadeOf, shadeWords } from "../src/renderer/lifetime/shades.ts";
import { stepActivity } from "../src/renderer/lifetime/time-count.ts";
import { ACTIVITIES, type LifetimeView } from "../src/shared/lifetime.ts";
import type { StudyDb } from "../src/core/db.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";
import { tempStudy } from "./helpers/temp.ts";
import { addSubject, ask, startConcept } from "./helpers/review-fixture.ts";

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

test("Review counts only an open question as Review time", () => {
  assert.equal(stepActivity({ kind: "quiz" }, false), "review");
  assert.equal(stepActivity({ kind: "quiz" }, true), null, "the answer is locked while it is submitted");
  for (const kind of ["minutes_needed", "writing", "review", "end"] as const) assert.equal(stepActivity({ kind }, false), null, kind);
});

test("Practice counts work on the problem and stops while the answer is checked", () => {
  assert.equal(stepActivity({ kind: "problem" }, false), "practice");
  assert.equal(stepActivity({ kind: "problem" }, true), null);
  assert.equal(stepActivity(null, false), null, "the lists and result have no open problem");
});

test("Review and Practice count the conversation and the open re-teach separately", () => {
  assert.equal(stepActivity({ kind: "conversation" }, false), "conversation");
  assert.equal(stepActivity({ kind: "reteach", reteach: { state: "reading" } }, false), "reteach");
  for (const state of ["write", "writing"] as const) assert.equal(stepActivity({ kind: "reteach", reteach: { state } }, false), null, state);
  for (const kind of ["none", "end"] as const) assert.equal(stepActivity({ kind }, false), null, kind);
});

test("the window's time is added by the day and the activity; a report adds at most 30 seconds, and an activity the app does not have adds nothing", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    const clock = () => new Date("2026-12-14T15:00:00.000Z");
    countActivity(db, "review", 15, clock);
    countActivity(db, "review", 15, clock);
    countActivity(db, "review", 600, clock);
    countActivity(db, "lesson", 14.6, clock);
    countActivity(db, "library", 15, clock);
    countActivity(db, "lesson", -5, clock);
    countActivity(db, "reteach", 13, clock);
    countActivity(db, "conversation", 11, clock);
    countActivity(db, "practice", 9, clock);
    countActivity(db, "reading", 12, clock);
    const rows = db.prepare("SELECT activity, seconds FROM activity_time ORDER BY activity").all() as { activity: string; seconds: number }[];
    assert.deepEqual(rows.map((x) => [x.activity, x.seconds]), [["conversation", 11], ["lesson", 15], ["practice", 9], ["reading", 12], ["reteach", 13], ["review", 60]]);
    const view = lifetimeView(db, clock);
    const seconds = { lesson: 15, review: 60, practice: 9, reading: 12, conversation: 11, reteach: 13 };
    assert.deepEqual(ACTIVITIES, Object.keys(seconds));
    assert.deepEqual(view.time.seconds, seconds);
    assert.equal(view.time.studying, 120);
    assert.deepEqual(view.time.bestDay, { day: "2026-12-14", seconds: 120 });
    assert.deepEqual(view.calendar.map((d) => [d.day, d.seconds]), [["2026-12-14", seconds]]);
  } finally {
    study.dispose();
  }
});

test("separating re-teaches and conversations keeps each recorded total and counts days with just the new activities", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrate(db, MIGRATIONS.filter((m) => m.version < 69));
    db.exec(`
      INSERT INTO activity_time (study_day, activity, seconds) VALUES
        ('2026-12-12', 'lesson', 60), ('2026-12-12', 'review', 180),
        ('2026-12-12', 'practice', 240), ('2026-12-12', 'reading', 60)
    `);
    migrate(db, MIGRATIONS);
    db.exec(`
      INSERT INTO activity_time (study_day, activity, seconds) VALUES
        ('2026-12-13', 'reteach', 600), ('2026-12-14', 'conversation', 300)
    `);
    const view = lifetimeView(db, () => new Date(at("2026-12-14")));
    assert.deepEqual(view.calendar[0]?.seconds, { lesson: 60, review: 180, reteach: 0, conversation: 0, practice: 240, reading: 60 });
    assert.deepEqual(view.time.seconds, { lesson: 60, review: 180, reteach: 600, conversation: 300, practice: 240, reading: 60 });
    assert.equal(view.time.studying, 1440);
    assert.deepEqual(view.time.bestDay, { day: "2026-12-13", seconds: 600 });
    assert.equal(view.days.studied, 3);
    assert.equal(view.days.currentStreak, 3);
  } finally {
    db.close();
  }
});

test("a record from before reading was counted keeps its time when the list of activities grows", () => {
  const db = new DatabaseSync(":memory:");
  try {
    migrate(db, MIGRATIONS.filter((m) => m.version <= 54));
    db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-14', 'lesson', 300), ('2026-12-15', 'review', 45)").run();
    assert.throws(() => db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-15', 'reading', 1)").run());
    migrate(db, MIGRATIONS);
    db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-15', 'reading', 30)").run();
    const rows = db.prepare("SELECT study_day, activity, seconds FROM activity_time ORDER BY study_day, activity").all() as { study_day: string; activity: string; seconds: number }[];
    assert.deepEqual(rows.map((x) => [x.study_day, x.activity, x.seconds]), [["2026-12-14", "lesson", 300], ["2026-12-15", "reading", 30], ["2026-12-15", "review", 45]]);
    assert.throws(() => db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-15', 'library', 1)").run(), "the list still turns away what is not an activity");
  } finally {
    db.close();
  }
});

test("the calendar's shades follow the average day with time: half of it, the average and one and a half times it, in minutes the key can say", () => {
  const min = (m: number): number => m * 60;
  // Days of 20, 40 and 60 minutes average 40; a day without time is left out of the average.
  const bounds = shadeBounds([min(20), 0, min(40), min(60)]);
  assert.deepEqual(bounds, [20, 40, 60]);
  assert.deepEqual(shadeWords(bounds), ["0", "Under 20", "20–39", "40–59", "60+"]);
  assert.deepEqual([0, min(19.9), min(20), min(39.9), min(40), min(59), min(60), min(240)].map((s) => shadeOf(s, bounds)), [0, 1, 2, 2, 3, 3, 4, 4]);
  // From 15 minutes up a bound is rounded to 5, so the key reads in round numbers: an average of 37 minutes gives 20, 35 and 55.
  assert.deepEqual(shadeBounds([min(37)]), [20, 35, 55]);
  // An average under LEAST_AVERAGE_MINUTES is taken as that, and so is a record with no time yet: a short first day is not painted dark.
  assert.equal(LEAST_AVERAGE_MINUTES, 10);
  assert.deepEqual(shadeBounds([min(2), min(4)]), [5, 10, 15]);
  assert.deepEqual(shadeBounds([]), [5, 10, 15]);
  assert.equal(shadeOf(min(3), shadeBounds([min(3)])), 1);
  // A long average moves every shade: a day of an hour is light beside days of three hours.
  assert.deepEqual(shadeBounds([min(180)]), [90, 180, 270]);
  assert.equal(shadeOf(min(60), shadeBounds([min(180)])), 1);
});

test("a calendar day holds its time and what was finished, and a day studied is one with study time; the old count of time on a page is not read", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    db.prepare("DELETE FROM events").run();
    db.prepare("INSERT INTO time_studied (study_day, place, seconds) VALUES ('2026-12-12', 'library', 90), ('2026-12-13', 'settings', 600)").run();
    db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-14', 'practice', 300)").run();
    event(db, "lesson_finished", "2026-12-13");
    event(db, "lesson_finished", "2026-12-14");
    event(db, "lesson_finished", "2026-12-14");
    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    assert.equal(view.days.studied, 1, "a lesson finished with no time counted does not make a day studied");
    assert.deepEqual(view.calendar, [{ day: "2026-12-14", seconds: { lesson: 0, review: 0, reteach: 0, conversation: 0, practice: 300, reading: 0 }, lessonsFinished: 2, answers: 0, problemsFinished: 0 }], "nor a day of the calendar");
    assert.deepEqual(view.time.bestDay, { day: "2026-12-14", seconds: 300 });
  } finally {
    study.dispose();
  }
});

test("the Library's notes by memory and by depth: Reference is never asked, and each note takes the highest depth any course gives it", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    addSubject(db, "a");
    addSubject(db, "b");
    const note = (id: string): void => void db.prepare("INSERT INTO note_search (id, subject, title, terms, body) VALUES (?, 'a', ?, '', 'words')").run(id, id);
    for (const id of ["fresh", "learning", "missed", "young", "mature", "reference", "unplanned"]) note(id);
    const plan = (id: string, subject: string, position: number, depth: "Reference" | "Recognize" | "Understand" | "Apply"): void =>
      void db
        .prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'r', '{}', 'done', '2026-01-01')")
        .run(subject, `${subject}-${id}`, id, position, id, depth);
    plan("fresh", "a", 1, "Recognize");
    plan("fresh", "b", 1, "Apply");
    plan("reference", "a", 2, "Reference");
    startConcept(db, "learning", "2026-12-13", { subject: "a", position: 3 });
    startConcept(db, "missed", "2026-12-01", { subject: "a", position: 4 });
    ask(db, "missed", "2026-12-02", "pass");
    ask(db, "missed", "2026-12-10", "miss");
    startConcept(db, "young", "2026-12-01", { subject: "a", position: 5 });
    ask(db, "young", "2026-12-02", "pass");
    startConcept(db, "mature", "2026-01-01", { subject: "a", position: 6, depth: "Apply" });
    for (const day of ["2026-01-02", "2026-01-06", "2026-01-20", "2026-02-25", "2026-05-20", "2026-11-30"]) ask(db, "mature", day, "pass");
    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    assert.deepEqual(view.library.memory, { notStarted: 2, learning: 1, relearning: 1, young: 1, mature: 1, reference: 1 });
    assert.deepEqual(view.library.depths, { Reference: 1, Recognize: 0, Understand: 3, Apply: 2, none: 1 });
  } finally {
    study.dispose();
  }
});

test("recall on later days counts a note's first answer of a study day after its start, by period, with the recall the model expected", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    addSubject(db, "a");
    startConcept(db, "m", "2026-01-01", { subject: "a", position: 1 });
    for (const day of ["2026-01-02", "2026-01-06", "2026-01-20", "2026-02-25", "2026-05-20"]) ask(db, "m", day, "pass");
    ask(db, "m", "2026-12-14", "pass");
    startConcept(db, "y", "2026-12-12", { subject: "a", position: 2 });
    ask(db, "y", "2026-12-13", "pass");
    ask(db, "y", "2026-12-14", "idk");
    ask(db, "y", "2026-12-14", "pass");
    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    assert.deepEqual(view.review.retention.map((r) => [r.period, r.right, r.total]), [["today", 1, 2], ["week", 2, 3], ["month", 2, 3], ["all", 7, 8]], "the second answer of the day is left out, and I don't know is wrong");
    const today = view.review.retention[0];
    assert.ok(today?.expected !== null && today?.expected !== undefined && today.expected > 0 && today.expected < 1);
  } finally {
    study.dispose();
  }
});

test("a record a few days old shows Today and All time only, since the 7 and 30 days would say the same as All time", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    addSubject(db, "a");
    startConcept(db, "y", "2026-12-12", { subject: "a", position: 1 });
    ask(db, "y", "2026-12-13", "pass");
    ask(db, "y", "2026-12-14", "idk");
    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    assert.deepEqual(view.review.retention.map((r) => [r.period, r.right, r.total]), [["today", 0, 1], ["all", 1, 2]]);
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
    db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-10', 'lesson', 300), ('2026-12-11', 'review', 600)").run();

    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    assert.equal(view.since, "2026-12-10");
    assert.deepEqual([view.days.sinceStart, view.days.opened, view.days.studied, view.days.longestStreak, view.days.currentStreak], [4, 3, 2, 2, 0]);
    assert.equal(view.days.weekday, null, "a Thursday and a Friday tie, so neither is the favourite");
    assert.deepEqual([view.app.opens, view.app.versions, view.app.pagesOpened, view.app.favouritePage], [3, 2, 3, { view: "review", count: 2 }]);
    assert.equal(view.learn.lessonsFinished, 1);
    // A skipped question is not an answer.
    assert.deepEqual([view.review.answers, view.review.right, view.review.wrong, view.review.dontKnow, view.review.longestRun], [4, 3, 1, 0, 2]);
    assert.deepEqual([view.models.calls, view.models.failed, view.models.inputTokens, view.models.outputTokens, view.models.cacheTokens, view.models.seconds, view.models.longestSeconds], [3, 1, 1110, 255, 500, 690, 600]);
    assert.deepEqual(view.models.busiest, { day: "2026-12-11", count: 2 });
    assert.deepEqual(view.models.byModel.map((m) => [m.name, m.calls, m.seconds]), [["Opus 5.5", 2, 660], ["Sonnet 5.5", 1, 30]]);
    assert.deepEqual(view.models.byJob.map((j) => [j.label, j.calls, j.tokens]), [["Lesson writing", 2, 165], ["Course planning", 1, 1200]]);
  } finally {
    study.dispose();
  }
});

test("Stats cards and calendar days show the six times in order and the calendar shades by their sum", async () => {
  const study = tempStudy();
  try {
    const day = "2026-12-14";
    event(study.db, "lesson_finished", day);
    const add = study.db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES (?, ?, ?)");
    ACTIVITIES.forEach((activity, i) => add.run(day, activity, (i + 1) * 60));
    const view = lifetimeView(study.db, () => new Date(at(day)));
    const { Stats } = await r.load<typeof import("../src/renderer/lifetime/LifetimeScreen.tsx")>("src/renderer/lifetime/LifetimeScreen.tsx");
    const html = r.html(createElement(Stats, { view }));
    const cards = [...html.matchAll(/<span class="stat-figure">([^<]*)<\/span><span class="stat-label">([^<]*)<\/span>/g)];
    assert.deepEqual(cards.slice(4, 10).map((m) => [m[2], m[1]]), [
      ["In lessons", "1 min"],
      ["Answering Review questions", "2 min"],
      ["Working on Practice problems", "3 min"],
      ["Reading notes", "4 min"],
      ["In conversations", "5 min"],
      ["In re-teaches", "6 min"],
    ]);
    const filters = [...html.matchAll(/<button type="button" aria-pressed="(?:true|false)">([^<]*)<\/button>/g)];
    assert.deepEqual(filters.map((m) => m[1]), ["All activity", "Learn", "Review", "Practice", "Library", "Conversations", "Re-teaches"]);
    const key = [...html.matchAll(/<span class="cal-key-item"><i [^>]*><\/i>([^<]*)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(key, shadeWords(shadeBounds([21 * 60])));

    const { dayLines } = await r.load<typeof import("../src/renderer/lifetime/ActivityCalendar.tsx")>("src/renderer/lifetime/ActivityCalendar.tsx");
    const record = view.calendar[0];
    assert.deepEqual(dayLines(day, record, "all").slice(1), [
      "21 min studying",
      "In lessons: 1 min, 1 lesson finished",
      "Answering Review questions: 2 min",
      "Working on Practice problems: 3 min",
      "Reading notes: 4 min",
      "In conversations: 5 min",
      "In re-teaches: 6 min",
    ]);
    assert.deepEqual(dayLines(day, record, "reteach").slice(1), ["In re-teaches: 6 min"]);
    assert.deepEqual(dayLines(day, record, "conversation").slice(1), ["In conversations: 5 min"]);
    assert.deepEqual(dayLines(day, undefined, "review").slice(1), ["No Review questions"]);
    assert.deepEqual(dayLines(day, undefined, "reteach").slice(1), ["No re-teaches"]);
    assert.deepEqual(dayLines(day, undefined, "conversation").slice(1), ["No conversations"]);
    assert.deepEqual(dayLines(day, undefined, "practice").slice(1), ["No Practice problems"]);
  } finally {
    study.dispose();
  }
});

test("the page draws each section as a heading over its tray, the cards one number to a card, the Library's pies and the models' tables", async () => {
  const study = tempStudy();
  try {
    const db = study.db;
    event(db, "lesson_finished", "2026-12-12");
    db.prepare("INSERT INTO activity_time (study_day, activity, seconds) VALUES ('2026-12-12', 'lesson', 600)").run();
    call(db, "teacher", "claude-opus-5-5", "2026-12-12", 125, { input: 1_500_000, output: 4000 });
    db.prepare("INSERT INTO note_search (id, subject, title, terms, body) VALUES ('n1', 'a', 'One', '', 'words'), ('n2', 'a', 'Two', '', 'words')").run();
    const view = lifetimeView(db, () => new Date("2026-12-14T15:00:00.000Z"));
    const mod = await r.load<{ LifetimeScreen: ComponentType; Stats: ComponentType<{ view: LifetimeView }>; count(n: number): string; duration(s: number): string }>("src/renderer/lifetime/LifetimeScreen.tsx");
    assert.match(r.html(createElement(mod.LifetimeScreen)), /role="status">Opening Stats/);
    assert.deepEqual([mod.count(1284), mod.count(3_400_000), mod.duration(0), mod.duration(20), mod.duration(2700), mod.duration(12_000), mod.duration(190_800)], ["1,284", "3.4 million", "0 min", "Under 1 min", "45 min", "3 h 20 min", "2 days 5 h"]);
    const html = r.html(createElement(mod.Stats, { view }));
    for (const title of ["Study activity", "Learn", "Review", "Practice", "Library", "App use", "Models"]) assert.match(html, new RegExp(`<h2 class="tray-head">${title}`));
    assert.match(html, /<button type="button" aria-pressed="true">All activity<\/button>/, "the day's lesson time gives the calendar a day, so it is drawn with its views");
    assert.match(html, /All activity.*All activity, all time.*Time studying/s);
    assert.doesNotMatch(r.html(createElement(mod.Stats, { view: { ...view, calendar: [] } })), /All activity, all time/);
    assert.match(html, /<button type="button" aria-pressed="false">Library<\/button>/, "reading notes has a view of its own");
    assert.match(html, /<span class="stat-figure">0 min<\/span><span class="stat-label">Reading notes<\/span>/);
    const key = [...html.matchAll(/<span class="cal-key-item"><i [^>]*><\/i>([^<]*)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(key, ["0", "Under 5", "5–9", "10–14", "15+"], "one day of 10 minutes is the average day, and the key says each shade's minutes");
    assert.match(html, /Notes <span class="count">\(2\)<\/span>/);
    assert.match(html, /<th scope="row" class="plan-name"><i class="pie-swatch"[^>]*><\/i>Not started<\/th><td class="num">2<\/td><td class="num">100%<\/td>/);
    assert.match(html, /No answers on later days yet\./);
    assert.match(html, /<span class="stat-figure">1<\/span><span class="stat-label">Lesson finished<\/span>/);
    assert.match(html, /<span class="stat-figure">1.5 million<\/span><span class="stat-label">Tokens read<\/span>/);
    assert.match(html, /<span class="stat-detail">About 3,000 words<\/span>/);
    assert.match(html, /<th scope="row" class="plan-name">Opus 5.5<\/th><td class="num">1<\/td>/);
    assert.match(html, /<th scope="row" class="plan-name">Lesson writing<\/th>/);
  } finally {
    study.dispose();
  }
});

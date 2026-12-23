// Shared ideas in a dated schedule and in a goal's readiness. The schedule uses the
// built-in fake scheduler. A lesson costs 15 minutes and each rung costs 10.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { openDbFile, type StudyDb } from "../src/core/db.ts";
import { keepClassPace, setInClass } from "../src/core/librarian/in-class.ts";
import { conceptRows } from "../src/core/librarian/state.ts";
import { markConceptStudied } from "../src/core/librarian/studied.ts";
import { holdSkill } from "../src/core/practice/store.ts";
import { PracticeSchedules } from "../src/core/practice/schedules.ts";
import { insertEntry, patchEntry, replaceRungs } from "../src/core/practice/store.ts";
import { addDays } from "../src/core/review/days.ts";
import { updateGoal } from "../src/core/review/goals.ts";
import { goalProgress } from "../src/core/review/progress.ts";
import { loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { insertEntry as insertTopic, setTimetable, updateEntry } from "../src/core/timetable/store.ts";
import type { Depth } from "../src/shared/courses.ts";
import { scheduleFor } from "./helpers/practice-fixture.ts";
import { addGoal, addSubject } from "./helpers/review-fixture.ts";
import { startRenderer } from "./helpers/render.ts";

const today = "2026-12-05";
const clock = () => new Date(2026, 11, 5, 12);
const tomorrow = addDays(today, 1);

function library(t: TestContext) {
  const db = openDbFile(":memory:");
  t.after(() => db.close());
  addSubject(db, "mp");
  addSubject(db, "tr");
  for (const code of ["mp", "tr"]) db.prepare("INSERT OR REPLACE INTO course_plans (subject_code, status) VALUES (?, 'approved')").run(code);
  return db;
}

function place(db: StudyDb, subject: string, key: string, noteId: string, depth: Depth = "Apply", position = 1) {
  db.prepare(`INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, '', '{}', ?, ?)`).run(subject, key, noteId, position, key, depth, noteId.startsWith(subject) ? "done" : "existing", today);
}

function ladder(db: StudyDb, subject: string, key: string, noteId: string | null, top = 1, needs: string[] = []) {
  const id = insertEntry(db, {
    subject, section: "Trails", key, title: key, position: 1, recipe: null, needs, noteId,
    conceptKey: noteId === null ? null : key, kind: noteId === null ? "capstone" : "skill",
  }, clock);
  replaceRungs(db, id, Array.from({ length: top }, (_, i) => ({ number: i + 1, kind: "plain", items: [] })), null, clock);
  return id;
}

function finishLesson(db: StudyDb, noteId: string, subject: string, depth: Depth = "Apply") {
  const lesson = db.prepare(`INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, finished_at, finished_study_day, course, depth)
    VALUES (?, 'hash', ?, ?, '{}', '{}', 'finished', ?, ?, ?, ?)`).run(noteId, today, today, today, today, subject, depth);
  db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'lesson', ?)").run(noteId, today, today, lesson.lastInsertRowid);
}

async function schedule(db: StudyDb, dueDate = tomorrow, subjects = ["mp", "tr"]) {
  const id = addGoal(db, { subjects, dueDate, level: "amazing" });
  const schedules = new PracticeSchedules({ db, clock, planSection: () => assert.fail("The ladders are ready"), onChange: () => {}, fakeWaitMs: 0 });
  assert.deepEqual(await scheduleFor(schedules, db, id, "amazing"), { ok: true });
  await schedules.settle();
  const view = () => schedules.view().schedules.find((s) => s.goalId === id)!;
  const progress = () => goalProgress(db, today, clock).find((g) => g.goalId === id)!;
  assert.equal(view().state, "ready", view().failure ?? "");
  return { id, schedules, view, progress };
}

test("two skills take one lesson, including today's minutes and both ladders' completion", async (t) => {
  const db = library(t);
  place(db, "mp", "draw", "mp-01");
  place(db, "tr", "trace", "mp-01");
  const draw = ladder(db, "mp", "draw", "mp-01");
  const trace = ladder(db, "tr", "trace", "mp-01");
  const { id, schedules, view, progress } = await schedule(db);
  assert.deepEqual(view().days[0]?.topics.map((x) => [x.kind, x.entryId]), [["lesson", draw], ["skill", draw], ["skill", trace]]);
  assert.deepEqual(view().recommended, { good: 35, strong: 35, amazing: 35 });
  assert.deepEqual(view().todayProgress, { minutes: 35, minutesDone: 0 });
  assert.deepEqual([progress().lessonsToTake, progress().practiceToReach], [1, 2]);
  schedules.setMinutes(id, 10);
  assert.equal(view().days[0]?.topics.length, 0, "neither skill may precede the lesson");
  assert.deepEqual(view().wontFit, ["draw: the lesson and rung 1, about 25 minutes", "trace: rung 1, about 10 minutes"]);
  schedules.setMinutes(id, 35);
  assert.equal(view().next?.kind, "lesson");
  finishLesson(db, "mp-01", "tr");
  assert.deepEqual(view().todayProgress, { minutes: 35, minutesDone: 15 });
  assert.equal(view().days[0]?.topics[0]?.done, true);
  assert.equal(view().next?.kind, "practice");
  assert.equal(progress().lessonsToTake, 0);
  schedules.setMinutes(id, null);
  assert.deepEqual(view().days[0]?.topics.map((x) => x.kind), ["skill", "skill"]);
  assert.equal(view().minutesPerDay, 20);
  patchEntry(db, draw, { phase: "mastered" });
  patchEntry(db, trace, { phase: "mastered" });
  assert.equal(progress().practiceToReach, 0);
  updateGoal(db, id, { dueDate: today }, clock);
  assert.deepEqual(schedules.view().archived.map((s) => [s.reached, s.total]), [[2, 2]]);
});

test("a later Apply entry supplies the one lesson before Understand, and partial knowledge leaves it owed", async (t) => {
  const db = library(t);
  place(db, "mp", "read", "mp-01", "Understand");
  place(db, "tr", "draw", "mp-01");
  ladder(db, "mp", "read", "mp-01");
  const draw = ladder(db, "tr", "draw", "mp-01");
  const { view, progress } = await schedule(db);
  const lessons = () => view().days.flatMap((d) => d.topics).filter((x) => x.kind === "lesson");
  assert.deepEqual(lessons().map((l) => [l.noteId, l.lessonDepth, l.entryId]), [["mp-01", "Apply", draw]]);
  assert.deepEqual(view().next, { kind: "lesson", noteId: "mp-01", title: "draw", subject: "tr", entryId: draw });
  markConceptStudied(db, "mp", "read", true, clock);
  const shallow = addGoal(db, { subjects: ["mp"], dueDate: null });
  const own = goalProgress(db, today, clock).find((g) => g.goalId === shallow)!;
  assert.equal(own.lessonsToTake, 0, "the other course alone needs Apply");
  assert.equal(progress().readyToday, own.readyToday);
  assert.equal(progress().dated?.notStarted, 0);
  assert.equal(progress().lessonsToTake, 1);
  assert.equal(lessons()[0]?.done, false);
  finishLesson(db, "mp-01", "tr");
  assert.equal(lessons()[0]?.done, true);
  assert.equal(progress().lessonsToTake, 0);
});

test("a goal and its days count the highest target among just its active courses", async (t) => {
  const db = library(t);
  place(db, "mp", "plot", "mp-01");
  place(db, "tr", "locate", "mp-01");
  const skill = ladder(db, "mp", "plot", "mp-01", 4);
  holdSkill(db, skill, { subject: "tr", key: "locate", section: "Trails", position: 1 }, 2);
  finishLesson(db, "mp-01", "mp");
  patchEntry(db, skill, { phase: "climbing", rung: 3 });
  const higher = await schedule(db);
  const lower = await schedule(db, tomorrow, ["tr"]);
  assert.equal(higher.progress().practiceToReach, 1);
  assert.equal(lower.progress().practiceToReach, 0);
  assert.equal(lower.view().next, null);
  assert.equal(higher.view().days[0]?.topics[0]?.toRung, 4);
  db.exec("UPDATE subjects SET priority = 'off' WHERE code = 'mp'");
  assert.equal(higher.progress().practiceToReach, 0);
  assert.equal(higher.view().next, null);
});

test("the goal counts a shared skill once at the chosen level's rung", async (t) => {
  const db = library(t);
  place(db, "mp", "plot", "mp-01");
  place(db, "tr", "locate", "mp-01");
  const first = ladder(db, "mp", "plot", "mp-01", 4);
  holdSkill(db, first, { subject: "tr", key: "locate", section: "Trails", position: 1 }, 4);
  const { id, schedules, view, progress } = await schedule(db);
  assert.deepEqual(view().entryIds, [first]);
  assert.deepEqual([progress().lessonsToTake, progress().practiceToReach], [1, 1]);
  finishLesson(db, "mp-01", "mp");
  patchEntry(db, first, { phase: "climbing", rung: 3 });
  schedules.setLevel(id, "good");
  assert.equal(progress().practiceToReach, 0, "Good asks for a pass on rung 2");
  schedules.setLevel(id, "strong");
  assert.equal(progress().practiceToReach, 1, "on rung 3 means it still needs a pass");
  updateGoal(db, id, { subjects: ["tr"] }, clock);
  assert.equal(progress().practiceToReach, 1, "the second course's key keeps the shared ladder in scope");
  patchEntry(db, first, { rung: 4 });
  assert.equal(progress().practiceToReach, 0);
  schedules.setLevel(id, "amazing");
  assert.equal(progress().practiceToReach, 1);
});

test("each course's own scope controls the depth and skill a goal still needs, with no schedule", (t) => {
  const db = library(t);
  place(db, "mp", "read", "mp-01", "Understand");
  place(db, "tr", "draw", "mp-01");
  place(db, "tr", "scale", "tr-01", "Apply", 2);
  ladder(db, "tr", "draw", "mp-01");
  ladder(db, "tr", "scale", "tr-01");
  markConceptStudied(db, "mp", "read", true, clock);
  const id = addGoal(db, { dueDate: null });
  const counts = () => {
    const g = goalProgress(db, today, clock)[0]!;
    return [g.undated?.started, g.undated?.notStarted, g.lessonsToTake, g.practiceToReach];
  };
  assert.deepEqual(counts(), [1, 1, 2, 2]);
  updateGoal(db, id, { scopes: { tr: { kind: "part", sections: [], ticked: ["scale"], unticked: [] } } }, clock);
  assert.deepEqual(counts(), [1, 1, 1, 1], "the goal no longer asks for Apply on the shared idea");
  updateGoal(db, id, { scopes: { tr: { kind: "part", sections: [], ticked: ["draw"], unticked: [] } } }, clock);
  assert.deepEqual(counts(), [1, 0, 1, 1], "one remembered idea still needs a Deeper lesson");
});

test("removing a mark puts one lesson before today's saved rungs for both skills", async (t) => {
  const db = library(t);
  place(db, "mp", "draw", "mp-01");
  place(db, "tr", "trace", "mp-01");
  ladder(db, "mp", "draw", "mp-01");
  ladder(db, "tr", "trace", "mp-01");
  markConceptStudied(db, "mp", "draw", true, clock);
  const { view } = await schedule(db);
  assert.equal(view().minutesPerDay, 20);
  markConceptStudied(db, "mp", "draw", false, clock);
  assert.equal(view().minutesPerDay, 35);
  assert.deepEqual(view().days[0]?.topics.map((x) => x.kind), ["lesson", "skill", "skill"]);
});

function timedClass(db: StudyDb, key: string) {
  db.exec("UPDATE subjects SET mode = 'course' WHERE code = 'mp'");
  setTimetable(db, "mp", { own: true });
  const topic = insertTopic(db, "mp", { kind: "topic", title: "Contour lines", date: addDays(today, 6), concepts: [key] });
  setInClass(db, "mp", true, clock);
  return topic;
}

test("a confirmed class holds only its skill and capstone until next week, and Start now refits today", async (t) => {
  const db = library(t);
  place(db, "mp", "contours", "mp-01");
  place(db, "mp", "scales", "mp-02", "Apply", 2);
  const contours = ladder(db, "mp", "contours", "mp-01", 2);
  const scales = ladder(db, "mp", "scales", "mp-02");
  const capstone = ladder(db, "mp", "hike", null, 1, ["contours", "scales"]);
  const topic = timedClass(db, "contours");
  const { view, id, schedules, progress } = await schedule(db, addDays(today, 9));
  const coverDay = addDays(today, 7);
  assert.deepEqual(view().waitingForClass, [{ entryId: contours, title: "contours", topic: { subject: "mp", title: "Contour lines", id: topic, day: coverDay } }]);
  assert.equal(view().minutesPerDay, 20, "30 minutes after the wait, across a full day and the light eve");
  assert.equal(view().next?.entryId, scales);
  assert.equal(progress().practiceToReach, 2, "the capstone is not another skill");
  assert.deepEqual(view().days.filter((d) => d.topics.length).map((d) => [d.day, d.topics.map((x) => x.entryId)]), [
    [today, [scales]], [coverDay, [contours]], [addDays(today, 8), [capstone]],
  ]);
  schedules.setMinutes(id, 10);
  assert.deepEqual(view().wontFit, ["contours: rung 2, about 10 minutes", "hike: rung 1, about 10 minutes"]);
  patchEntry(db, scales, { phase: "mastered" });
  assert.equal(view().next, null, "the schedule cannot offer the waiting skill or capstone early");
  updateEntry(db, topic, { startNow: true });
  keepClassPace(db, "mp", clock);
  assert.deepEqual(view().waitingForClass, []);
  assert.equal(view().days[0]?.topics[0]?.entryId, contours);
  assert.equal(view().next?.kind, "practice");
  assert.deepEqual(view().wontFit, []);
});

test("a class topic reached on the goal date cannot fit even with more minutes, and the schedule names the wait", async (t) => {
  const db = library(t);
  place(db, "mp", "contours", "mp-01");
  const contours = ladder(db, "mp", "contours", "mp-01");
  timedClass(db, "contours");
  const { id, schedules, view } = await schedule(db, addDays(today, 7));
  assert.deepEqual(view().unreachable, ["good", "strong", "amazing"]);
  assert.deepEqual(view().entryIds, [contours]);
  assert.deepEqual(view().days.flatMap((d) => d.topics), []);
  assert.equal(view().next, null);
  schedules.setMinutes(id, 120);
  assert.deepEqual(view().wontFit, ["contours: rung 1, about 10 minutes"]);
  const renderer = await startRenderer();
  t.after(() => renderer.close());
  const { SchedulesPage } = await renderer.load<{ SchedulesPage: ComponentType<Record<string, unknown>> }>("src/renderer/practice/Schedules.tsx");
  const { ScheduleDeck } = await renderer.load<{ ScheduleDeck: ComponentType<Record<string, unknown>> }>("src/renderer/practice/ScheduleDeck.tsx");
  const page = () => renderer.html(createElement(SchedulesPage, { view: schedules.view(), openOn: id, startMaking: false }));
  const card = () => renderer.html(createElement(ScheduleDeck, { view: schedules.view() }));
  const html = page();
  const failed = renderer.html(createElement(SchedulesPage, {
    view: { ...schedules.view(), schedules: [{ ...view(), state: "failed", failure: "Planning stopped.", stale: true }] },
    openOn: id,
    startMaking: false,
    standing: () => ({ mark: null, blocked: false }),
  }));
  assert.equal(failed.match(/>Plan again</g)?.length, 1);
  assert.match(failed, /banner is-trouble/);
  assert.match(renderer.html(createElement(ScheduleDeck, { view: { ...schedules.view(), shownGoalId: id, schedules: [{ ...view(), state: "failed" }] } })), /sched-card-plan is-failed/);
  const { ScheduleArchive } = await renderer.load<typeof import("../src/renderer/practice/Schedules.tsx")>("src/renderer/practice/Schedules.tsx");
  assert.match(renderer.html(createElement(ScheduleArchive, { view: schedules.view() })), /page-message-title">No schedule has ended yet/);
  assert.match(html, /aria-label="Joins New on [^"]*once your class has covered “Contour lines”\."/);
  assert.match(html, /<button[^>]*aria-label="Start this topic now, before your class covers it\."/);
  assert.match(html, /does not fit before/i);
  assert.doesNotMatch(html, /it all fits|24 h a day|>Start</);
  assert.match(card(), /Some work cannot fit before/);
  setTimetable(db, "mp", { shift: -1 });
  assert.deepEqual(view().unreachable, []);
  assert.equal(view().days.at(-1)?.topics[0]?.entryId, contours);
  assert.equal(view().recommended?.amazing, 20, "only the light eve is available");
  assert.match(page(), /the day before, kept light[\s\S]*Joins New on .*once your class has covered “Contour lines”/);
  assert.match(card(), /Nothing is planned for today/);
  setTimetable(db, "mp", { own: false });
  assert.equal(view().next?.entryId, contours, "unconfirmed dates do not set the pace");
});

test("a class does not delay another course's lesson on the same note, even when they share progress", async (t) => {
  const db = library(t);
  place(db, "mp", "contours", "mp-01");
  place(db, "tr", "route", "mp-01");
  const contours = ladder(db, "mp", "contours", "mp-01");
  const route = ladder(db, "tr", "route", "mp-01");
  timedClass(db, "contours");
  const { view, id } = await schedule(db);
  assert.deepEqual(view().days[0]?.topics.map((x) => [x.kind, x.entryId]), [["lesson", route], ["skill", route]]);
  assert.deepEqual(view().wontFit, ["contours: rung 1, about 10 minutes"]);
  assert.equal(view().minutesPerDay, 25);
  holdSkill(db, contours, { subject: "tr", key: "route", section: "Trails", position: 1 }, 1);
  assert.deepEqual(view().entryIds, [contours]);
  assert.deepEqual(view().waitingForClass, []);
  assert.deepEqual(view().wontFit, []);
  const next = view().next;
  assert.ok(next?.kind === "lesson" && next.subject === "tr");
  updateGoal(db, id, { subjects: ["mp"] }, clock);
  assert.equal(view().next, null, "the class alone waits for its topic");
  finishLesson(db, "mp-01", "tr");
  assert.equal(view().next?.kind, "practice", "an actual lesson meets the shared requirement");
});

test("10 and 15 placements sharing 5 ideas give 20 lessons and Review records, and 25 distinct skills", async (t) => {
  const db = library(t);
  for (const [code, count] of [["mp", 10], ["tr", 15]] as const) {
    for (let i = 1; i <= count; i++) {
      const key = `${code}-idea-${i}`;
      const noteId = `${i <= 5 ? "mp" : code}-${String(i).padStart(2, "0")}`;
      place(db, code, key, noteId, "Apply", i);
      ladder(db, code, key, noteId);
    }
    assert.equal(conceptRows(db, code).length, count);
  }
  const notes = new Set(conceptRows(db).map((p) => p.noteId));
  assert.equal(notes.size, 20);
  const { view, progress } = await schedule(db);
  assert.equal(progress().dated?.notStarted, 20);
  assert.equal(progress().lessonsToTake, 20);
  assert.equal(progress().practiceToReach, 25);
  const lessons = view().days.flatMap((d) => d.topics).filter((x) => x.kind === "lesson");
  assert.equal(lessons.length, 20);
  assert.deepEqual(new Set(lessons.map((x) => x.noteId)), notes);
  assert.equal(view().minutesPerDay, 20 * 15 + 25 * 10);
  for (const id of notes) finishLesson(db, id, id.slice(0, 2));
  assert.equal(progress().lessonsToTake, 0);
  const { ready, needReviews, notStarted } = progress().dated!;
  assert.equal(ready + needReviews + notStarted, 20);
  assert.equal(view().todayProgress?.minutesDone, 20 * 15);
  assert.deepEqual(new Set(schedulesOf(loadScheduleContext(db, today, clock)).keys()), notes);
});

test("days with nothing planned that follow one another share one row; today and the day before the goal keep their own", async (t) => {
  const renderer = await startRenderer();
  t.after(() => renderer.close());
  const { dayRuns } = await renderer.load<typeof import("../src/renderer/practice/Schedules.tsx")>("src/renderer/practice/Schedules.tsx");
  // "x" is a day with work, "-" a day with nothing planned; the first day is today.
  const runs = (days: string) => dayRuns([...days].map((d, i) => ({ day: addDays(today, i), topics: d === "x" ? [{} as never] : [] })), today);
  assert.deepEqual(runs("xx----x"), [[0, 0], [1, 1], [2, 5], [6, 6]]);
  assert.deepEqual(runs("x---"), [[0, 0], [1, 2], [3, 3]]);
  assert.deepEqual(runs("----"), [[0, 0], [1, 2], [3, 3]]);
  assert.deepEqual(runs("x-x-x"), [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]]);
  assert.deepEqual(runs("-"), [[0, 0]]);
  assert.deepEqual(runs(""), []);
});

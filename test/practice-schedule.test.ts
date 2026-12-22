// Practice schedules (M29.7) and sections studied before (M27): fitting a plan into days, the scheduler's checks, the schedule service
// from the goal to its days, and the marks. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { JOBS, JOB_INFO, SETTINGS_JOBS, groupOfJob } from "../src/core/calls/jobs.ts";
import { markStudied, studiedMarks, studiedStartRung } from "../src/core/librarian/studied.ts";
import { placeEntry } from "../src/core/practice/start.ts";
import { scheduleProblems, type ScheduleAnswer, type SchedulerEntry } from "../src/core/practice/schedule-call.ts";
import { capacityOf, fewestMinutes, fitDays, minutesDone, place, studyDaysBefore, topicsOf, unitsOf, wontFitLines, type FitEntry } from "../src/core/practice/schedule-fit.ts";
import type { ScheduleTopic } from "../src/shared/practice-schedule.ts";
import { replayEntry } from "../src/core/practice/replay.ts";
import { PracticeSchedules } from "../src/core/practice/schedules.ts";
import { entriesOf, replaceRungs, rungsOf } from "../src/core/practice/store.ts";
import { addGoal, removeGoal } from "../src/core/review/goals.ts";
import { readGoals } from "../src/core/review/inputs.ts";
import { approvePlan, goodSchedule, practiceRig, startConcept, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";

// ---- Fitting a plan into days ------------------------------------------------------------------------------------------------

const fitEntry = (over: Partial<FitEntry> = {}): FitEntry => ({
  entryId: 1,
  kind: "skill",
  title: "Discounting",
  subjectName: "Finance",
  section: "Part 1",
  why: "The exam leans on it.",
  rungCount: 4,
  at: 1,
  target: 4,
  rungMinutes: 10,
  lesson: null,
  ...over,
});

test("the study days run from today to the day before the goal, and the eve holds half the minutes", () => {
  assert.deepEqual(studyDaysBefore("2026-12-06", "2026-12-10"), ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09"]);
  assert.deepEqual(studyDaysBefore("2026-12-10", "2026-12-10"), []);
  assert.deepEqual(studyDaysBefore("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  assert.equal(capacityOf(3, 4, 60), 30, "the day before the goal");
  assert.equal(capacityOf(0, 4, 60), 60);
  assert.equal(capacityOf(0, 1, 60), 60, "the only day left is a whole day");
});

test("today's bar counts minutes: a topic done whole, a skill partway through today's rungs by its share, a lesson only once taken", () => {
  const topic = (over: Partial<ScheduleTopic>): ScheduleTopic => ({ kind: "skill", entryId: 1, noteId: null, title: "Discounting", subjectName: "Finance", section: "Part 1", fromRung: 1, toRung: 1, rungCount: 4, minutes: 10, done: false, why: "", ...over });
  const today = [
    topic({ kind: "lesson", entryId: 1, noteId: "x-01", fromRung: 0, toRung: 0, minutes: 15 }),
    topic({ entryId: 2, fromRung: 2, toRung: 4, minutes: 30 }),
    topic({ entryId: 3, minutes: 10, done: true }),
  ];
  const byId = new Map([
    [1, fitEntry({ entryId: 1, lesson: { noteId: "x-01", subject: "fn", depth: "Apply", minutes: 15 } })],
    [2, fitEntry({ entryId: 2, at: 3 })],
    [3, fitEntry({ entryId: 3, at: 2 })],
  ]);
  assert.equal(minutesDone(today, byId), 10 + 10, "rung 2 of today's rungs 2 to 4 passed: a third of 30 minutes, and the 10 done");
  byId.set(2, fitEntry({ entryId: 2, at: 1 }));
  assert.equal(minutesDone(today, byId), 10, "an entry below today's first rung has passed none of them");
});

test("units are the lesson and the rungs still to pass, up to the target", () => {
  const units = unitsOf([fitEntry({ at: 2, target: 3, lesson: { noteId: "x-01", subject: "fn", depth: "Apply", minutes: 15 } }), fitEntry({ entryId: 2, at: 5, target: 4 }), fitEntry({ entryId: 3, target: 0 })]);
  assert.deepEqual(
    units.map((u) => [u.entry.entryId, u.rung, u.minutes]),
    [
      [1, 0, 15],
      [1, 2, 10],
      [1, 3, 10],
    ],
    "a mastered entry and an entry left out at this level add nothing",
  );
});

test("units go onto the days in order; one longer than a day does not fit, nor do its entry's later rungs; what fits nowhere is left", () => {
  const units = unitsOf([fitEntry({ rungCount: 6, target: 6, rungMinutes: 25 })]);
  const { days, left } = place(units, 3, 50);
  assert.deepEqual(
    days.map((d) => d.map((u) => u.rung)),
    [[1, 2], [3, 4], [5]],
    "the eve holds 25 minutes, one rung",
  );
  assert.deepEqual(left.map((u) => u.rung), [6]);
  const long = place(unitsOf([fitEntry({ rungCount: 2, target: 2, lesson: { noteId: "x", subject: "fn", depth: "Apply", minutes: 45 } }), fitEntry({ entryId: 2, title: "Bonds", rungCount: 1, target: 1 })]), 2, 30);
  assert.deepEqual(long.left.map((u) => [u.entry.entryId, u.rung]), [[1, 0], [1, 1], [1, 2]], "a 45-minute lesson on a 30-minute day is left, and so are the rungs after it");
  assert.deepEqual(long.days[0]?.map((u) => [u.entry.entryId, u.rung]), [[2, 1]], "the next entry still goes on the first day");
  const over = place(unitsOf([fitEntry({ rungMinutes: 30 })]), 2, 30);
  assert.deepEqual(over.left.map((u) => u.rung), [2, 3, 4], "the eve holds 15 minutes, less than a rung");
  assert.deepEqual(wontFitLines(over.left), ["Discounting: rungs 2 to 4, about 90 minutes"]);
  assert.deepEqual(wontFitLines(unitsOf([fitEntry({ rungCount: 1, target: 1, lesson: { noteId: "x", subject: "fn", depth: "Apply", minutes: 15 } })])), ["Discounting: the lesson and rung 1, about 25 minutes"]);
});

test("only the deepest needed estimate counts, even when the lesson and its skills fall on different days", () => {
  const entries = [
    fitEntry({ target: 1, lesson: { noteId: "fn-01", subject: "fn", depth: "Understand", minutes: 15 } }),
    fitEntry({ entryId: 2, target: 1, lesson: { noteId: "fn-01", subject: "mt", depth: "Apply", minutes: 25 } }),
  ];
  const units = unitsOf(entries);
  assert.deepEqual(units.map((u) => [u.entry.entryId, u.rung, u.minutes]), [[2, 0, 25], [1, 1, 10], [2, 1, 10]]);
  assert.equal(fewestMinutes(units, 1), 45);
  const days = studyDaysBefore("2026-12-06", "2026-12-09");
  const first = fitDays(entries, days, 25, null);
  assert.deepEqual(first.days.map((d) => d.minutes), [25, 20, 0]);
  const kept = first.days[0]!.topics;
  assert.deepEqual(fitDays(entries, days, 25, kept), first);
  const after = fitDays(entries.map((e) => ({ ...e, lesson: null })), days, 25, kept);
  assert.equal(after.days[0]?.topics[0]?.done, true);
  assert.deepEqual(after.days[1]?.topics.map((x) => x.entryId), [1, 2]);
});

test("two skills in one course share the longer lesson estimate at equal depths", () => {
  const shared = { noteId: "fn-01", subject: "fn", depth: "Apply" as const };
  const units = unitsOf([
    fitEntry({ entryId: 1, target: 1, lesson: { ...shared, minutes: 10 } }),
    fitEntry({ entryId: 2, target: 1, lesson: { ...shared, minutes: 20 } }),
  ]);
  assert.deepEqual(units.map((u) => [u.entry.entryId, u.rung, u.minutes]), [[1, 0, 20], [1, 1, 10], [2, 1, 10]]);
});

test("a day's topics join the rungs of one entry, and the fewest minutes fit everything", () => {
  const units = unitsOf([fitEntry({ lesson: { noteId: "x-01", subject: "fn", depth: "Apply", minutes: 15 } }), fitEntry({ entryId: 2, title: "Bonds", rungCount: 2, target: 2 })]);
  const topics = topicsOf(units);
  assert.deepEqual(
    topics.map((t) => [t.kind, t.entryId, t.fromRung, t.toRung, t.minutes]),
    [
      ["lesson", 1, 0, 0, 15],
      ["skill", 1, 1, 4, 40],
      ["skill", 2, 1, 2, 20],
    ],
  );
  // 75 minutes over 4 days, the eve at half: 75 / 3.5 is about 21, so 25 is tried first, and it fits.
  assert.equal(fewestMinutes(units, 4), 25);
  assert.equal(place(units, 4, 25).left.length, 0);
  assert.ok(place(units, 4, 20).left.length > 0);
  assert.equal(fewestMinutes([], 4), 0);
  assert.equal(fewestMinutes(units, 0), null, "no days left");
});

test("today's kept list stays as it was shown, each topic marked done from where the user stands", () => {
  const entries = [fitEntry({ target: 2 }), fitEntry({ entryId: 2, title: "Bonds", target: 2 })];
  const days = ["2026-12-06", "2026-12-07"];
  const first = fitDays(entries, days, 20, null);
  const kept = first.days[0]?.topics ?? [];
  assert.deepEqual(kept.map((t) => [t.entryId, t.toRung]), [[1, 2]]);
  // The user passed rung 1 and rung 2 of the first entry, and the plan gives the eve more of the second.
  const now = fitDays([fitEntry({ target: 2, at: 3 }), fitEntry({ entryId: 2, title: "Bonds", target: 2 })], days, 20, kept);
  assert.deepEqual(now.days[0]?.topics.map((t) => [t.entryId, t.done]), [[1, true]]);
  assert.deepEqual(now.days[1]?.topics.map((t) => [t.entryId, t.fromRung, t.toRung]), [[2, 1, 1]], "the eve holds 10 minutes; rung 2 does not fit");
  assert.equal(now.left.length, 1);
});

// ---- The scheduler's checks -----------------------------------------------------------------------------------------------

const schedulerEntry = (over: Partial<SchedulerEntry> = {}): SchedulerEntry => ({
  entryId: 1,
  kind: "skill",
  subjectName: "Finance",
  section: "Part 4",
  title: "WACC",
  idea: "",
  needs: [],
  studiedBefore: false,
  lesson: null,
  phase: "new",
  rung: 1,
  rungs: [1, 2, 3].map((number) => ({ number, kind: "plain", items: 1, where: "in the app", first: "" })),
  passes: 0,
  misses: 0,
  ...over,
});

const topic = (entry: number, good: number, strong: number, amazing: number, lessonMinutes: number | null = null): ScheduleAnswer["topics"][number] => ({ entry, lessonMinutes, rungMinutes: 10, good, strong, amazing, why: "It matters." });

test("the scheduler's answer must list each entry once, within its ladder, never going down, with a lesson's minutes", () => {
  const entries = [schedulerEntry(), schedulerEntry({ entryId: 2, title: "APV", lesson: { noteId: "fn-02", depth: "Apply", deeper: false } })];
  assert.deepEqual(scheduleProblems({ summary: "A plan.", topics: [topic(1, 1, 2, 3), topic(2, 1, 2, 3, 15)] }, entries), []);
  const problems = scheduleProblems({ summary: "A plan.", topics: [topic(1, 2, 1, 4), topic(1, 1, 1, 1), topic(9, 1, 1, 1)] }, entries).join("\n");
  assert.match(problems, /E1 amazing: rung 4 is above/);
  assert.match(problems, /must not go down/);
  assert.match(problems, /E1 is listed twice/);
  assert.match(problems, /E9 is not one of the entries/);
  assert.match(problems, /E2 \(APV\) is missing/);
  assert.match(scheduleProblems({ summary: "A plan.", topics: [topic(1, 1, 2, 3), topic(2, 1, 2, 3)] }, entries).join("\n"), /E2 is marked "lesson first"/);
  assert.match(scheduleProblems({ summary: "A plan.", topics: [topic(1, 0, 2, 3)] }, [schedulerEntry({ classDay: "2027-01-10" })]).join("\n"), /a rung at every level/);
});

test("a capstone comes after the skills it needs, and only at a level that masters them", () => {
  const capstone = schedulerEntry({ entryId: 3, kind: "capstone", title: "Valuing a firm", needs: [{ key: "wacc", title: "WACC", entryId: 1, mastered: false }, { key: "fcf", title: "Free cash flow", entryId: null, mastered: true }] });
  const entries = [schedulerEntry(), capstone];
  assert.deepEqual(scheduleProblems({ summary: "A plan.", topics: [topic(1, 1, 3, 3), topic(3, 0, 1, 2)] }, entries), []);
  const before = scheduleProblems({ summary: "A plan.", topics: [topic(3, 0, 0, 2), topic(1, 1, 3, 3)] }, entries).join("\n");
  assert.match(before, /E3 comes before E1/);
  const early = scheduleProblems({ summary: "A plan.", topics: [topic(1, 1, 2, 3), topic(3, 0, 1, 2)] }, entries).join("\n");
  assert.match(early, /E1 goes to rung 2 of 3 at strong/);
  const outside = schedulerEntry({ entryId: 3, kind: "capstone", needs: [{ key: "apv", title: "APV", entryId: null, mastered: false }] });
  assert.match(scheduleProblems({ summary: "A plan.", topics: [topic(1, 1, 2, 3), topic(3, 0, 0, 1)] }, [schedulerEntry(), outside]).join("\n"), /needs "APV", which is not mastered and not in this schedule/);
});

test("the practice scheduler is its own job, on Opus 5.5 at high effort, in Settings' Practice group", () => {
  assert.deepEqual({ model: JOBS.practice_scheduler.model, effort: JOBS.practice_scheduler.effort }, { model: "claude-opus-5-5", effort: "high" });
  assert.ok((SETTINGS_JOBS as readonly string[]).includes("practice_scheduler"));
  assert.equal(groupOfJob("practice_scheduler"), "practice");
  assert.equal(JOB_INFO.practice_scheduler.label, "Practice schedules");
});

// ---- The schedule service --------------------------------------------------------------------------------------------------

interface ScheduleRig {
  rig: PracticeRig;
  schedules: PracticeSchedules;
  goalId: number;
  changes: { count: number };
}

const DUE = "2026-11-28";

/** An approved course "cd" with no ladders yet, a dated exam goal over it, and the schedule service. */
async function scheduleRig(behaviour: Behaviour = {}): Promise<ScheduleRig> {
  const rig = await practiceRig(behaviour);
  await approvePlan(rig);
  const changes = { count: 0 };
  const schedules = newSchedules(rig, changes);
  const goalId = addGoal(rig.f.study.db, { name: "Final exam", description: "Covers searching.", dueDate: DUE, level: "strong", putFirst: false, kind: "exam", subjects: ["cd"] }, () => rig.f.now.value);
  return { rig, schedules, goalId, changes };
}

/** The schedule service; `random` fixes the colour a new schedule is given (0 picks the first colour still free). */
function newSchedules(rig: PracticeRig, changes = { count: 0 }, random?: () => number): PracticeSchedules {
  return new PracticeSchedules({
    db: rig.f.study.db,
    clock: () => rig.f.now.value,
    call: { query: rig.model, tempRoot: rig.f.study.dir },
    planSection: (subject, section) => rig.planner.planSection(subject, section, "missing"),
    onChange: () => void (changes.count += 1),
    ...(random === undefined ? {} : { random }),
  });
}

/** Waits for the sections' ladders, tells the service (as the planner's change message does), and waits for the scheduler. */
async function settled(s: ScheduleRig): Promise<void> {
  await s.rig.planner.idle();
  s.schedules.laddersChanged();
  await s.schedules.settle();
}

/** Makes the goal's schedule at Good and waits until it is planned. */
async function planned(s: ScheduleRig): Promise<void> {
  assert.deepEqual(s.schedules.make(s.goalId, "good"), { ok: true });
  await settled(s);
}

const mine = (s: ScheduleRig) => {
  const view = s.schedules.view().schedules.find((x) => x.goalId === s.goalId);
  assert.ok(view !== undefined);
  return view;
};

test("making a schedule plans the goal's missing ladders first, then calls the scheduler, and fits today and each day to the goal", async () => {
  const s = await scheduleRig();
  try {
    const before = s.schedules.view();
    assert.deepEqual(before.goalsWithout.map((g) => [g.name, g.dueDate, g.daysLeft]), [["Final exam", DUE, 4]]);
    assert.deepEqual(s.schedules.make(s.goalId, "good"), { ok: true });
    const waiting = mine(s);
    assert.equal(waiting.state, "ladders");
    assert.deepEqual(waiting.entryIds, [], "no plan yet, so no row carries the schedule's bar");
    assert.deepEqual([...waiting.waitingSections].sort(), ["Basics", "Patterns"]);
    assert.equal(s.schedules.view().shownGoalId, s.goalId, "a new schedule is the one shown");
    assert.equal(readGoals(s.rig.f.study.db).find((g) => g.id === s.goalId)?.level, "good", "the level chosen is the goal's level");
    await settled(s);
    assert.deepEqual(s.rig.calls.filter((c) => c.startsWith("step2")).sort(), ["step2:Basics", "step2:Patterns"]);
    assert.equal(s.rig.calls.filter((c) => c === "schedule").length, 1);
    const view = mine(s);
    assert.equal(view.state, "ready");
    assert.equal(view.failure, null);
    assert.equal(view.days.length, 4);
    assert.equal(view.days[0]?.day, s.schedules.view().today);
    const rec = view.recommended;
    assert.ok(rec !== null && rec.good <= rec.strong && rec.strong <= rec.amazing, "a higher level asks for at least as many minutes");
    assert.equal(view.minutesPerDay, rec.good);
    assert.equal(view.minutesChanged, false);
    assert.deepEqual(view.wontFit, []);
    assert.deepEqual(view.leftOut, []);
    assert.equal(view.stale, false);
    // Every entry the plan covers carries the schedule's bar on Practice: the goal's skills and capstones.
    assert.deepEqual(
      [...view.entryIds].sort((x, y) => x - y),
      (s.rig.f.study.db.prepare("SELECT id FROM practice_entries WHERE kind IN ('skill', 'capstone') ORDER BY id").all() as { id: number }[]).map((r) => r.id),
    );
    assert.ok(view.todayProgress !== null && view.todayProgress.minutesDone === 0 && view.todayProgress.minutes === view.days[0]?.minutes, "today's bar starts empty, out of today's minutes");
    // Neither skill's concept is started, so the first thing to do is a lesson.
    assert.equal(view.next?.kind, "lesson");
    assert.equal(view.days[0]?.topics[0]?.kind, "lesson");
    assert.deepEqual(s.schedules.view().goalsWithout, [], "a goal has at most one schedule");
    const prompt = s.rig.model.seen.at(-1)?.prompt ?? "";
    assert.match(prompt, /Plan the practice for the goal "Final exam" \(Exam\), on 2026-11-28\./);
    assert.match(prompt, /What the learner says about it: Covers searching\./);
    assert.match(prompt, /Study days left before the goal: 4/);
    assert.match(prompt, /lesson first: its concept is not started/);
  } finally {
    s.rig.dispose();
  }
});

test("a course learned in class has no lesson steps in its schedule: the scheduler is not told 'lesson first', and the first step is practice", async () => {
  const s = await scheduleRig();
  try {
    s.rig.f.study.db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd'").run();
    await planned(s);
    const view = mine(s);
    assert.equal(view.state, "ready");
    assert.equal(view.next?.kind, "practice");
    assert.equal(view.days.flatMap((d) => d.topics).some((t) => t.kind === "lesson"), false);
    assert.doesNotMatch(s.rig.model.seen.at(-1)?.prompt ?? "", /lesson first: its concept is not started/);
  } finally {
    s.rig.dispose();
  }
});

test("a course taught by the app from the user's pages keeps its lesson steps", async () => {
  const s = await scheduleRig();
  try {
    s.rig.f.study.db.prepare("UPDATE subjects SET mode = 'course', in_class = 0 WHERE code = 'cd'").run();
    await planned(s);
    assert.equal(mine(s).next?.kind, "lesson");
    assert.match(s.rig.model.seen.at(-1)?.prompt ?? "", /lesson first: its concept is not started/);
  } finally {
    s.rig.dispose();
  }
});

test("a lesson taken moves the next step on to the skill's rungs, and today's list keeps its topics, marked done", async () => {
  const s = await scheduleRig();
  try {
    await planned(s);
    const first = mine(s);
    const lesson = first.days[0]?.topics[0];
    assert.ok(lesson !== undefined && lesson.kind === "lesson" && lesson.noteId !== null);
    startConcept(s.rig, lesson.noteId);
    const after = mine(s);
    assert.equal(after.days[0]?.topics[0]?.done, true);
    assert.deepEqual(after.days[0]?.topics.map((t) => t.entryId), first.days[0]?.topics.map((t) => t.entryId), "today's list did not shift");
    const next = after.next;
    assert.ok(next !== null);
    if (after.todayDone) assert.equal(after.days[0]?.topics.every((t) => t.done), true);
    assert.ok(after.days.slice(1).flatMap((d) => d.topics).every((t) => !(t.kind === "lesson" && t.entryId === lesson.entryId)), "the lesson is not planned again");
  } finally {
    s.rig.dispose();
  }
});

test("the level and the minutes a day: the user's own number fits the days again and says what does not fit", async () => {
  const s = await scheduleRig();
  try {
    await planned(s);
    assert.deepEqual(s.schedules.setLevel(s.goalId, "amazing"), { ok: true });
    assert.equal(readGoals(s.rig.f.study.db).find((g) => g.id === s.goalId)?.level, "amazing");
    const amazing = mine(s);
    assert.equal(amazing.minutesPerDay, amazing.recommended?.amazing);
    assert.equal(s.schedules.setMinutes(s.goalId, 0).ok, false);
    assert.equal(s.schedules.setMinutes(s.goalId, 2.5).ok, false);
    assert.equal(s.schedules.setMinutes(s.goalId, 1441).ok, false);
    assert.deepEqual(s.schedules.setMinutes(s.goalId, 5), { ok: true });
    const tight = mine(s);
    assert.equal(tight.minutesPerDay, 5);
    assert.equal(tight.minutesChanged, true);
    assert.ok(tight.wontFit.length > 0, "two lessons and four rungs do not fit in four days at 5 minutes");
    assert.deepEqual(s.schedules.setMinutes(s.goalId, null), { ok: true });
    assert.deepEqual(mine(s).wontFit, []);
    // A level changed on the Goals page fits today's list again too.
    s.rig.f.study.db.prepare("UPDATE goals SET level = 'good' WHERE id = ?").run(s.goalId);
    const good = mine(s);
    assert.equal(good.level, "good");
    assert.equal(good.minutesPerDay, good.recommended?.good);
  } finally {
    s.rig.dispose();
  }
});

test("a failed call says why on the schedule, and Plan again plans it", async () => {
  let fail = true;
  const s = await scheduleRig({ schedule: (_n, prompt) => (fail ? "error" : goodSchedule(prompt)) });
  try {
    await planned(s);
    const failed = mine(s);
    assert.equal(failed.state, "failed");
    assert.match(failed.failure ?? "", /did not work out \(something odd\)/);
    assert.equal(failed.days.length, 0);
    fail = false;
    assert.deepEqual(s.schedules.planAgain(s.goalId), { ok: true });
    await settled(s);
    assert.equal(mine(s).state, "ready");
  } finally {
    s.rig.dispose();
  }
});

test("a schedule shows as stale once a ladder of its goal changes", async () => {
  const s = await scheduleRig();
  try {
    await planned(s);
    const entry = entriesOf(s.rig.f.study.db, "cd").find((e) => rungsOf(s.rig.f.study.db, e.id).length > 1);
    assert.ok(entry !== undefined);
    s.rig.f.study.db.prepare("DELETE FROM practice_rungs WHERE entry_id = ? AND number = (SELECT MAX(number) FROM practice_rungs WHERE entry_id = ?)").run(entry.id, entry.id);
    assert.equal(mine(s).stale, true);
  } finally {
    s.rig.dispose();
  }
});

test("a schedule is refused for a goal with no date, and a goal has one schedule; one schedule is shown at a time", async () => {
  const s = await scheduleRig();
  try {
    const db = s.rig.f.study.db;
    const undated = addGoal(db, { name: "Someday", description: "", dueDate: null, level: "good", putFirst: false, subjects: ["cd"] }, () => s.rig.f.now.value);
    const refused = s.schedules.make(undated, "good");
    assert.equal(refused.ok, false);
    assert.match(refused.ok ? "" : refused.reason, /has no date/);
    assert.ok(!s.schedules.view().goalsWithout.some((g) => g.id === undated), "an undated goal is not offered");
    const other = addGoal(db, { name: "Quiz", description: "", dueDate: "2026-11-27", level: "good", putFirst: false, kind: "exam", subjects: ["cd"] }, () => s.rig.f.now.value);
    await planned(s);
    assert.match(String((s.schedules.make(s.goalId, "good") as { reason?: string }).reason), /already has a schedule/);
    assert.deepEqual(s.schedules.make(other, "strong"), { ok: true });
    await settled(s);
    assert.equal(s.schedules.view().shownGoalId, other);
    assert.deepEqual(s.schedules.show(s.goalId), { ok: true });
    assert.equal(s.schedules.view().shownGoalId, s.goalId);
    assert.deepEqual(s.schedules.view().schedules.filter((x) => x.shown).map((x) => x.goalId), [s.goalId]);
    assert.deepEqual(s.schedules.show(null), { ok: true });
    assert.equal(s.schedules.view().shownGoalId, null);
  } finally {
    s.rig.dispose();
  }
});

test("a schedule being planned when the app closed shows as stopped at the next start; removing the goal removes its schedule", async () => {
  const s = await scheduleRig();
  try {
    const db = s.rig.f.study.db;
    assert.deepEqual(s.schedules.make(s.goalId, "good"), { ok: true });
    await s.rig.planner.idle();
    const next = newSchedules(s.rig);
    next.start();
    const stopped = next.view().schedules[0];
    assert.equal(stopped?.state, "failed");
    assert.match(stopped?.failure ?? "", /closed while this schedule was being planned/);
    removeGoal(db, s.goalId);
    assert.deepEqual(next.view().schedules, []);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM practice_schedule_days").get() as { n: number }).n, 0);
  } finally {
    s.rig.dispose();
  }
});

test("a new schedule gets a colour no current schedule has, the user can change it, and on the goal's day it moves to the archive", async () => {
  const s = await scheduleRig();
  try {
    const db = s.rig.f.study.db;
    s.schedules = newSchedules(s.rig, s.changes, () => 0);
    const quiz = addGoal(db, { name: "Quiz", description: "", dueDate: "2026-11-27", level: "good", putFirst: false, kind: "exam", subjects: ["cd"] }, () => s.rig.f.now.value);
    await planned(s);
    assert.equal(mine(s).color, "blue", "the first colour, all six being free");
    assert.deepEqual(s.schedules.make(quiz, "good"), { ok: true });
    await settled(s);
    const colourOf = (goalId: number) => s.schedules.view().schedules.find((x) => x.goalId === goalId)?.color;
    assert.equal(colourOf(quiz), "purple", "blue is taken, so the first free colour");

    assert.deepEqual(s.schedules.setColor(s.goalId, "gold"), { ok: true });
    assert.equal(mine(s).color, "gold");
    assert.equal(s.schedules.setColor(s.goalId, "black" as "gold").ok, false, "only the six colours");
    db.prepare("UPDATE practice_schedules SET color = 'mauve' WHERE goal_id = ?").run(s.goalId);
    assert.equal(mine(s).color, "blue", "a colour the app does not know shows as blue");

    // The quiz's day comes: its schedule leaves the cards for the archive, and cannot be shown on the lists.
    assert.equal(s.schedules.view().shownGoalId, quiz, "the newest schedule is the one shown");
    s.rig.f.now.value = new Date(2026, 10, 27, 12);
    const view = s.schedules.view();
    assert.deepEqual(view.schedules.map((x) => x.goalId), [s.goalId]);
    assert.equal(view.shownGoalId, null, "an archived schedule is not shown");
    assert.equal(view.archived.length, 1);
    const archived = view.archived[0];
    assert.ok(archived !== undefined);
    assert.deepEqual([archived.goalName, archived.dueDate, archived.color, archived.level, archived.reached], ["Quiz", "2026-11-27", "purple", "good", 0]);
    assert.ok(archived.total > 0, "the skills the level asked a rung of");
    assert.match(String((s.schedules.show(quiz) as { reason?: string }).reason), /in the archive/);
    assert.deepEqual(s.schedules.remove(quiz), { ok: true });
    assert.deepEqual(s.schedules.view().archived, []);
  } finally {
    s.rig.dispose();
  }
});

// ---- Sections studied before (M27) -----------------------------------------------------------------------------------------

test("a skill studied before starts at the middle rung", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(studiedStartRung), [1, 1, 2, 2, 3]);
});

test("marking a section studied before starts its concepts with no lesson; the scheduler sees it; unmarking takes the starts back", async () => {
  const s = await scheduleRig();
  try {
    const db = s.rig.f.study.db;
    const effect = markStudied(db, "cd", "Basics", true, "planner", "An earlier exam covered it.", () => s.rig.f.now.value);
    assert.deepEqual([...effect.started].sort(), ["cd-01", "cd-02"]);
    assert.deepEqual(studiedMarks(db, "cd").get("Basics"), { studied: true, why: "An earlier exam covered it.", setBy: "planner" });
    const starts = db.prepare("SELECT note_id, how FROM concept_starts ORDER BY note_id").all() as { note_id: string; how: string }[];
    assert.deepEqual(starts.map((r) => [r.note_id, r.how]), [["cd-01", "studied"], ["cd-02", "studied"]]);
    // Marking again starts nothing new.
    assert.deepEqual(markStudied(db, "cd", "Basics", true, "user", "", () => s.rig.f.now.value).started, []);
    await planned(s);
    const prompt = s.rig.model.seen.at(-1)?.prompt ?? "";
    const lines = prompt.split("\n");
    const binary = lines.findIndex((l) => l.includes('"Binary search"'));
    assert.ok(binary >= 0);
    const now = lines.slice(binary + 1).find((l) => l.startsWith("  Now:")) ?? "";
    assert.match(now, /not practised yet.*\(studied before\)/, "no lesson first for a concept studied before");
    // Its skills start partway up their new ladders, so they are under way: In progress, not New.
    const skills = (): { phase: string; rung: number; top: number }[] =>
      db
        .prepare("SELECT e.phase, e.rung, (SELECT MAX(number) FROM practice_rungs r WHERE r.entry_id = e.id) AS top FROM practice_entries e WHERE e.note_id IN ('cd-01', 'cd-02') AND e.kind = 'skill' ORDER BY e.id")
        .all() as { phase: string; rung: number; top: number }[];
    // A ladder of two rungs has no rung to skip: its skill stays on rung 1, in New.
    for (const e of skills()) assert.deepEqual([e.phase, e.rung, e.top], ["new", 1, 2]);
    // A longer ladder (planned again with four rungs) starts on its middle rung, in In progress.
    const search = entriesOf(db, "cd").find((e) => e.key === "binary-search");
    assert.ok(search !== undefined);
    const two = rungsOf(db, search.id);
    replaceRungs(db, search.id, [...two, ...two.map((r) => ({ ...r, number: r.number + 2 }))], null, () => s.rig.f.now.value);
    placeEntry(db, search.id);
    assert.deepEqual(skills().map((e) => [e.phase, e.rung, e.top]), [["climbing", 2, 4]]);
    const replayed = replayEntry(db, search.id);
    assert.deepEqual([replayed?.phase, replayed?.rung], ["climbing", 2], "working the record out again keeps the studied start");
    const undo = markStudied(db, "cd", "Basics", false, "user", "", () => s.rig.f.now.value);
    assert.equal(undo.kept, 0);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM concept_starts").get() as { n: number }).n, 0);
    assert.equal(studiedMarks(db, "cd").get("Basics")?.studied, false);
    assert.deepEqual(
      skills().map((e) => [e.phase, e.rung]),
      skills().map(() => ["new", 1]),
      "unmarking puts the untouched skills back on their first rung, off the lists",
    );
  } finally {
    s.rig.dispose();
  }
});

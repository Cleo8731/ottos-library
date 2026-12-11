// Review's memory model (milestone 2a, step 2): FSRS-7 through ts-fsrs checked against ts-fsrs's own scheduler,
// a state rebuilt from a concept's record, θ and its replay, and "The key is wrong" undoing an answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DefaultScheduler, Rating } from "ts-fsrs";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { dayNumber } from "../src/core/review/days.ts";
import { currentFit, dropFitsAfter, morningFit } from "../src/core/review/fit.ts";
import { lastAnswerId, loadHistories, memoryOf, movesOf } from "../src/core/review/history.ts";
import { afterAnswer, dueDay, fitStep, rebuildMemory, recallOn, startMemory, START_FIT, THETA_BOUND, THETA_DRIFT_PER_DAY, THETA_START_VARIANCE, type ForgettingFit } from "../src/core/review/memory.ts";
import { tempStudy } from "./helpers/temp.ts";

const DAY_MS = 86_400_000;
const T0 = new Date("2026-01-01T00:00:00Z");
const at = (days: number): Date => new Date(T0.getTime() + days * DAY_MS);

/** ts-fsrs's own scheduler with no short-term steps and no fuzz: every review is a whole day apart. */
const scheduler = await DefaultScheduler({ enableShortTerm: false, enableFuzz: false, desiredRetention: 0.85 });

test("the lesson's start, a pass and a miss give the states ts-fsrs's own scheduler gives, and recall reads its curve", () => {
  const card = scheduler.newCard({ now: T0 });
  const first = scheduler.review({ card, grade: Rating.Good, now: T0 });
  const start = startMemory(0);
  assert.deepEqual(start.state, { stability: first.card.stability, stabilityFast: first.card.stabilityFast, difficulty: first.card.difficulty });

  // Recall on a later day is the scheduler's own curve.
  for (const days of [1, 5, 16, 40]) {
    assert.equal(recallOn(start, days), scheduler.model.forgettingCurve(first.card, days));
  }

  // A pass 16 days later, and a miss 16 days later, as the scheduler steps them.
  const passed = scheduler.review({ card: first.card, grade: Rating.Good, now: at(16) });
  assert.deepEqual(afterAnswer(start, 16, "pass").state, { stability: passed.card.stability, stabilityFast: passed.card.stabilityFast, difficulty: passed.card.difficulty });
  const missed = scheduler.review({ card: first.card, grade: Rating.Again, now: at(16) });
  assert.deepEqual(afterAnswer(start, 16, "miss").state, { stability: missed.card.stability, stabilityFast: missed.card.stabilityFast, difficulty: missed.card.difficulty });

  // A second pass on top of the first, 40 days after the start.
  const again = scheduler.review({ card: passed.card, grade: Rating.Good, now: at(40) });
  assert.deepEqual(afterAnswer(afterAnswer(start, 16, "pass"), 40, "pass").state, { stability: again.card.stability, stabilityFast: again.card.stabilityFast, difficulty: again.card.difficulty });
});

test("the due day is the first whole day recall is at or below the target, at least a day after the move", () => {
  const start = startMemory(0);
  for (const target of [0.95, 0.9, 0.85, 0.8, 0.75]) {
    const due = dueDay(start, target);
    assert.ok(due >= 1);
    assert.ok(recallOn(start, due) <= target, `recall on the due day is at or below ${target}`);
    assert.ok(due === 1 || recallOn(start, due - 1) > target, `and the day before it is above ${target}`);
    // ts-fsrs's own interval, a fractional number of days, lies between the day before and the due day.
    const own = scheduler.model.nextInterval(start.state, target);
    assert.ok(own > due - 1 && own <= due, `${target}: ts-fsrs says ${own} days, the due day is ${due}`);
  }
  assert.ok(dueDay(start, 0.95) < dueDay(start, 0.85), "a higher target comes due sooner");
  // A move on day 10 carries the whole schedule with it.
  assert.ok(dueDay(afterAnswer(start, 10, "pass"), 0.85) > 10);
});

test("a miss is due the next day, and an answer on the day of the last move changes nothing and reads recall 1", () => {
  const missed = afterAnswer(startMemory(0), 20, "miss");
  assert.equal(missed.relearn, true);
  assert.equal(dueDay(missed, 0.95), 21);
  assert.equal(dueDay(missed, 0.75), 21);
  assert.equal(recallOn(missed, 20), 1, "recall on the day of the move reads 1");
  assert.equal(afterAnswer(missed, 20, "pass"), missed, "a second answer that day moves nothing");
  const recovered = afterAnswer(missed, 21, "pass");
  assert.equal(recovered.relearn, false);
  assert.ok(dueDay(recovered, 0.85) > 22);
});

test("θ reads recall at t · e^θ: a larger θ forgets faster, and the due day moves with it", () => {
  const start = startMemory(0);
  assert.ok(recallOn(start, 10, 1) < recallOn(start, 10, 0));
  assert.ok(recallOn(start, 10, -1) > recallOn(start, 10, 0));
  assert.equal(recallOn(start, 10, Math.log(2)), recallOn(start, 20, 0), "θ = ln 2 doubles the days");
  assert.ok(dueDay(start, 0.85, 1) < dueDay(start, 0.85, 0));
  assert.ok(dueDay(start, 0.85, -1) > dueDay(start, 0.85, 0));
  // The due day with θ is still the first day at or below the target at that θ.
  const due = dueDay(start, 0.85, 0.7);
  assert.ok(recallOn(start, due, 0.7) <= 0.85 && recallOn(start, due - 1, 0.7) > 0.85);
});

test("a state is rebuilt from the lesson's day and the answers, which only the first of each day move", () => {
  const rebuilt = rebuildMemory(0, [
    { day: 16, result: "pass" },
    { day: 16, result: "miss" },
    { day: 40, result: "pass" },
  ]);
  const by = afterAnswer(afterAnswer(startMemory(0), 16, "pass"), 40, "pass");
  assert.deepEqual(rebuilt, by, "the second answer of day 16 moved nothing");
  assert.equal(rebuildMemory(3, []).moved, 3);
});

test("θ starts at 0 with variance 0.5; a miss where recall was high moves it up, a pass where it was low moves it down; it stays within 4", () => {
  assert.deepEqual(START_FIT, { theta: 0, variance: THETA_START_VARIANCE, steppedDay: null });
  const start = startMemory(0);
  const miss = fitStep(START_FIT, start, 10, "miss");
  const pass = fitStep(START_FIT, start, 10, "pass");
  assert.ok(miss.theta > 0 && pass.theta < 0, "a miss says forgetting is faster, a pass slower");
  assert.ok(miss.variance < THETA_START_VARIANCE, "each answer lowers the variance");
  assert.equal(miss.steppedDay, 10);
  // Drift grows the variance with the days since the last step.
  const drifted = fitStep({ theta: 0, variance: 0.1, steppedDay: 10 }, start, 20, "pass");
  const same = fitStep({ theta: 0, variance: 0.1, steppedDay: 20 }, start, 20, "pass");
  assert.ok(drifted.variance > same.variance);
  assert.ok(Math.abs(THETA_DRIFT_PER_DAY * 10 - 0.1) < 1e-12);
  // Many misses cannot push it past the bound.
  let fit: ForgettingFit = START_FIT;
  for (let i = 0; i < 200; i++) fit = fitStep(fit, afterAnswer(startMemory(0), 1, "pass"), 2 + i, "miss");
  assert.ok(fit.theta <= THETA_BOUND && fit.theta > 0);
});

// ---- From the study record --------------------------------------------------------------------------

function addStart(db: ReturnType<typeof tempStudy>["db"], noteId: string, day: string): void {
  db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES (?, ?, ?, 'lesson')").run(noteId, `${day}T10:00:00Z`, day);
}

function addAnswer(db: ReturnType<typeof tempStudy>["db"], noteId: string, day: string, outcome: "pass" | "miss" | "idk" | "skipped" | "shown", over: { keyWrong?: boolean } = {}): number {
  const saved = db
    .prepare("INSERT INTO review_answers (note_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, key_wrong) VALUES (?, ?, ?, ?, 0.75, '{}', ?, ?)")
    .run(noteId, day, `${day}T10:00:00Z`, outcome === "shown" ? null : `${day}T10:00:30Z`, outcome, over.keyWrong === true ? 1 : 0);
  return Number(saved.lastInsertRowid);
}

test("a concept's state is rebuilt from its record: skips, unanswered questions and answers taken out are not answers", () => {
  const s = tempStudy();
  try {
    addStart(s.db, "cd-01", "2026-12-01");
    addAnswer(s.db, "cd-01", "2026-12-17", "pass");
    addAnswer(s.db, "cd-01", "2026-12-17", "miss"); // the same day: moves nothing
    addAnswer(s.db, "cd-01", "2026-12-20", "skipped");
    addAnswer(s.db, "cd-01", "2026-12-21", "shown");
    const wrongKey = addAnswer(s.db, "cd-01", "2027-01-30", "miss", { keyWrong: true });
    addAnswer(s.db, "cd-01", "2027-02-10", "idk");

    const history = loadHistories(s.db).get("cd-01");
    assert.ok(history !== undefined);
    assert.deepEqual(history.answers.map((a) => [a.day, a.result]), [["2026-12-17", "pass"], ["2026-12-17", "miss"], ["2027-02-10", "miss"]], "an \"I don't know\" is a miss to the model");
    assert.deepEqual(movesOf(history).map((m) => [m.day, m.result]), [["2026-12-17", "pass"], ["2027-02-10", "miss"]]);

    const start = dayNumber("2026-12-01");
    const expected = rebuildMemory(start, [
      { day: dayNumber("2026-12-17"), result: "pass" },
      { day: dayNumber("2027-02-10"), result: "miss" },
    ]);
    assert.deepEqual(memoryOf(history), expected);
    assert.ok(lastAnswerId(s.db, "cd-01") !== wrongKey, "the answer taken out is never the last answer");
    assert.equal(lastAnswerId(s.db, "cd-01"), Number(s.db.prepare("SELECT MAX(id) AS id FROM review_answers WHERE outcome = 'idk'").get()?.["id"]));
    assert.equal(lastAnswerId(s.db, "cd-99"), null);
  } finally {
    s.dispose();
  }
});

test("\"The key is wrong\" undoes an answer: the state is rebuilt without it and θ is replayed from the morning of its day", () => {
  const s = tempStudy();
  try {
    addStart(s.db, "cd-01", "2026-12-01");
    addStart(s.db, "cd-02", "2026-12-01");
    addAnswer(s.db, "cd-01", "2026-12-10", "pass");
    addAnswer(s.db, "cd-02", "2026-12-10", "pass");
    const bad = addAnswer(s.db, "cd-01", "2026-12-30", "miss");
    addAnswer(s.db, "cd-02", "2026-12-30", "pass");

    // The mornings are saved the first time each is read.
    const morning30 = morningFit(s.db, "2026-12-30");
    const morning31 = morningFit(s.db, "2026-12-31");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM memory_fit").get()?.["n"], 2);
    assert.deepEqual(morningFit(s.db, "2026-12-30"), morning30, "a saved morning is read back, not worked out again");
    assert.notEqual(morning31.theta, morning30.theta, "the miss of the 30th moved θ");

    const withMiss = memoryOf(loadHistories(s.db).get("cd-01")!);
    assert.equal(withMiss.relearn, true);

    // The user presses "The key is wrong" on the miss.
    s.db.prepare("UPDATE review_answers SET key_wrong = 1, key_wrong_note = 'the key was wrong' WHERE id = ?").run(bad);
    dropFitsAfter(s.db, "2026-12-30");
    const without = memoryOf(loadHistories(s.db).get("cd-01")!);
    assert.equal(without.relearn, false);
    assert.equal(without.moved, dayNumber("2026-12-10"), "the concept moved last on the 10th");
    assert.deepEqual(without, rebuildMemory(dayNumber("2026-12-01"), [{ day: dayNumber("2026-12-10"), result: "pass" }]));

    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM memory_fit WHERE study_day > '2026-12-30'").get()?.["n"], 0, "the saved mornings after the answer's day are forgotten");
    assert.deepEqual(morningFit(s.db, "2026-12-30"), morning30, "its own morning is still right");
    const replayed = morningFit(s.db, "2026-12-31");
    assert.ok(replayed.theta < morning31.theta, "without the miss θ is lower");
    // And the replay equals a fresh one made from nothing.
    const fresh = openDbFile(":memory:", MIGRATIONS);
    try {
      addStart(fresh, "cd-01", "2026-12-01");
      addStart(fresh, "cd-02", "2026-12-01");
      addAnswer(fresh, "cd-01", "2026-12-10", "pass");
      addAnswer(fresh, "cd-02", "2026-12-10", "pass");
      addAnswer(fresh, "cd-02", "2026-12-30", "pass");
      assert.deepEqual(morningFit(fresh, "2026-12-31"), replayed);
    } finally {
      fresh.close();
    }
  } finally {
    s.dispose();
  }
});

test("during the day θ is the morning's moved by the day's answers; the morning is saved once", () => {
  const s = tempStudy();
  try {
    addStart(s.db, "cd-01", "2026-12-01");
    const morning = morningFit(s.db, "2026-12-17");
    assert.deepEqual(morning, START_FIT, "no answers yet: the starting values");
    assert.deepEqual(currentFit(s.db, "2026-12-17"), morning);
    addAnswer(s.db, "cd-01", "2026-12-17", "miss");
    const now = currentFit(s.db, "2026-12-17");
    assert.ok(now.theta > morning.theta, "this afternoon's reading includes this morning's miss");
    assert.deepEqual(morningFit(s.db, "2026-12-17"), morning, "the morning's own fit is unchanged");
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM memory_fit").get()?.["n"], 1);
  } finally {
    s.dispose();
  }
});

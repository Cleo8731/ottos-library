// Review's targets and due days (milestone 2a, step 2): the priority figures, a dated goal's lift and the
// move to the day before its day, Skip's offset (also across a priority change) and See it more often again,
// the spread of due days (never onto a 0-minute day or a goal's day), with the due day kept so it never wobbles, and the first
// review every concept a dated goal covers gets before the goal's day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayNumber, dayString, weekdayOf } from "../src/core/review/days.ts";
import { activeGoals, readGoals } from "../src/core/review/inputs.ts";
import { dueDay, startMemory } from "../src/core/review/memory.ts";
import { loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { backToNormal, baseTarget, beforeGoalDay, chooseDueDay, chooseFirstReviewDay, effectiveTarget, firstReviewWindow, seeMoreOften, skipConcept, skipOffset, skipOffsets, spreadRadius, undoSkip, type DayLoad } from "../src/core/review/targets.ts";
import { PRIORITIES, PRIORITY_INFO } from "../src/shared/review.ts";
import { loadTimingFit, subjectAverageMinutes } from "../src/core/review/timing.ts";
import { addGoal, addSubject, ask, sameMinutes, setMinutes, setPriority, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const START = "2026-12-01";

test("the six priorities carry the user's targets and weights, Off nothing", () => {
  assert.deepEqual(
    PRIORITIES.map((p) => [p, PRIORITY_INFO[p].target, PRIORITY_INFO[p].weight]),
    [["max", 0.95, 5], ["high", 0.9, 3], ["medium", 0.85, 2], ["low", 0.8, 1], ["very_low", 0.75, 0], ["off", null, null]],
  );
});

test("a dated goal lifts its subjects' targets until its day: the highest of the subject's and the goals' levels, never an undated, finished or past goal", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    addSubject(s.db, "sd", "high");
    addGoal(s.db, { dueDate: "2027-01-14", level: "strong", subjects: ["cd"] });
    addGoal(s.db, { dueDate: "2027-02-01", level: "amazing", subjects: ["cd", "sd"] });
    addGoal(s.db, { dueDate: null, level: "amazing" });
    addGoal(s.db, { dueDate: "2027-01-20", level: "amazing", done: true });
    addGoal(s.db, { dueDate: "2026-11-30", level: "amazing" });
    const goals = readGoals(s.db);
    const target = (code: string, priority: "medium" | "high", today: string): number | null => baseTarget(priority, activeGoals(goals, code, today));

    assert.equal(target("cd", "medium", "2026-12-20"), 0.95, "the strictest goal that covers the subject wins (RD-54)");
    assert.equal(target("sd", "high", "2026-12-20"), 0.95);
    assert.equal(target("cd", "medium", "2027-01-14"), 0.95, "the lift holds on the goal's own day");
    assert.equal(target("cd", "medium", "2027-02-02"), 0.85, "and stops the day after the last goal's date");
    // With only the Strong goal, a High subject keeps its own higher target.
    assert.equal(baseTarget("high", activeGoals(goals.filter((g) => g.level === "strong"), "cd", "2026-12-20")), 0.9);
    assert.equal(baseTarget("low", activeGoals(goals.filter((g) => g.level === "strong"), "cd", "2026-12-20")), 0.9, "a goal lifts a Low subject to its level");
    assert.equal(baseTarget("off", activeGoals(goals, "cd", "2026-12-20")), null, "Off schedules nothing, goal or not");
  } finally {
    s.dispose();
  }
});

test("a skip lowers a concept's target by 0.03, never below 0.70; Undo, Back to normal and See it more often again move the offset", () => {
  const s = tempStudy();
  try {
    assert.equal(skipOffset(s.db, "cd-01"), 0);
    assert.equal(skipConcept(s.db, "cd-01", 0.85), 0.03);
    assert.equal(skipConcept(s.db, "cd-01", 0.85), 0.06);
    assert.equal(effectiveTarget(0.85, 0.06), 0.79);
    assert.equal(effectiveTarget(0.9, 0.06), 0.84, "two skips under a Strong goal: 0.84");
    assert.equal(skipOffset(s.db, "cd-01"), 0.06);

    // Undo puts the offset back to what it was before the last Skip, and does nothing after another change.
    assert.equal(undoSkip(s.db, "cd-01"), 0.03);
    assert.equal(undoSkip(s.db, "cd-01"), 0.03, "the last change is an undo, not a skip");
    assert.equal(skipConcept(s.db, "cd-01", 0.85), 0.06);
    assert.equal(backToNormal(s.db, "cd-01"), 0);
    assert.equal(skipOffset(s.db, "cd-01"), 0);
    assert.deepEqual(
      (s.db.prepare("SELECT kind, skip_offset FROM concept_targets WHERE note_id = 'cd-01' ORDER BY id").all() as { kind: string; skip_offset: number }[]).map((r) => [r.kind, r.skip_offset]),
      [["skip", 0.03], ["skip", 0.06], ["undo", 0.03], ["skip", 0.06], ["back_to_normal", 0]],
      "every change is kept with what made it",
    );

    // The floor: from a Very Low target of 0.75 only 0.05 can go.
    assert.equal(skipConcept(s.db, "cd-02", 0.75), 0.03);
    assert.equal(skipConcept(s.db, "cd-02", 0.75), 0.05);
    assert.equal(skipConcept(s.db, "cd-02", 0.75), 0.05);
    assert.equal(effectiveTarget(0.75, 0.05), 0.7);
    assert.equal(effectiveTarget(0.75, 0.2), 0.7, "never below the floor");

    // See it more often again: half the gap, at least one skip's step, never past the subject's target.
    skipConcept(s.db, "cd-03", 0.9);
    assert.equal(seeMoreOften(s.db, "cd-03"), 0, "one press undoes a single skip");
    for (let i = 0; i < 3; i++) skipConcept(s.db, "cd-04", 0.9);
    assert.equal(skipOffset(s.db, "cd-04"), 0.09);
    assert.equal(seeMoreOften(s.db, "cd-04"), 0.045, "half the gap (0.045) is more than a step");
    assert.equal(seeMoreOften(s.db, "cd-04"), 0.015, "half the gap is less than a step, so a step");
    assert.equal(seeMoreOften(s.db, "cd-04"), 0, "never past the subject's target");
    assert.equal(seeMoreOften(s.db, "cd-04"), 0);

    assert.deepEqual([...skipOffsets(s.db)].sort(), [["cd-01", 0], ["cd-02", 0.05], ["cd-03", 0], ["cd-04", 0]]);
  } finally {
    s.dispose();
  }
});

test("a skip's offset stays when the subject's priority changes, and the due day is worked out again from the new target", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    startConcept(s.db, "cd-01", START);
    const day = addDays(START, 2);
    skipConcept(s.db, "cd-01", 0.85);
    skipConcept(s.db, "cd-01", 0.85);
    const at = (): ReturnType<typeof schedulesOf> => schedulesOf(loadScheduleContext(s.db, day));

    const medium = at().get("cd-01");
    assert.equal(medium?.target, 0.79, "two skips at Medium: 0.79");
    assert.equal(medium?.baseTarget, 0.85);
    setPriority(s.db, "cd", "high");
    const high = at().get("cd-01");
    assert.equal(high?.target, 0.84, "two skips at High: 0.84");
    assert.ok((high?.dueDay as string) < (medium?.dueDay as string), "a higher target comes due sooner");
    // Back to normal returns it to the subject's own.
    backToNormal(s.db, "cd-01");
    assert.equal(at().get("cd-01")?.target, 0.9);
    // Off schedules nothing; the record stays.
    setPriority(s.db, "cd", "off");
    assert.equal(at().size, 0);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM concept_starts").get()?.["n"], 1);
    setPriority(s.db, "cd", "medium");
    assert.equal(at().get("cd-01")?.target, 0.85, "turning the subject on again schedules it");
  } finally {
    s.dispose();
  }
});

test("a dated goal lifts the due day by its level, a review that would fall on the goal's day moves to the day before, and the lift stops after the day", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    startConcept(s.db, "cd-01", START);
    const start = dayNumber(START);
    const today = addDays(START, 1);
    const plain = dueDay(startMemory(start), 0.85, 0);
    const at = (day: string): ReturnType<typeof schedulesOf> => schedulesOf(loadScheduleContext(s.db, day));

    assert.equal(at(today).get("cd-01")?.dueDay, dayString(plain), "no goal: the model's day at 0.85");

    // A Good goal (0.85) whose day is exactly the model's day: the review moves to the day before.
    const goal = addGoal(s.db, { dueDate: dayString(plain), level: "good" });
    const moved = at(today).get("cd-01");
    assert.equal(moved?.dueDay, dayString(plain - 1));
    assert.equal(moved?.target, 0.85);

    // An Amazing goal far off lifts the target to 0.95 and brings the review forward.
    s.db.prepare("UPDATE goals SET level = 'amazing', due_date = '2027-06-01' WHERE id = ?").run(goal);
    const lifted = at(today).get("cd-01");
    assert.equal(lifted?.target, 0.95);
    assert.equal(lifted?.dueDay, dayString(dueDay(startMemory(start), 0.95, 0)));
    assert.ok((lifted?.dueDay as string) < dayString(plain));

    // The day after the goal's date the lift stops, whatever the user does next.
    s.db.prepare("UPDATE goals SET due_date = ? WHERE id = ?").run(addDays(START, 3), goal);
    assert.equal(at(addDays(START, 3)).get("cd-01")?.target, 0.95, "still lifted on the goal's own day");
    const after = at(addDays(START, 4)).get("cd-01");
    assert.equal(after?.target, 0.85);
    assert.equal(after?.dueDay, dayString(plain));

    // A goal that covers other subjects only, or is marked Done, lifts nothing.
    addSubject(s.db, "sd", "medium");
    s.db.prepare("UPDATE goals SET due_date = '2027-06-01'").run();
    s.db.prepare("DELETE FROM goal_subjects WHERE goal_id = ? AND subject_code = 'cd'").run(goal);
    assert.equal(at(today).get("cd-01")?.target, 0.85);
    s.db.prepare("INSERT INTO goal_subjects (goal_id, subject_code) VALUES (?, 'cd')").run(goal);
    s.db.prepare("UPDATE goals SET done_at = '2026-12-02T00:00:00Z' WHERE id = ?").run(goal);
    assert.equal(at(today).get("cd-01")?.target, 0.85);
  } finally {
    s.dispose();
  }
});

test("the goal-day rules on their own: the day before, never earlier than the day after the last move, the ceiling for the spread", () => {
  assert.deepEqual(beforeGoalDay(50, 40, [50]), { due: 49, ceiling: 49 });
  assert.deepEqual(beforeGoalDay(50, 40, [60]), { due: 50, ceiling: 59 }, "a due day before the goal's day stays, and the spread may not pass the day before");
  assert.deepEqual(beforeGoalDay(50, 40, [45]), { due: 50, ceiling: null }, "a goal whose day is already behind the due day does not bind it");
  assert.deepEqual(beforeGoalDay(41, 40, [41]), { due: 41, ceiling: 40 }, "the day after the last move is the earliest");
  assert.deepEqual(beforeGoalDay(50, 40, [70, 55]), { due: 50, ceiling: 54 }, "the first goal day on or after the due day");
});

// ---- The spread -----------------------------------------------------------------------------

const load = (held: Record<number, number>, limits: Record<number, number | null> = {}, fallback: number | null = 30): DayLoad => ({
  held: (d) => held[d] ?? 0,
  limit: (d) => (d in limits ? (limits[d] as number | null) : fallback),
});

test("a due day may move by 1 day for intervals of 4 to 14 days and up to 5% (at most 7 days) for longer ones", () => {
  assert.deepEqual([1, 3, 4, 14].map(spreadRadius), [0, 0, 1, 1]);
  assert.deepEqual([15, 40, 100, 140, 400, 36500].map(spreadRadius), [1, 2, 5, 7, 7, 7]);
});

test("the spread moves a review to the least loaded day near it: the smallest share of the day's limit, the nearest on a tie, then the earlier", () => {
  // Interval 10: days 49, 50, 51 are reachable around 50.
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 49: 10, 50: 5, 51: 0 }) }), { day: 51, spread: 1 });
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 49: 0, 50: 0, 51: 0 }) }), { day: 50, spread: 0 }, "equal days: the model's day stays");
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 50: 9 }) }), { day: 49, spread: -1 }, "49 and 51 tie, and the earlier wins");
  // The share of the limit decides, not the minutes: 4 of 40 is lighter than 2 of 5.
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 49: 2, 50: 2, 51: 4 }, { 49: 5, 50: 5, 51: 40 }) }), { day: 51, spread: 1 });
  // With no minutes set, the held minutes themselves are compared.
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 49: 3, 50: 2, 51: 1 }, {}, null) }), { day: 51, spread: 1 });
  // An interval under 4 days is never spread.
  assert.deepEqual(chooseDueDay({ due: 12, moved: 10, minutes: 1, ceiling: null, load: load({ 12: 50 }) }), { day: 12, spread: 0 });
});

test("the spread never lands on a day with 0 minutes, never passes the ceiling, and leaves a 0-minute day for a neighbour", () => {
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 50: 25, 51: 0 }, { 51: 0, 49: 0 }) }), { day: 50, spread: 0 }, "both neighbours have 0 minutes: it stays");
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({ 50: 25 }, { 51: 0 }) }), { day: 49, spread: -1 }, "51 has 0 minutes, 49 is lighter than 50");
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({}, { 50: 0 }) }), { day: 49, spread: -1 }, "the model's own day has 0 minutes: it moves off it");
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: 50, load: load({ 50: 25, 49: 25 }) }), { day: 50, spread: 0 }, "never past the ceiling (the day before a goal's day)");
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: 50, load: load({ 50: 25, 49: 1 }) }), { day: 49, spread: -1 });
  assert.deepEqual(chooseDueDay({ due: 50, moved: 40, minutes: 1, ceiling: null, load: load({}, { 50: 0, 49: 0, 51: 0 }) }), { day: 50, spread: 0 });
});

test("reviews due the same day spread over its neighbours, and the due day is kept: another concept's answer moves θ and they do not wobble", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    const model = dueDay(startMemory(dayNumber(START)), 0.85, 0);
    const modelDay = dayString(model);
    for (const n of ["cd-01", "cd-02", "cd-03", "cd-04"]) startConcept(s.db, n, START);
    setMinutes(s.db, sameMinutes(30));
    const spread = [...schedulesOf(loadScheduleContext(s.db, addDays(START, 1))).values()];
    const days = spread.map((c) => c.dueDay);
    assert.equal(spread.find((c) => c.noteId === "cd-01")?.dueDay, modelDay, "the first one keeps the model's day");
    assert.ok(days.every((d) => d >= dayString(model - 1) && d <= dayString(model + 1)), `all within one day of ${modelDay}: ${days.join(", ")}`);
    assert.ok(new Set(days).size >= 2, "the load is shared");
    assert.ok(spread.some((c) => c.dueSpread !== 0));

    const kept = new Map(spread.map((c) => [c.noteId, c.dueDay]));
    const fitBefore = loadScheduleContext(s.db, addDays(START, 6)).fit.theta;
    startConcept(s.db, "cd-09", START);
    ask(s.db, "cd-09", addDays(START, 5), "miss");
    const ctx = loadScheduleContext(s.db, addDays(START, 6));
    assert.notEqual(ctx.fit.theta, fitBefore, "the miss moved θ");
    const again = schedulesOf(ctx);
    for (const [id, day] of kept) assert.equal(again.get(id)?.dueDay, day, `${id} did not move`);
  } finally {
    s.dispose();
  }
});

test("the spread never puts a review on a day the user gave 0 minutes", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    const model = dueDay(startMemory(dayNumber(START)), 0.85, 0);
    const modelDay = dayString(model);
    for (const n of ["cd-01", "cd-02", "cd-03", "cd-04"]) startConcept(s.db, n, START);
    const zero = sameMinutes(30);
    zero[weekdayOf(dayString(model - 1))] = 0;
    zero[weekdayOf(dayString(model + 1))] = 0;
    assert.notEqual(weekdayOf(dayString(model - 1)), weekdayOf(modelDay));
    setMinutes(s.db, zero);
    const guarded = schedulesOf(loadScheduleContext(s.db, addDays(START, 1)));
    for (const n of ["cd-01", "cd-02", "cd-03", "cd-04"]) assert.equal(guarded.get(n)?.dueDay, modelDay, `${n} stays on the model's day: its neighbours have 0 minutes`);
  } finally {
    s.dispose();
  }
});

test("the spread never moves a review onto a covering goal's day, even from a day after it", () => {
  // Interval 10, due on 51, a goal on 50: 50 is the lightest day in reach but is the goal's day.
  assert.deepEqual(chooseDueDay({ due: 51, moved: 41, minutes: 1, ceiling: null, goalDays: [50], load: load({ 51: 20, 52: 20 }) }), { day: 51, spread: 0 });
  assert.deepEqual(chooseDueDay({ due: 51, moved: 41, minutes: 1, ceiling: null, goalDays: [50], load: load({ 51: 20, 52: 10 }) }), { day: 52, spread: 1 });
  assert.deepEqual(chooseDueDay({ due: 51, moved: 41, minutes: 1, ceiling: null, load: load({ 51: 20, 52: 20 }) }), { day: 50, spread: -1 }, "with no goal, 50 is free to take");
});

// ---- A first review before a goal's day -----------------------------------------------------

test("a first review before a goal's day: the window from the day after the last move (today at the earliest) to the day before the goal", () => {
  assert.deepEqual(firstReviewWindow({ due: 52, moved: 40, today: 41, goalDays: [50], reviewed: false }), { from: 41, to: 49 });
  assert.deepEqual(firstReviewWindow({ due: 50, moved: 40, today: 45, goalDays: [50], reviewed: false }), { from: 45, to: 49 }, "a due day on the goal's day counts, and the window starts today");
  assert.equal(firstReviewWindow({ due: 52, moved: 40, today: 41, goalDays: [50], reviewed: true }), null, "a concept reviewed already keeps the model's day");
  assert.equal(firstReviewWindow({ due: 48, moved: 40, today: 41, goalDays: [50], reviewed: false }), null, "a due day before the goal's day needs nothing");
  assert.equal(firstReviewWindow({ due: 52, moved: 40, today: 41, goalDays: [], reviewed: false }), null, "no goal covers it");
  assert.equal(firstReviewWindow({ due: 52, moved: 49, today: 49, goalDays: [50], reviewed: false }), null, "started the day before the goal: no day is left");
  assert.deepEqual(firstReviewWindow({ due: 70, moved: 40, today: 41, goalDays: [60, 45], reviewed: false }), { from: 41, to: 44 }, "the first goal after the last move");
});

test("a first review takes the earliest day whose limit still holds it, else the lightest day, never a 0-minute day", () => {
  const window = { from: 41, to: 43 };
  assert.deepEqual(chooseFirstReviewDay({ window, due: 50, minutes: 2, load: load({ 41: 29 }) }), { day: 42, spread: -8 }, "41 is full, 42 holds it");
  assert.deepEqual(chooseFirstReviewDay({ window, due: 50, minutes: 2, load: load({ 41: 28 }) }), { day: 41, spread: -9 }, "exactly at the limit still fits");
  assert.deepEqual(chooseFirstReviewDay({ window, due: 50, minutes: 2, load: load({ 41: 40, 42: 35, 43: 50 }) }), { day: 42, spread: -8 }, "no day holds it: the smallest share");
  assert.deepEqual(chooseFirstReviewDay({ window, due: 50, minutes: 2, load: load({}, { 41: 0 }) }), { day: 42, spread: -8 }, "a 0-minute day is passed over");
  assert.deepEqual(chooseFirstReviewDay({ window, due: 50, minutes: 2, load: load({}, { 41: 0, 42: 0, 43: 0 }) }), { day: 43, spread: -7 });
  assert.deepEqual(chooseFirstReviewDay({ window, due: 50, minutes: 2, load: load({ 41: 3, 42: 1, 43: 1 }, {}, null) }), { day: 42, spread: -8 }, "no minutes set: the least held day, the earlier on a tie");
});

test("every concept a dated goal covers gets a review before the goal's day, those with no practice skill first; others keep the model's day", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    addSubject(s.db, "sd", "medium");
    const notes = ["cd-01", "cd-02", "cd-03", "cd-04"];
    for (const n of [...notes, "sd-01"]) startConcept(s.db, n, START);
    // cd-02 and cd-04 have practice skills; cd-01 and cd-03 do not.
    for (const n of ["cd-02", "cd-04"]) {
      const { lastInsertRowid } = s.db.prepare("INSERT INTO practice_entries (kind, subject_code, key, note_id, title, created_at) VALUES ('skill', 'cd', ?, ?, ?, ?)").run(n, n, n, `${START}T10:00:00Z`);
      s.db.prepare("INSERT INTO practice_holds (subject_code, key, entry_id, position) VALUES ('cd', ?, ?, 1)").run(n, lastInsertRowid);
    }
    const per = subjectAverageMinutes(loadTimingFit(s.db), "cd");
    setMinutes(s.db, sameMinutes(per * 2));
    // A Strong goal on cd only, on the third day after the start: before the model's first due day even at Strong.
    const goalDay = addDays(START, 3);
    assert.ok(dueDay(startMemory(dayNumber(START)), 0.9, 0) >= dayNumber(goalDay), "the model alone would review them on or after the goal's day");
    addGoal(s.db, { dueDate: goalDay, level: "strong", subjects: ["cd"] });

    const due = schedulesOf(loadScheduleContext(s.db, START));
    // Day 1 holds two reviews: the two with no skill. The two with a skill take day 2.
    assert.deepEqual(notes.map((n) => due.get(n)?.dueDay), [addDays(START, 1), addDays(START, 2), addDays(START, 1), addDays(START, 2)]);
    assert.equal(due.get("sd-01")?.dueDay, dayString(dueDay(startMemory(dayNumber(START)), 0.85, 0)), "a concept the goal does not cover keeps the model's day");

    // A concept reviewed already is held by the model again: a pass moves cd-01 past the goal's day, and nothing pulls it back.
    ask(s.db, "cd-01", addDays(START, 1), "pass");
    const after = schedulesOf(loadScheduleContext(s.db, addDays(START, 1)));
    assert.notEqual(after.get("cd-01")?.dueDay, goalDay, "never on the goal's day");
    assert.equal(after.get("cd-03")?.dueDay, addDays(START, 1), "the others keep their kept days");
  } finally {
    s.dispose();
  }
});

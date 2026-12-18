// Practice, milestone 3 slice 1 step 1b (PD-11, PD-21): the rules that move an entry. Climbing (a clean pass, a pass after hints, a miss,
// Give up, Study, Too easy, mastery), the FSRS state built from the climb, when a mastered entry is due, only the first upkeep result of a
// study day counting, Practice's own θ, and I know this with its Undo. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayNumber } from "../src/core/review/days.ts";
import { currentFit } from "../src/core/review/fit.ts";
import { afterRating, dueDay, recallOn, startMemory } from "../src/core/review/memory.ts";
import { attemptsOf, itemsOfEntry, waitingItem, wordsOf } from "../src/core/practice/items.ts";
import { chooseAfterHints, countOf, knowThis, PASS_MARK, passesByKeyPoints, PracticeRefused, recordResult, setItemAside, tooEasy, undoKnowThis } from "../src/core/practice/rules.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { currentPracticeFit } from "../src/core/practice/theta.ts";
import { memoryFromClimb, nextUpkeepDay } from "../src/core/practice/upkeep.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { writtenRig, type PracticeRig } from "./helpers/practice-fixture.ts";

const DAY_MS = 86_400_000;
const deps = (r: PracticeRig) => ({ db: r.f.study.db, clock: () => r.f.now.value });
const today = (r: PracticeRig): string => studyDayOf(r.f.now.value);
const goDays = (r: PracticeRig, days: number): void => void (r.f.now.value = new Date(r.f.now.value.getTime() + days * DAY_MS));
const entry = (r: PracticeRig, key: string) => entryByKey(r.f.study.db, "cd", key)!;
/** The entry's waiting item (it must be written). */
const waiting = (r: PracticeRig, key: string) => waitingItem(r.f.study.db, entry(r, key).id)!;
/** The user leaves the result screen: the entry's next item is written. */
async function next(r: PracticeRig, key: string): Promise<void> {
  r.writer.afterResult(entry(r, key).id);
  await r.writer.idle();
}
const pass = (r: PracticeRig, key: string, extra: { hints?: boolean; studied?: boolean } = {}) => recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "pass", ...extra });

test("a pass is all or nothing for a key, tests and a site, and 80% of the key points or more for judged work", () => {
  assert.equal(PASS_MARK, 0.8);
  assert.equal(passesByKeyPoints(4 / 5), true);
  assert.equal(passesByKeyPoints(0.8), true);
  assert.equal(passesByKeyPoints(5 / 6), true);
  assert.equal(passesByKeyPoints(3 / 4), false);
  assert.equal(passesByKeyPoints(0.79), false);
  // How a result counts: study beats hints, a miss and Give up are both "not yet".
  assert.equal(countOf({ outcome: "pass" }), "pass");
  assert.equal(countOf({ outcome: "pass", hints: true }), "assisted");
  assert.equal(countOf({ outcome: "pass", hints: true, studied: true }), "study");
  assert.equal(countOf({ outcome: "miss", studied: true }), "miss");
  assert.equal(countOf({ outcome: "gave_up" }), "miss");
  assert.equal(countOf({ outcome: "nothing" }), "nothing");
});

test("a clean pass moves the entry up a rung, and there is no cap on rungs a day: passing the top rung masters it, with its FSRS state started that day", async () => {
  const r = await writtenRig();
  try {
    const first = waiting(r, "two-pointers");
    assert.equal(entry(r, "two-pointers").phase, "new");
    const one = pass(r, "two-pointers");
    assert.deepEqual([one.countedAs, one.phaseAfter, one.rungAfter, one.mastered, one.needsChoice], ["pass", "climbing", 2, false, false]);
    assert.equal(waitingItem(r.f.study.db, entry(r, "two-pointers").id), null, "the finished item is no longer waiting");
    await next(r, "two-pointers");
    assert.equal(waiting(r, "two-pointers").rung, 2, "the next item is the next rung's");
    assert.notEqual(waiting(r, "two-pointers").id, first.id);
    const two = pass(r, "two-pointers");
    assert.deepEqual([two.phaseAfter, two.rungAfter, two.mastered], ["mastered", 2, true]);
    const mastered = entry(r, "two-pointers");
    assert.equal(mastered.masteredDay, today(r));
    // Two clean passes on one day are one Good review on that day: the state is a new card with one Good review.
    assert.deepEqual(mastered.memory, startMemory(dayNumber(today(r))));
    assert.equal(attemptsOf(r.f.study.db, mastered.id).length, 2);
  } finally {
    r.dispose();
  }
});

test("each study day with a clean pass is a Good review in the state built from the climb; hint days and misses count nothing", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    pass(r, key);
    const day0 = dayNumber(today(r));
    await next(r, key);
    goDays(r, 3);
    // A miss, then a pass after hints, on later days: neither is a review.
    recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "miss" });
    await next(r, key);
    goDays(r, 2);
    const hinted = pass(r, key, { hints: true });
    assert.equal(hinted.needsChoice, true);
    chooseAfterHints(deps(r), hinted.attemptId, "same");
    await next(r, key);
    goDays(r, 4);
    const day9 = dayNumber(today(r));
    // The miss on rung 2 means rung 2 needs two clean passes (PD-11): the first one is counted and the entry stays.
    const firstClean = pass(r, key);
    assert.deepEqual([firstClean.mastered, firstClean.rungAfter], [false, 2]);
    await next(r, key);
    goDays(r, 2);
    const day11 = dayNumber(today(r));
    const done = pass(r, key);
    assert.equal(done.mastered, true);
    const expected = afterRating(afterRating(startMemory(day0), day9, "good"), day11, "good");
    assert.deepEqual(entry(r, key).memory, expected);
    // The same state comes from the pure function the rules use.
    assert.deepEqual(memoryFromClimb(attemptsOf(r.f.study.db, entry(r, key).id).filter((a) => a.countedAs === "pass").map((a) => a.studyDay), today(r), null), expected);
  } finally {
    r.dispose();
  }
});

test("a pass after hints asks for a choice: another item on the same rung, or move up; up from the top rung masters the entry", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    const hinted = pass(r, key, { hints: true });
    assert.deepEqual([hinted.countedAs, hinted.needsChoice, hinted.rungAfter, hinted.phaseAfter], ["assisted", true, 1, "climbing"]);
    assert.deepEqual(chooseAfterHints(deps(r), hinted.attemptId, "same"), { rungAfter: 1, phaseAfter: "climbing", mastered: false });
    assert.throws(() => chooseAfterHints(deps(r), hinted.attemptId, "up"), PracticeRefused, "a result is chosen on once");
    await next(r, key);
    // The rung has one item, so "another item on the same rung" is a variant of the one just done.
    const again = waiting(r, key);
    assert.deepEqual([again.rung, again.kind, again.variantOf], [1, "variant", itemsOfEntry(r.f.study.db, entry(r, key).id)[0]!.id]);
    const second = pass(r, key, { hints: true });
    assert.deepEqual(chooseAfterHints(deps(r), second.attemptId, "up"), { rungAfter: 2, phaseAfter: "climbing", mastered: false });
    await next(r, key);
    const top = pass(r, key, { hints: true });
    assert.deepEqual(chooseAfterHints(deps(r), top.attemptId, "up"), { rungAfter: 2, phaseAfter: "mastered", mastered: true });
    // No clean pass anywhere on the climb: the entry starts as a new card with one Good review on the day it was mastered.
    assert.deepEqual(entry(r, key).memory, startMemory(dayNumber(today(r))));
  } finally {
    r.dispose();
  }
});

test("a miss and Give up keep the rung and bring a variant as the next item; the entry is in progress after its first result", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    const missed = recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "miss" });
    assert.deepEqual([missed.countedAs, missed.phaseBefore, missed.phaseAfter, missed.rungAfter], ["miss", "new", "climbing", 1]);
    await next(r, key);
    const variant = waiting(r, key);
    assert.deepEqual([variant.rung, variant.kind], [1, "variant"]);
    assert.ok(variant.variantOf !== null);
    assert.match(r.model.seen.at(-1)!.prompt, /It is a VARIANT/);
    const gaveUp = recordResult(deps(r), { itemId: variant.id, outcome: "gave_up" });
    assert.equal(gaveUp.countedAs, "miss");
    assert.equal(attemptsOf(r.f.study.db, entry(r, key).id).at(-1)?.countedAs, "miss");
    assert.equal(entry(r, key).rung, 1);
    await next(r, key);
    assert.equal(waiting(r, key).kind, "variant");
    assert.equal(waiting(r, key).variantOf, variant.id, "a variant of the latest item");
  } finally {
    r.dispose();
  }
});

test("a pass after Study counts as study and moves nothing: a new entry stays new, the rung stays", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    const studied = pass(r, key, { studied: true, hints: true });
    assert.deepEqual([studied.countedAs, studied.needsChoice, studied.phaseAfter, studied.rungAfter, studied.mastered], ["study", false, "new", 1, false]);
    await next(r, key);
    assert.equal(waiting(r, key).rung, 1);
  } finally {
    r.dispose();
  }
});

test("Too easy passes the rung on the user's word, keeps the unused item as a spare, writes the next rung's item, and records no result", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    const unused = waiting(r, key);
    const effect = tooEasy(deps(r), entry(r, key).id);
    assert.deepEqual([effect.rungPassed, effect.rungAfter, effect.mastered, effect.spareItemId], [1, 2, false, unused.id]);
    const kept = itemsOfEntry(r.f.study.db, entry(r, key).id)[0]!;
    assert.deepEqual([kept.spare, kept.state, kept.rung], [true, "written", 1], "the unused item is kept as a spare for rung 1");
    assert.equal(waitingItem(r.f.study.db, entry(r, key).id), null, "a spare is not the entry's next item");
    assert.deepEqual([entry(r, key).phase, entry(r, key).rung], ["climbing", 2]);
    assert.equal(attemptsOf(r.f.study.db, entry(r, key).id).length, 0, "the user's word is not a result");
    assert.deepEqual(wordsOf(r.f.study.db, entry(r, key).id).map((w) => [w.kind, w.rung, w.itemId]), [["too_easy", 1, unused.id]]);
    // A judgement of the spare that comes back after the move counts nothing, so the entry never moves up twice for one answer.
    assert.throws(() => recordResult(deps(r), { itemId: unused.id, outcome: "pass" }), /You moved on from this problem/);
    assert.equal(entry(r, key).rung, 2);
    r.writer.enqueue([entry(r, key).id]);
    await r.writer.idle();
    assert.equal(waiting(r, key).rung, 2, "the next rung's item was written");
    // Pressed again on the next rung, from the top rung: mastered. By Too easy alone, the FSRS state is one Good review on that day.
    const top = tooEasy(deps(r), entry(r, key).id);
    assert.equal(top.mastered, true);
    assert.deepEqual(entry(r, key).memory, startMemory(dayNumber(today(r))));
    assert.throws(() => tooEasy(deps(r), entry(r, key).id), PracticeRefused, "a mastered skill has I know this, not Too easy");
  } finally {
    r.dispose();
  }
});

test("Too easy works on an entry whose first item is an outside problem's name and link, and refuses an entry that is not there", async () => {
  const r = await writtenRig();
  try {
    const id = entry(r, "binary-search").id;
    // Binary search's ladder is planned and its first item is its name and link: a spare like any other.
    const effect = tooEasy(deps(r), id);
    assert.equal(typeof effect.spareItemId, "number");
    assert.throws(() => tooEasy(deps(r), 999_999), PracticeRefused);
  } finally {
    r.dispose();
  }
});

test("a finished or set-aside item cannot be finished again, and a broken problem is set aside with its reason", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    const item = waiting(r, key);
    setItemAside(deps(r), item.id, "the figure is missing");
    assert.deepEqual([itemsOfEntry(r.f.study.db, entry(r, key).id)[0]!.state, itemsOfEntry(r.f.study.db, entry(r, key).id)[0]!.stateReason], ["set_aside", "the figure is missing"]);
    assert.throws(() => recordResult(deps(r), { itemId: item.id, outcome: "pass" }), PracticeRefused);
    await next(r, key);
    assert.equal(waiting(r, key).rung, 1, "nothing counted, so the replacement is for the same rung");
    assert.equal(waiting(r, key).slot, 1, "a problem the app wrote is written anew in the same place");
  } finally {
    r.dispose();
  }
});

// ---- Upkeep --------------------------------------------------------------------------------------------------------------

test("a mastered entry is due on the first study day recall falls to its target: at 0.85 and at 0.95, and never the day it was practised", () => {
  const start = startMemory(0);
  // Review's model at its defaults: the first gap after one Good review is 16 days at 0.85 (this is what review-memory.test.ts also reads).
  // The design's hand-worked "about 4 days" is not what FSRS-7's default curve gives; see the report.
  const medium = nextUpkeepDay(start, 0.85, 0);
  const amazing = nextUpkeepDay(start, 0.95, 0);
  assert.equal(dayNumber(medium) - 0, 16);
  assert.equal(dayNumber(amazing) - 0, 1);
  assert.ok(recallOn(start, dayNumber(medium)) <= 0.85 && recallOn(start, dayNumber(medium) - 1) > 0.85, "the first day at or below the target");
  assert.ok(recallOn(start, dayNumber(amazing)) <= 0.95);
  assert.ok(dayNumber(amazing) >= 1, "never the day it was practised");
  // The later gaps grow, and a higher target brings every one sooner.
  for (const target of [0.85, 0.95]) {
    let memory = start;
    const gaps: number[] = [];
    for (let i = 0; i < 3; i++) {
      const due = dueDay(memory, target);
      gaps.push(due - memory.moved);
      memory = afterRating(memory, due, "good");
    }
    assert.ok(gaps[0]! < gaps[1]! && gaps[1]! < gaps[2]!, `${target}: ${gaps.join(", ")}`);
  }
  // Practice's own θ moves the day: a faster forgetter comes due sooner.
  assert.ok(dayNumber(nextUpkeepDay(start, 0.85, 1)) < dayNumber(medium));
});

/** A mastered entry practised on the day it is opened: Binary search by Too easy twice, Two pointers by two passes. Returns the rig, a day on. */
async function masteredRig(): Promise<PracticeRig> {
  const r = await writtenRig();
  const key = "two-pointers";
  pass(r, key);
  await next(r, key);
  pass(r, key);
  await next(r, key);
  assert.equal(entry(r, key).phase, "mastered");
  assert.ok(waitingItem(r.f.study.db, entry(r, key).id) !== null, "a mastered entry has its next item written");
  return r;
}

test("upkeep: only the first result of a study day counts; a clean pass is Good, after hints Hard, not yet and Give up Again, Study nothing", async () => {
  const r = await masteredRig();
  try {
    const key = "two-pointers";
    const id = entry(r, key).id;
    const mastered = entry(r, key).memory!;
    goDays(r, 20);
    assert.equal(waiting(r, key).rung, 2, "an upkeep item is on the top rung");
    // Study counts nothing: the state does not move and the entry stays due.
    const studied = recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "pass", studied: true });
    assert.deepEqual([studied.countedAs, studied.movedFsrs], ["study", false]);
    assert.deepEqual(entry(r, key).memory, mastered);
    await next(r, key);
    // After hints: Hard. The recall FSRS gave just before is recorded.
    const hard = recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "pass", hints: true });
    assert.deepEqual([hard.countedAs, hard.movedFsrs, hard.needsChoice, hard.phaseAfter], ["assisted", true, false, "mastered"]);
    const attempt = attemptsOf(r.f.study.db, id).at(-1)!;
    assert.deepEqual([attempt.rating, attempt.phase, attempt.movedFsrs], ["hard", "mastered", true]);
    assert.equal(attempt.recallBefore, recallOn(mastered, dayNumber(today(r)), 0));
    assert.deepEqual(entry(r, key).memory, afterRating(mastered, dayNumber(today(r)), "hard"));
    const afterHard = entry(r, key).memory;
    assert.ok(dayNumber(nextUpkeepDay(afterHard!, 0.85, 0)) > dayNumber(today(r)), "never due the day it was practised");
    // A second result the same day counts nothing, even a miss.
    await next(r, key);
    const second = recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "miss" });
    assert.deepEqual([second.countedAs, second.movedFsrs], ["miss", false]);
    assert.deepEqual(entry(r, key).memory, afterHard);
    // Another day: a miss is Again, a lapse: due the next day.
    goDays(r, 6);
    await next(r, key);
    const miss = recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "gave_up" });
    assert.equal(miss.movedFsrs, true);
    assert.equal(attemptsOf(r.f.study.db, id).at(-1)?.rating, "again");
    assert.equal(entry(r, key).memory?.relearn, true);
    assert.equal(nextUpkeepDay(entry(r, key).memory!, 0.85, 0), studyDayOf(new Date(r.f.now.value.getTime() + DAY_MS)));
    // The entry stays mastered through every result: only the user sends it down.
    assert.equal(entry(r, key).phase, "mastered");
    // Early upkeep counts: a clean pass the next day, long before it is due, is a Good review.
    goDays(r, 1);
    await next(r, key);
    const early = recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "pass" });
    assert.equal(early.movedFsrs, true);
    assert.equal(attemptsOf(r.f.study.db, id).at(-1)?.rating, "good");
  } finally {
    r.dispose();
  }
});

test("Practice's own θ is fitted from upkeep results only, starts where Review's starts, and Review's fit never sees it", async () => {
  const r = await masteredRig();
  try {
    const key = "two-pointers";
    const db = r.f.study.db;
    goDays(r, 3);
    assert.equal(currentPracticeFit(db, today(r)).theta, 0, "no upkeep result yet: θ is where Review's starts");
    // The climb's results are not in the fit.
    assert.equal(attemptsOf(db, entry(r, key).id).length, 2);
    // A miss of an entry that should still be remembered says the user forgets faster than the defaults: θ moves up.
    recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "miss" });
    const after = currentPracticeFit(db, today(r));
    assert.ok(after.theta > 0, `θ after a miss: ${after.theta}`);
    // The next morning's fit is saved, and is what the day starts from.
    goDays(r, 1);
    const morning = currentPracticeFit(db, today(r));
    assert.equal(morning.theta, after.theta);
    assert.ok((db.prepare("SELECT COUNT(*) AS n FROM practice_theta").get() as { n: number }).n >= 1);
    // Review's own θ is untouched.
    assert.equal(currentFit(db, today(r)).theta, 0);
  } finally {
    r.dispose();
  }
});

test("I know this is a Good review today on the user's word, kept with the state before so Undo can put it back, and left out of θ", async () => {
  const r = await masteredRig();
  try {
    const key = "two-pointers";
    const db = r.f.study.db;
    const before = entry(r, key).memory!;
    const item = waiting(r, key);
    goDays(r, 20);
    const known = knowThis(deps(r), entry(r, key).id);
    assert.equal(known.movedFsrs, true);
    assert.deepEqual(entry(r, key).memory, afterRating(before, dayNumber(today(r)), "good"));
    assert.deepEqual(wordsOf(db, entry(r, key).id).map((w) => [w.kind, w.fsrsBefore]), [["know_this", before]]);
    assert.equal(waiting(r, key).id, item.id, "the waiting item stays for the next upkeep");
    assert.equal(attemptsOf(db, entry(r, key).id).length, 2, "it is not a result");
    assert.equal(currentPracticeFit(db, today(r)).theta, 0, "and not in the fit");
    // A result the same day counts nothing after it (the state already moved today).
    const word = wordsOf(db, entry(r, key).id).at(-1)!;
    undoKnowThis(deps(r), word.id);
    assert.deepEqual(entry(r, key).memory, before, "Undo puts the state back");
    assert.throws(() => undoKnowThis(deps(r), word.id), PracticeRefused, "it can be undone once");
    // Pressed again, and then something moves the state on: no Undo any more.
    const again = knowThis(deps(r), entry(r, key).id);
    goDays(r, 30);
    recordResult(deps(r), { itemId: waiting(r, key).id, outcome: "pass" });
    assert.throws(() => undoKnowThis(deps(r), again.wordId), PracticeRefused);
    // It is for a mastered skill; a climbing one has Too easy.
    assert.throws(() => knowThis(deps(r), entry(r, "binary-search").id), PracticeRefused);
  } finally {
    r.dispose();
  }
});

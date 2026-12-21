// Review's day plan (milestone 2a, step 2): the packing (put-first first, shares by weight, an unused share
// passed on, Very Low only when all else fits, yesterday's misses first, leftovers carried), the quiz's turns,
// the time formula, and the plan made from the record: the limit across two visits and one plan a day.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { notePath } from "../src/core/notes/paths.ts";
import type { StudyDb } from "../src/core/db.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { heldMinutes } from "../src/core/review/answers.ts";
import { addDays } from "../src/core/review/days.ts";
import { packDay, turnOrder, type PackCandidate, type PackSubject } from "../src/core/review/pack.ts";
import { buildDayPlan, dayPlanFor, remainingOf, taughtToday } from "../src/core/review/plan.ts";
import { loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { AVERAGE_WORDS, DEFAULT_TIMING, MAX_ANSWER_SECONDS, blend, factorsOf, fitTiming, levelOf, plannedMinutes, plannedSeconds, subjectAverageMinutes, wordsOf, type TimeSample } from "../src/core/review/timing.ts";
import type { Question } from "../src/shared/lesson.ts";
import { addGoal, addQuestion, addSubject, ask, pickQuestion, sameMinutes, setMinutes, setPriority, startConcept } from "./helpers/review-fixture.ts";
import { writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy } from "./helpers/temp.ts";

// ---- The packing ------------------------------------------------------------------------------------

const SUBJECTS = new Map<string, PackSubject>([
  ["a", { weight: 3, rank: 1 }],
  ["b", { weight: 2, rank: 2 }],
  ["c", { weight: 1, rank: 3 }],
  ["v", { weight: 0, rank: 4 }],
  ["p", { weight: 1, rank: 5 }],
]);

function cand(noteId: string, over: Partial<PackCandidate> = {}): PackCandidate {
  return { noteId, subject: noteId.split("-")[0] as string, relearn: false, recall: 0.8, target: 0.85, minutes: 1, teachingRank: Number(noteId.split("-")[1]), ...over };
}

const many = (subject: string, n: number, over: Partial<PackCandidate> = {}): PackCandidate[] => Array.from({ length: n }, (_, i) => cand(`${subject}-${i + 1}`, over));
/** The note ids of the first `n` candidates of each subject: what a put-first goal that covers all of those subjects gives the packer. */
const firstOf = (n: number, ...subjects: string[]): Set<string> => new Set(subjects.flatMap((s) => many(s, n).map((c) => c.noteId)));
const countOf = (ids: readonly string[], subject: string): number => ids.filter((id) => id.startsWith(`${subject}-`)).length;

test("when everything fits, everything is asked", () => {
  const r = packDay({ candidates: [...many("a", 3), ...many("b", 2), ...many("v", 1)], subjects: SUBJECTS, putFirst: new Set(), room: 6 });
  assert.equal(r.order.length, 6);
  assert.deepEqual(r.leftOut, []);
  assert.equal(r.shares.size, 0, "a day that holds everything has no shares");
});

test("on a full day the minutes are shared between subjects by their weight", () => {
  const r = packDay({ candidates: [...many("a", 10), ...many("b", 10), ...many("c", 10)], subjects: SUBJECTS, putFirst: new Set(), room: 12 });
  assert.equal(r.order.length, 12);
  assert.deepEqual([countOf(r.order, "a"), countOf(r.order, "b"), countOf(r.order, "c")], [6, 4, 2], "3:2:1 of 12 minutes");
  assert.deepEqual([...r.shares], [["a", 6], ["b", 4], ["c", 2]]);
  assert.equal(r.leftOut.length, 18);
});

test("a share a subject does not use passes to the others, by weight", () => {
  // b has only one candidate: the 11 minutes it leaves go to a and c, 3:1 (8.25 and 2.75), and the minute that is left, which neither
  // holds in its share, goes to the heavier a.
  const r = packDay({ candidates: [...many("a", 10), ...many("b", 1), ...many("c", 10)], subjects: SUBJECTS, putFirst: new Set(), room: 12 });
  assert.equal(countOf(r.order, "b"), 1);
  assert.equal(countOf(r.order, "a"), 9);
  assert.equal(countOf(r.order, "c"), 2);
  assert.equal(r.order.length, 12, "no minute is wasted");
  // With one subject alone, all the room is its.
  const alone = packDay({ candidates: many("c", 10), subjects: SUBJECTS, putFirst: new Set(), room: 7 });
  assert.equal(alone.order.length, 7);
});

test("a candidate that does not fit is passed over and the next one tried; a room that fits no one asks no one", () => {
  const r = packDay({ candidates: [cand("a-1", { minutes: 5, recall: 0.1 }), cand("a-2", { minutes: 1, recall: 0.5 }), cand("a-3", { minutes: 1, recall: 0.6 })], subjects: SUBJECTS, putFirst: new Set(), room: 3 });
  assert.deepEqual(r.order, ["a-2", "a-3"].sort((x, y) => (x === "a-2" ? -1 : y === "a-2" ? 1 : 0)), "the 5-minute one is passed over");
  assert.deepEqual(r.leftOut, ["a-1"]);
  assert.deepEqual(packDay({ candidates: many("a", 3, { minutes: 2 }), subjects: SUBJECTS, putFirst: new Set(), room: 1 }).order, []);
  assert.deepEqual(packDay({ candidates: many("a", 3), subjects: SUBJECTS, putFirst: new Set(), room: 0 }).order, []);
});

test("a day with minutes left that no single share holds still asks what fits in them", () => {
  const r = packDay({ candidates: [cand("a-1", { minutes: 6 }), cand("b-1", { minutes: 6 })], subjects: SUBJECTS, putFirst: new Set(), room: 10 });
  assert.deepEqual(r.order, ["a-1"], "the higher-weighted subject takes the room that neither share held");
  assert.deepEqual(r.leftOut, ["b-1"]);
});

test("Very Low is asked only when everything else fits, in the put-first part too", () => {
  const vl = (n: number, minutes = 1): PackCandidate[] => many("v", n, { minutes });
  // Room 8, a needs 8: Very Low gets nothing, though it is more urgent.
  const full = packDay({ candidates: [...many("a", 4, { minutes: 2 }), ...vl(1, 2).map((c) => ({ ...c, recall: 0.1 }))], subjects: SUBJECTS, putFirst: new Set(), room: 8 });
  assert.equal(countOf(full.order, "v"), 0);
  assert.equal(full.order.length, 4);
  // Room 7 after a's three: 1 minute is left, so a 1-minute Very Low fits and a 2-minute one does not.
  assert.equal(countOf(packDay({ candidates: [...many("a", 3, { minutes: 2 }), ...vl(1, 1)], subjects: SUBJECTS, putFirst: new Set(), room: 7 }).order, "v"), 1);
  assert.equal(countOf(packDay({ candidates: [...many("a", 3, { minutes: 2 }), ...vl(1, 2)], subjects: SUBJECTS, putFirst: new Set(), room: 7 }).order, "v"), 0);
  // Everything fits: Very Low is asked, last.
  const all = packDay({ candidates: [...many("a", 2), ...vl(2)], subjects: SUBJECTS, putFirst: new Set(), room: 4 });
  assert.deepEqual(all.order, ["a-1", "a-2", "v-1", "v-2"]);
  // A Very Low subject under a put-first goal still waits for the weighted subjects of both parts.
  const first = packDay({ candidates: [...many("v", 3), ...many("a", 3)], subjects: SUBJECTS, putFirst: firstOf(3, "v"), room: 3 });
  assert.deepEqual(first.order, ["a-1", "a-2", "a-3"], "a takes the room before the put-first Very Low");
  assert.deepEqual(first.leftOut, ["v-1", "v-2", "v-3"]);
});

test("the put-first part is packed first, the rest takes what is left, and what the part leaves is the rest's", () => {
  // p's goal is put first: 3 of its 5 candidates take the 3 minutes, though a is the heavier subject.
  const r = packDay({ candidates: [...many("p", 5), ...many("a", 5)], subjects: SUBJECTS, putFirst: firstOf(5, "p"), room: 3 });
  assert.deepEqual(r.order, ["p-1", "p-2", "p-3"]);
  assert.deepEqual(r.leftOut.slice(0, 2), ["p-4", "p-5"], "the put-first leftovers are the most urgent leftovers");
  // The put-first part has only 2 candidates: the rest takes the other minutes.
  const spare = packDay({ candidates: [...many("p", 2), ...many("a", 5)], subjects: SUBJECTS, putFirst: firstOf(2, "p"), room: 5 });
  assert.deepEqual(spare.order, ["p-1", "p-2", "a-1", "a-2", "a-3"]);
  // Two put-first subjects share the part by weight; the quiz serves the whole part first.
  const two = packDay({ candidates: [...many("a", 5), ...many("b", 5), ...many("c", 5)], subjects: SUBJECTS, putFirst: firstOf(5, "a", "b"), room: 5 });
  assert.deepEqual([countOf(two.order, "a"), countOf(two.order, "b"), countOf(two.order, "c")], [3, 2, 0]);
});

test("inside a subject's share yesterday's misses come first, then the furthest below target, then teaching order", () => {
  const r = packDay({
    candidates: [
      cand("a-1", { recall: 0.84 }),
      cand("a-2", { recall: 0.6 }),
      cand("a-3", { recall: 0.84, relearn: true }),
      cand("a-4", { recall: 0.6, teachingRank: 0 }),
      cand("a-5", { recall: 0.7, relearn: true, target: 0.95 }),
    ],
    subjects: SUBJECTS,
    putFirst: new Set(),
    room: 5,
  });
  assert.deepEqual(r.order, ["a-5", "a-3", "a-4", "a-2", "a-1"]);
  const cut = packDay({ candidates: [cand("a-1", { recall: 0.5 }), cand("a-2", { relearn: true, recall: 0.84 })], subjects: SUBJECTS, putFirst: new Set(), room: 1 });
  assert.deepEqual(cut.order, ["a-2"], "a miss beats a concept that has fallen further");
});

test("the quiz's subjects take turns in proportion to their shares, the higher-ranked first and breaking ties", () => {
  const groups = new Map<string, PackCandidate[]>([["a", many("a", 5)], ["b", many("b", 5)]]);
  const subjects = new Map<string, PackSubject>([["a", { weight: 3, rank: 1 }], ["b", { weight: 2, rank: 2 }]]);
  assert.deepEqual(turnOrder(groups, subjects).map((id) => id[0]), ["a", "b", "a", "a", "b", "a", "b", "a", "b", "b"], "60:40: A, B, A, A, B...");
  // A subject that runs out drops out of the turns.
  const short = new Map<string, PackCandidate[]>([["a", many("a", 1)], ["b", many("b", 3)]]);
  assert.deepEqual(turnOrder(short, subjects).map((id) => id[0]), ["a", "b", "b", "b"]);
  // Equal weights alternate, the higher-ranked first.
  const even = turnOrder(new Map([["a", many("a", 2)], ["b", many("b", 2)]]), new Map([["a", { weight: 2, rank: 2 }], ["b", { weight: 2, rank: 1 }]]));
  assert.deepEqual(even.map((id) => id[0]), ["b", "a", "b", "a"]);
});

// ---- The time formula -------------------------------------------------------------------------------

function pick(words: number, over: Partial<Question> = {}): Question {
  const q = pickQuestion("cd-01").question;
  return { ...q, stem: Array.from({ length: words }, () => "w").join(" "), body: { format: "pick", options: [{ id: "o1", text: "x", right: true, feedback: "f" }, { id: "o2", text: "y", right: false, feedback: "f", lure: "other" }] }, ...over };
}

test("a question's time is a base plus a time for each word, adjusted by format, subject and level, starting at about 45 seconds for an average question", () => {
  assert.equal(plannedSeconds(DEFAULT_TIMING, { words: AVERAGE_WORDS, format: "pick", subject: "cd", level: "Recognize" }), 45);
  assert.equal(subjectAverageMinutes(DEFAULT_TIMING, "cd"), 0.75);
  assert.equal(wordsOf(pick(10)), 12, "the stem and the options are counted");
  assert.equal(wordsOf({ ...pick(10), stem: `${pick(10).stem}\n\n![The array [2, 3, 6] with its middle value marked](figure:f1)` }), 12, "a figure's words are not read, so not counted");
  assert.equal(levelOf(pick(1, { kind: "say what it is" }), "Apply"), "Recognize");
  assert.equal(levelOf(pick(1, { kind: "explain why" }), "Recognize"), "Understand");
  assert.equal(levelOf({ ...pick(1), kind: undefined as never }, "Recognize"), "Recognize", "with no kind label the concept's depth decides");
  assert.equal(levelOf({ ...pick(1), kind: undefined as never }, "Apply"), "Understand", "an Apply concept is asked at Understand");
  assert.equal(plannedMinutes(DEFAULT_TIMING, factorsOf(pick(100), "cd", "Understand")) * 60, 15 + 0.3 * 102);
});

test("each part of the formula moves toward the user's own times by n / (n + 20), and one answer counts as at most 3 minutes", () => {
  assert.equal(blend(10, 30, 0), 10);
  assert.equal(blend(10, 30, 20), 20, "halfway after 20 answers");
  assert.equal(fitTiming([]), DEFAULT_TIMING);

  // The user answers twice as fast as the default on every question: 20 answers move the fit halfway.
  const sample = (words: number, over: Partial<TimeSample> = {}): TimeSample => ({ words, format: "pick", subject: "cd", level: "Recognize", seconds: (15 + 0.3 * words) / 2, ...over });
  const samples = Array.from({ length: 20 }, (_, i) => sample(40 + i * 5));
  const fit = fitTiming(samples);
  assert.equal(fit.n, 20);
  assert.ok(Math.abs(fit.baseSeconds - blend(15, 7.5, 20)) < 1e-9, `base ${fit.baseSeconds}`);
  assert.ok(Math.abs(fit.secondsPerWord - blend(0.3, 0.15, 20)) < 1e-9, `per word ${fit.secondsPerWord}`);
  assert.ok(Math.abs((fit.format["pick"] as number) - 1) < 1e-9, "a format whose answers match the line has no effect");
  assert.ok(plannedSeconds(fit, { words: 100, format: "pick", subject: "cd", level: "Recognize" }) < 45);

  // A format the user is slow at gets a factor above 1, held back by how few answers there are.
  const mixed = fitTiming([...Array.from({ length: 20 }, (_, i) => sample(30 + i)), ...Array.from({ length: 4 }, (_, i) => sample(30 + i, { format: "match", seconds: 3 * (15 + 0.3 * (30 + i)) }))]);
  assert.ok((mixed.format["match"] as number) > 1, `match factor ${mixed.format["match"]}`);
  assert.ok((mixed.format["match"] as number) < 3, "4 answers do not carry it all the way");

  // A break does not skew the fit: a 10-minute answer counts as 3.
  const slow = fitTiming([sample(60, { seconds: 600 })]);
  const capped = fitTiming([sample(60, { seconds: MAX_ANSWER_SECONDS })]);
  assert.deepEqual(slow, capped);
  assert.ok(slow.baseSeconds + slow.secondsPerWord * 60 < 600 / 2, "a single answer moves the fit only by 1/21");
});

// ---- The plan from the record ------------------------------------------------------------------------

const LONG_AGO = "2026-10-01";
const TODAY = "2026-12-15";
const dayAfter = (n: number): string => addDays(TODAY, n);

/** Subjects cd (Medium) and sd (High) with six concepts each, started long ago so that all are overdue today; 4.5 minutes a day. */
function planStudy(minutes = 4.5) {
  const s = tempStudy();
  addSubject(s.db, "cd", "medium");
  addSubject(s.db, "sd", "high");
  for (const code of ["cd", "sd"]) {
    for (let i = 1; i <= 6; i++) startConcept(s.db, `${code}-0${i}`, LONG_AGO, { subject: code, position: i });
  }
  setMinutes(s.db, sameMinutes(minutes));
  return { s, deps: { db: s.db, studyDir: s.dir, clock: () => new Date(`${TODAY}T12:00:00Z`) } };
}

test("Review has no plan until the user has set their minutes", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd");
    startConcept(s.db, "cd-01", LONG_AGO);
    assert.deepEqual(dayPlanFor({ db: s.db, studyDir: s.dir }, TODAY), { ready: false, reason: "minutes_not_set" });
    setMinutes(s.db, sameMinutes(10));
    assert.equal(dayPlanFor({ db: s.db, studyDir: s.dir }, TODAY).ready, true);
  } finally {
    s.dispose();
  }
});

test("the day's plan packs the due concepts into the minutes by weight, with a trace of each candidate", () => {
  const { s, deps } = planStudy();
  try {
    const result = dayPlanFor(deps, TODAY);
    assert.ok(result.ready);
    const plan = result.plan;
    // Each question is the subject's average, 0.75 minutes; 4.5 minutes hold 6.
    assert.equal(plan.limitMinutes, 4.5);
    assert.equal(plan.roomMinutes, 4.5);
    assert.equal(plan.order.length, 6);
    assert.equal(plan.order.filter((id) => id.startsWith("sd-")).length, 4, "High (3) against Medium (2): 4 and 2 of 6");
    assert.equal(plan.order.filter((id) => id.startsWith("cd-")).length, 2);
    assert.equal(plan.leftOut.length, 6);
    assert.equal(plan.trace.length, 12);
    const first = plan.trace.find((t) => t.noteId === plan.order[0]);
    assert.equal(first?.place, 1);
    assert.equal(first?.fit, true);
    assert.equal(first?.minutes, 0.75);
    assert.equal(first?.minutesFromQuestion, false, "no question is written yet: the subject's average stands in");
    assert.ok((first?.target ?? 0) >= 0.85 && (first?.recall ?? 1) < (first?.target ?? 0), "due: recall at or below its target");
    assert.ok(first?.dueDay !== undefined && first.dueDay <= TODAY);
    assert.equal(plan.trace.find((t) => t.noteId === plan.leftOut[0])?.fit, false);
    assert.equal(plan.trace.find((t) => t.noteId === plan.leftOut[0])?.place, null);
    assert.equal(plan.putFirstOverLimit, false);

    // A written question's own length is held instead of the average: 160 words of stem take 15 + 0.3 × 162 seconds.
    addQuestion(s.db, "sd-01", { stem: Array.from({ length: 160 }, () => "w").join(" ") });
    setPriority(s.db, "sd", "high", 9); // a change of rank makes the plan again
    const again = dayPlanFor(deps, TODAY);
    assert.ok(again.ready);
    const long = again.plan.trace.find((t) => t.noteId === "sd-01");
    assert.equal(long?.minutesFromQuestion, true);
    assert.ok(Math.abs((long?.minutes ?? 0) - (15 + 0.3 * 169) / 60) < 0.01, `${long?.minutes}`);
  } finally {
    s.dispose();
  }
});

test("the plan is made once a day and again only after a change it depends on; the old plan is kept, replaced", () => {
  const { s, deps } = planStudy();
  try {
    const first = dayPlanFor(deps, TODAY);
    assert.ok(first.ready);
    const same = dayPlanFor(deps, TODAY);
    assert.ok(same.ready);
    assert.equal(same.planId, first.planId, "nothing changed: the day's plan stands");

    // Each of these makes a new plan at the next opening.
    const changes: [string, () => void][] = [
      ["a subject's priority", () => setPriority(s.db, "cd", "low")],
      ["a subject's rank", () => s.db.prepare("UPDATE subjects SET rank = 9 WHERE code = 'sd'").run()],
      ["a goal", () => void addGoal(s.db, { dueDate: addDays(TODAY, 30), level: "good", subjects: ["cd"] })],
      ["the day's minutes", () => setMinutes(s.db, sameMinutes(9))],
      ["a concept started", () => startConcept(s.db, "sd-07", LONG_AGO, { subject: "sd", position: 7 })],
      ["a skip", () => s.db.prepare("INSERT INTO concept_targets (note_id, changed_at, study_day, kind, skip_offset) VALUES ('cd-01', '2026-12-15T10:00:00Z', ?, 'skip', 0.03)").run(TODAY)],
      ["\"The key is wrong\"", () => s.db.prepare("UPDATE review_answers SET key_wrong = 1 WHERE id = (SELECT MIN(id) FROM review_answers)").run()],
      ["a question that could not be written", () => s.db.prepare("INSERT INTO review_question_failures (note_id, study_day, failed_at, outcome, message) VALUES ('cd-02', ?, 'x', 'refused_shape', 'refused twice')").run(TODAY)],
      ["a due day worked out again, away from today", () => s.db.prepare("UPDATE concept_starts SET due_day = ? WHERE note_id = 'sd-05'").run(addDays(TODAY, 5))],
    ];
    ask(s.db, "cd-06", addDays(TODAY, -3), "pass"); // an answer for the key-wrong change to take out
    let last = (dayPlanFor(deps, TODAY) as { planId: number }).planId;
    for (const [what, change] of changes) {
      change();
      const next = dayPlanFor(deps, TODAY);
      assert.ok(next.ready);
      assert.notEqual(next.planId, last, `${what} makes a new plan`);
      last = next.planId;
    }
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM review_plans WHERE state = 'current'").get()?.["n"], 1);
    assert.ok((s.db.prepare("SELECT COUNT(*) AS n FROM review_plans WHERE state = 'replaced'").get() as { n: number }).n >= changes.length);

    // Answering a question changes no plan: the plan is the day's.
    const before = (dayPlanFor(deps, TODAY) as { planId: number }).planId;
    ask(s.db, "sd-02", TODAY, "pass");
    assert.equal((dayPlanFor(deps, TODAY) as { planId: number }).planId, before);
  } finally {
    s.dispose();
  }
});

test("a note rewritten makes a new plan: the plan keeps the fingerprint of each note it asked", async () => {
  const s = tempStudy();
  try {
    const store = await NoteStore.open(s.dir, s.db, () => new Date(`${TODAY}T12:00:00Z`));
    await writeFixtureNotes(s.dir, store);
    addSubject(s.db, "cd", "medium");
    startConcept(s.db, "cd-01", LONG_AGO, { subject: "cd", position: 1 });
    setMinutes(s.db, sameMinutes(10));
    const deps = { db: s.db, studyDir: s.dir, clock: () => new Date(`${TODAY}T12:00:00Z`) };
    const first = dayPlanFor(deps, TODAY);
    assert.ok(first.ready);
    assert.deepEqual(first.plan.order, ["cd-01"]);
    assert.deepEqual(Object.keys(first.plan.noteHashes), ["cd-01"]);
    assert.equal((dayPlanFor(deps, TODAY) as { planId: number }).planId, first.planId);
    writeFileSync(notePath(s.dir, "cd-01"), "A rewritten note.", "utf8");
    const second = dayPlanFor(deps, TODAY);
    assert.ok(second.ready);
    assert.notEqual(second.planId, first.planId);
    assert.notEqual(second.plan.noteHashes["cd-01"], first.plan.noteHashes["cd-01"]);
  } finally {
    s.dispose();
  }
});

test("the limit is the day's, across visits: what was shown is held, a shown question comes first at no charge, a plan made again packs the room left", () => {
  const { s, deps } = planStudy(4.5);
  try {
    const first = dayPlanFor(deps, TODAY);
    assert.ok(first.ready);
    const asked = first.plan.order;
    assert.equal(asked.length, 6);

    // Visit 1: three questions are shown; two are answered, one is left shown and not answered.
    const [one, two, three] = asked as [string, string, string];
    ask(s.db, one, TODAY, "pass", { minutes: 0.75 });
    ask(s.db, two, TODAY, "miss", { minutes: 0.75 });
    ask(s.db, three, TODAY, null, { minutes: 0.75 });
    assert.equal(heldMinutes(s.db, TODAY), 2.25);

    // Visit 2, nothing changed: the same plan, with what is left of it.
    const second = dayPlanFor(deps, TODAY);
    assert.ok(second.ready);
    assert.equal(second.planId, first.planId);
    const left = remainingOf(s.db, second.plan);
    assert.deepEqual(left.carried, [three], "the shown question comes first");
    assert.deepEqual(left.queue, asked.slice(3), "then the planned ones not yet shown");
    assert.equal(heldMinutes(s.db, TODAY), 2.25, "coming back charges nothing again");

    // Something changes: the plan is made again over the room left (4.5 less 2.25), without the questions already shown.
    setPriority(s.db, "cd", "max");
    const third = dayPlanFor(deps, TODAY);
    assert.ok(third.ready);
    assert.equal(third.plan.heldMinutes, 2.25);
    assert.equal(third.plan.roomMinutes, 2.25);
    assert.deepEqual(third.plan.carried, [three]);
    assert.equal(third.plan.order.length, 3, "2.25 minutes hold three more");
    for (const id of [one, two, three]) assert.ok(!third.plan.order.includes(id), `${id} is not asked again`);

    // Lowering the limit after using it up plans nothing more.
    setMinutes(s.db, sameMinutes(2));
    const lowered = dayPlanFor(deps, TODAY);
    assert.ok(lowered.ready);
    assert.equal(lowered.plan.roomMinutes, 0);
    assert.deepEqual(lowered.plan.order, []);
    assert.deepEqual(lowered.plan.carried, [three], "a shown question still comes first");
  } finally {
    s.dispose();
  }
});

test("a skipped concept is out for the day but stays due; what the limit left out waits, ranked again with tomorrow's due reviews", () => {
  const { s, deps } = planStudy(4.5);
  try {
    const first = dayPlanFor(deps, TODAY);
    assert.ok(first.ready);
    const skipped = first.plan.order[0] as string;
    const answered = first.plan.order[1] as string;
    const waiting = first.plan.leftOut.slice(0, 2);
    const id = ask(s.db, skipped, TODAY, null);
    s.db.prepare("UPDATE review_answers SET outcome = 'skipped' WHERE id = ?").run(id);
    ask(s.db, answered, TODAY, "pass");
    // The plan made again leaves the skipped concept out and counts the cut with its reason.
    setPriority(s.db, "cd", "high");
    const again = dayPlanFor(deps, TODAY);
    assert.ok(again.ready);
    assert.ok(!again.plan.order.includes(skipped));
    assert.ok(!again.plan.leftOut.includes(skipped), "a skipped concept stays out, Keep going included (RD-21)");
    assert.equal(again.plan.cuts.skipped_today, 1);
    assert.equal(again.plan.trace.find((t) => t.noteId === skipped)?.cut, "skipped_today");
    assert.deepEqual(remainingOf(s.db, again.plan).leftOut.some((l) => l === skipped), false);

    // Tomorrow the concepts the limit left out are still due, with the new day's reviews, and the skipped one with them.
    const tomorrow = dayPlanFor({ ...deps, clock: () => new Date(`${dayAfter(1)}T12:00:00Z`) }, dayAfter(1));
    assert.ok(tomorrow.ready);
    const candidates = new Set(tomorrow.plan.trace.map((t) => t.noteId));
    for (const w of waiting) assert.ok(candidates.has(w), `${w} is ranked again tomorrow`);
    assert.ok(candidates.has(skipped), "its skip took nothing from its schedule");
    assert.ok(!candidates.has(answered), "the one answered today is not due");
    assert.equal(tomorrow.plan.heldMinutes, 0);
  } finally {
    s.dispose();
  }
});

test("a concept taught today, one whose question could not be written, and one in an Off subject or at the Reference depth are not asked", () => {
  const { s, deps } = planStudy(100);
  try {
    // A second lesson on cd-01 finished today is help: its question is cut for the day.
    s.db
      .prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, finished_study_day) VALUES ('cd-01', 'h', ?, ?, '{}', '{}', 'finished', ?)")
      .run(`${TODAY}T09:00:00Z`, TODAY, TODAY);
    assert.deepEqual([...taughtToday(s.db, TODAY)], ["cd-01"]);
    s.db.prepare("INSERT INTO review_question_failures (note_id, study_day, failed_at, outcome, message) VALUES ('cd-02', ?, 'x', 'refused_shape', 'refused twice')").run(TODAY);
    s.db.prepare("INSERT INTO review_question_failures (note_id, study_day, failed_at, outcome, message) VALUES ('cd-03', ?, 'x', 'refused_shape', 'yesterday')").run(addDays(TODAY, -1));
    s.db.prepare("UPDATE plan_concepts SET depth = 'Reference' WHERE note_id = 'cd-04'").run();
    setPriority(s.db, "sd", "off");

    // A review-screen row of cd-05 is help too (RD-20); re-teaches are covered in review-conversation.test.ts.
    const missed = ask(s.db, "cd-05", addDays(TODAY, -2), "miss");
    s.db.prepare("INSERT INTO review_sessions (id, study_day, began_at, step, queue) VALUES (1, ?, 'x', 'ended', '[]')").run(TODAY);
    s.db.prepare("INSERT INTO review_rows (answer_id, note_id, session_id, seen_at, updated_at, shown_day) VALUES (?, 'cd-05', 1, 'x', 'x', ?)").run(missed, TODAY);
    assert.deepEqual([...taughtToday(s.db, TODAY)].sort(), ["cd-01", "cd-05"]);

    const r = dayPlanFor(deps, TODAY);
    assert.ok(r.ready);
    assert.deepEqual([...r.plan.order].sort(), ["cd-03", "cd-06"], "a failure of an earlier day does not count: the queue tries again");
    assert.deepEqual(r.plan.cuts, { answered_today: 0, skipped_today: 0, taught_today: 2, no_question: 1 });
    assert.equal(r.plan.trace.find((t) => t.noteId === "cd-02")?.cut, "no_question");
    assert.equal(r.plan.trace.some((t) => t.noteId === "cd-04" || t.noteId.startsWith("sd-")), false, "Reference and Off have no place in the plan");
    assert.equal(r.plan.leftOut.length, 0);
    assert.deepEqual(remainingOf(s.db, r.plan).unusable, [], "the plan was made after the failure, so it is not in the quiz at all");
  } finally {
    s.dispose();
  }
});

test("a put-first goal's subjects are asked first, and the plan records when that part alone passes the limit", () => {
  const { s, deps } = planStudy(3);
  try {
    addGoal(s.db, { dueDate: addDays(TODAY, 20), level: "strong", putFirst: true, subjects: ["cd"] });
    const r = dayPlanFor(deps, TODAY);
    assert.ok(r.ready);
    assert.deepEqual(r.plan.order.map((id) => id.slice(0, 2)), ["cd", "cd", "cd", "cd"], "the put-first subject takes the whole room though sd weighs more");
    assert.equal(r.plan.putFirstMinutes, 4.5);
    assert.equal(r.plan.putFirstOverLimit, true, "6 questions of 0.75 minutes pass a 3-minute limit");
    assert.ok(r.plan.trace.filter((t) => t.subject === "cd").every((t) => t.part === "put_first"));
    // The goal's day passes: the part is gone, and the subjects share by weight again.
    const later = dayPlanFor({ ...deps, clock: () => new Date(`${addDays(TODAY, 21)}T12:00:00Z`) }, addDays(TODAY, 21));
    assert.ok(later.ready);
    assert.equal(later.plan.putFirstOverLimit, false);
    assert.ok(later.plan.trace.every((t) => t.part !== "put_first"));
  } finally {
    s.dispose();
  }
});

test("yesterday's miss is asked first in its share and comes back the next day", () => {
  const { s, deps } = planStudy(100);
  try {
    // cd-04 was answered and missed yesterday: it is due today as a relearning review.
    ask(s.db, "cd-04", dayAfter(-1), "miss");
    const ctx = loadScheduleContext(s.db, TODAY);
    const sched = schedulesOf(ctx).get("cd-04");
    assert.equal(sched?.relearn, true);
    assert.equal(sched?.dueDay, TODAY);
    const r = dayPlanFor(deps, TODAY);
    assert.ok(r.ready);
    assert.equal(r.plan.order.filter((id) => id.startsWith("cd-"))[0], "cd-04", "first of its subject, though its teaching place is fourth");
    assert.equal(r.plan.trace.find((t) => t.noteId === "cd-04")?.relearn, true);

    // With room for one, the miss is the one asked.
    setMinutes(s.db, sameMinutes(0.75));
    setPriority(s.db, "sd", "off");
    const tight = dayPlanFor(deps, TODAY);
    assert.ok(tight.ready);
    assert.deepEqual(tight.plan.order, ["cd-04"]);
  } finally {
    s.dispose();
  }
});

test("buildDayPlan does not keep anything", () => {
  const { s, deps } = planStudy();
  try {
    const ctx = loadScheduleContext(s.db, TODAY);
    const plan = buildDayPlan(deps, ctx, schedulesOf(ctx));
    assert.ok(plan !== null);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM review_plans").get()?.["n"], 0);
  } finally {
    s.dispose();
  }
});

// ---- Review waits a day after Practice (PD-23) ---------------------------------------------------------------------------------

/** A Practice skill for a concept, and an attempt at its item on `day` (the rows the item screen leaves behind). */
function practise(db: StudyDb, noteId: string, day: string): void {
  const entry = Number(
    db
      .prepare("INSERT INTO practice_entries (kind, subject_code, key, concept_key, note_id, title, created_at) VALUES ('skill', 'cd', ?, ?, ?, ?, 'x')")
      .run(`k-${noteId}`, `k-${noteId}`, noteId, noteId).lastInsertRowid,
  );
  const item = Number(
    db
      .prepare(
        "INSERT INTO practice_items (entry_id, rung, slot, spec, content, basis, state, written_at, study_day) VALUES (?, 1, 1, '{}', '{}', 'none', 'finished', 'x', ?)",
      )
      .run(entry, day).lastInsertRowid,
  );
  db.prepare("INSERT INTO practice_attempts (item_id, entry_id, study_day, phase, rung, finished_at, counted_as, created_at) VALUES (?, ?, ?, 'climbing', 1, 'x', 'miss', 'x')").run(item, entry, day);
}

test("a concept practised today is not asked today, a concept practised yesterday is, and the user's word in Practice is not an attempt (PD-23)", () => {
  const { s, deps } = planStudy(100);
  try {
    assert.deepEqual([...taughtToday(s.db, TODAY)], []);
    // A plan made before the practice asks the concept; the plan is made again after it.
    const early = dayPlanFor(deps, TODAY);
    assert.ok(early.ready && early.plan.order.includes("cd-03"));
    practise(s.db, "cd-03", TODAY);
    practise(s.db, "cd-04", addDays(TODAY, -1));
    // Too easy is the user's word, not work on the concept.
    const skill = Number((s.db.prepare("SELECT id FROM practice_entries WHERE note_id = 'cd-04'").get() as { id: number }).id);
    s.db.prepare("INSERT INTO practice_word (entry_id, kind, rung, study_day, at) VALUES (?, 'too_easy', 1, ?, 'x')").run(skill, TODAY);
    assert.deepEqual([...taughtToday(s.db, TODAY)], ["cd-03"]);
    assert.deepEqual([...taughtToday(s.db, addDays(TODAY, 1))], [], "the next day it is asked again");
    const r = dayPlanFor(deps, TODAY);
    assert.ok(r.ready);
    assert.equal(r.plan.trace.find((t) => t.noteId === "cd-03")?.cut, "taught_today");
    assert.equal(r.plan.order.includes("cd-03"), false);
    assert.equal(r.plan.order.includes("cd-04"), true);
  } finally {
    s.dispose();
  }
});

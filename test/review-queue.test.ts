// The writing queue and its triggers (milestone 2a, step 2): each started concept's next question is written
// ahead, the soonest due first, held by the usage stop; the app's start finds what is due; a failure waits for
// tomorrow or Try again; and the out-of-date check at Review's opening. Model calls are faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { notePath } from "../src/core/notes/paths.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { PlanUsage } from "../src/core/calls/plan-usage.ts";
import type { StudyDb } from "../src/core/db.ts";
import { addDays } from "../src/core/review/days.ts";
import { missingQuestions, outOfDateQuestions } from "../src/core/review/freshness.ts";
import { dayPlanFor, questionFailures } from "../src/core/review/plan.ts";
import { AUTOMATIC_TRIES, QuestionQueue, recentQuestions } from "../src/core/review/queue.ts";
import { currentReviewQuestion, reviewQuestionRow } from "../src/core/review/question-store.ts";
import { lastAnswerId } from "../src/core/review/history.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { assistantText, fakeQuery, resultError, resultOk, type FakeQuery } from "./helpers/fake-query.ts";
import { writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { ReviewSessions } from "../src/core/review/session.ts";
import { addQuestion, addSubject, ask, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const TODAY = "2026-12-15";
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);

/** The question a writer might give for a note: a pick that cites the note's first claim. */
function questionFor(noteId: string): Record<string, unknown> {
  return {
    kind: "say what it is",
    stem: `What does the note ${noteId} say?`,
    source: { type: "note", refs: [{ note: noteId, claim: "c1" }] },
    explanation: "The first option, because the note says so.",
    answer: {
      format: "pick",
      options: [
        { text: "What the note says", right: true, feedback: "Right." },
        { text: "The opposite of it", right: false, lure: "misconception", error: "Mixing the idea up with its opposite.", feedback: "No." },
        { text: "Something unrelated", right: false, lure: "other", feedback: "No." },
      ],
    },
  };
}

const NOTE_OF: Record<string, string> = { Array: "cd-01", "Binary search": "cd-05", Halving: "cd-09" };

type Behaviour = "ok" | "refuse" | "error" | "signed_out";

/** A fake Claude that writes a good question for whichever concept it is asked about, or fails the way a test says. */
function writer(behaviour: (noteId: string, n: number) => Behaviour = () => "ok"): FakeQuery & { asked: string[] } {
  const asked: string[] = [];
  const fake = fakeQuery(async (ctx) => {
    const title = /Review question on one concept: "([^"]+)"/.exec(ctx.prompt)?.[1] ?? "?";
    const noteId = NOTE_OF[title] as string;
    asked.push(noteId);
    const how = behaviour(noteId, asked.filter((n) => n === noteId).length);
    if (how === "error") return [resultError("something odd")];
    if (how === "signed_out") return [assistantText("Not logged in. Please run /login", "authentication_failed"), resultError("Not logged in. Please run /login")];
    const out = how === "refuse" ? { ...questionFor(noteId), source: { type: "note", refs: [{ note: noteId, claim: "c9" }] } } : questionFor(noteId);
    for (let tries = 0; tries < 2; tries++) if (!(await ctx.callTool(out)).isError) break;
    return [resultOk({ "claude-opus-5-5": { inputTokens: 900, outputTokens: 600, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
  });
  return Object.assign(fake, { asked });
}

interface Setup {
  study: TempStudy;
  store: NoteStore;
  clock: { value: Date };
}

/** cd-01, cd-05 and cd-09 are ready notes of the Coding subject; none is started yet. */
async function setup(): Promise<Setup> {
  const study = tempStudy();
  const clock = { value: noon(TODAY) };
  const store = await NoteStore.open(study.dir, study.db, () => clock.value);
  await writeFixtureNotes(study.dir, store);
  addSubject(study.db, "cd", "medium");
  return { study, store, clock };
}

const queueOf = (s: Setup, query: FakeQuery, over: Partial<ConstructorParameters<typeof QuestionQueue>[0]> = {}): QuestionQueue =>
  new QuestionQueue({ db: s.study.db, studyDir: s.study.dir, notes: s.store, clock: () => s.clock.value, call: { query, tempRoot: s.study.dir }, concurrency: 1, ...over });

const written = (db: StudyDb): string[] =>
  (db.prepare("SELECT data FROM events WHERE kind = 'review_question_queued_written' ORDER BY id").all() as { data: string }[]).map((r) => (JSON.parse(r.data) as { noteId: string }).noteId);

test("a finished lesson starts a concept and its first question is written ahead and kept, with the note's fingerprint", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -1), { subject: "cd", position: 5, depth: "Recognize" });
    const fake = writer();
    const queue = queueOf(s, fake);
    queue.enqueue(["cd-05"]);
    await queue.idle();
    const q = currentReviewQuestion(s.study.db, "cd-05");
    assert.equal(q?.state, "ready");
    assert.equal(q?.noteHash, noteHash(s.study.dir, "cd-05"));
    assert.equal(q?.lastAnswerId, null, "written before the concept's first answer");
    assert.equal(q?.input.history.length, 0);
    assert.equal(q?.input.justTaught, undefined, "there is no finished lesson row in this fixture");
    assert.equal(fake.seen.length, 1);
    assert.equal(fake.seen[0]?.options.model, "claude-opus-5-5");
    assert.deepEqual(queue.status(), { waiting: 0, writing: 0, held: null });

    // A concept that has a question, is not written again.
    queue.enqueue(["cd-05"]);
    await queue.idle();
    assert.equal(fake.seen.length, 1);
    // One that is not started, or is in an Off subject, is not written either.
    queue.enqueue(["cd-01", "cd-99"]);
    await queue.idle();
    assert.equal(fake.seen.length, 1);
    s.study.db.prepare("UPDATE subjects SET priority = 'off'").run();
    startConcept(s.study.db, "cd-09", TODAY, { subject: "cd", position: 9 });
    queue.enqueue(["cd-09"]);
    await queue.idle();
    assert.equal(fake.seen.length, 1, "an Off subject gets no question");
  } finally {
    s.study.dispose();
  }
});

test("the queue writes the soonest due first", async () => {
  const s = await setup();
  try {
    // Started on different days, so their first reviews fall on different days.
    startConcept(s.study.db, "cd-01", addDays(TODAY, -20), { subject: "cd", position: 1 });
    startConcept(s.study.db, "cd-05", addDays(TODAY, -80), { subject: "cd", position: 5 });
    startConcept(s.study.db, "cd-09", addDays(TODAY, -50), { subject: "cd", position: 9 });
    const queue = queueOf(s, writer());
    queue.enqueue(["cd-01", "cd-05", "cd-09"]);
    await queue.idle();
    assert.deepEqual(written(s.study.db), ["cd-05", "cd-09", "cd-01"]);
  } finally {
    s.study.dispose();
  }
});

test("at the app's start the queue finds the started, scheduled concepts due today or overdue with no question; a concept due later waits for its day", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-01", addDays(TODAY, -60), { subject: "cd", position: 1 }); // overdue, has a question
    addQuestion(s.study.db, "cd-01");
    startConcept(s.study.db, "cd-05", addDays(TODAY, -60), { subject: "cd", position: 5 }); // overdue, none
    startConcept(s.study.db, "cd-09", TODAY, { subject: "cd", position: 9 }); // started today: due later
    const fake = writer();
    const queue = queueOf(s, fake);
    queue.rescan();
    await queue.idle();
    assert.deepEqual(written(s.study.db), ["cd-05"]);
    assert.equal(currentReviewQuestion(s.study.db, "cd-09"), undefined);

    // Its day comes: the next study day's start finds it.
    s.clock.value = noon(addDays(TODAY, 30));
    queue.rescan();
    await queue.idle();
    assert.deepEqual(written(s.study.db), ["cd-05", "cd-09"]);
  } finally {
    s.study.dispose();
  }
});

test("a question written after a Review sitting is told the concept's last answers and carries the answer it was written from", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -40), { subject: "cd", position: 5 });
    const answer = ask(s.study.db, "cd-05", TODAY, "miss", { stem: "An earlier stem?" });
    s.study.db.prepare("UPDATE review_questions SET state = 'answered'").run();
    const queue = queueOf(s, writer());
    queue.enqueue(["cd-05"]); // the sitting's end
    await queue.idle();
    const q = currentReviewQuestion(s.study.db, "cd-05");
    assert.equal(q?.lastAnswerId, answer);
    assert.equal(q?.input.history.length, 1);
    assert.equal(q?.input.history[0]?.stem, "An earlier stem?");
    assert.equal(q?.input.history[0]?.grade, "wrong");
    assert.equal(q?.input.history[0]?.day, TODAY);
    assert.equal(q?.input.history[0]?.given, "A wrong one", "what the user gave on a miss");
  } finally {
    s.study.dispose();
  }
});

test("the writer's history is the last 3 answered questions, latest first, leaving out skips, questions never answered and answers taken out", () => {
  const s = tempStudy();
  try {
    startConcept(s.db, "cd-05", "2026-10-01");
    ask(s.db, "cd-05", "2026-11-01", "pass", { stem: "one" });
    ask(s.db, "cd-05", "2026-11-05", "miss", { stem: "two" });
    const bad = ask(s.db, "cd-05", "2026-11-09", "pass", { stem: "taken out" });
    s.db.prepare("UPDATE review_answers SET key_wrong = 1 WHERE id = ?").run(bad);
    ask(s.db, "cd-05", "2026-11-12", "idk", { stem: "three" });
    const skipped = ask(s.db, "cd-05", "2026-11-14", null, { stem: "skipped" });
    s.db.prepare("UPDATE review_answers SET outcome = 'skipped' WHERE id = ?").run(skipped);
    ask(s.db, "cd-05", "2026-11-16", null, { stem: "shown only" });
    ask(s.db, "cd-05", "2026-11-18", "pass", { stem: "four" });
    const history = recentQuestions(s.db, "cd-05");
    assert.deepEqual(history.map((h) => [h.stem, h.grade]), [["four", "right"], ["three", "idk"], ["two", "wrong"]]);
    assert.equal(recentQuestions(s.db, "cd-05", 10).length, 4, "one, two, three and four: the rest are not answers");
    assert.deepEqual(recentQuestions(s.db, "cd-99"), []);
  } finally {
    s.dispose();
  }
});

test("a question the writer was refused twice is left out of today's quiz and waits for tomorrow; Try again writes it past the rest", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -60), { subject: "cd", position: 5 });
    setMinutes(s.study.db, sameMinutes(30));
    let behave: Behaviour = "refuse";
    const fake = writer(() => behave);
    const queue = queueOf(s, fake);
    queue.rescan();
    await queue.idle();
    assert.equal(currentReviewQuestion(s.study.db, "cd-05"), undefined);
    assert.equal(fake.seen.length, 1, "a refusal is not tried again by the queue");
    const failure = questionFailures(s.study.db, TODAY).get("cd-05");
    assert.equal(failure?.outcome, "refused_shape");
    assert.match(failure?.message ?? "", /refused/);

    // Today it is left out of the plan (and the trace says why); a rescan the same day does not try again.
    const plan = dayPlanFor({ db: s.study.db, studyDir: s.study.dir, clock: () => s.clock.value }, TODAY);
    assert.ok(plan.ready);
    assert.deepEqual(plan.plan.order, []);
    assert.equal(plan.plan.trace.find((t) => t.noteId === "cd-05")?.cut, "no_question");
    queue.rescan();
    await queue.idle();
    assert.equal(fake.seen.length, 1);

    // The user presses Try again: it is written, and the failure is cleared.
    behave = "ok";
    const outcomes = await queue.tryAgain(["cd-05"]);
    assert.deepEqual(outcomes.map((o) => o.ok), [true]);
    assert.equal(questionFailures(s.study.db, TODAY).size, 0);
    assert.ok(currentReviewQuestion(s.study.db, "cd-05") !== undefined);

    // Or tomorrow: the failure of an earlier day does not count.
    s.study.db.prepare("UPDATE review_questions SET state = 'replaced'").run();
    behave = "refuse";
    queue.enqueue(["cd-05"]);
    await queue.idle();
    assert.equal(questionFailures(s.study.db, TODAY).size, 1);
    behave = "ok";
    s.clock.value = noon(addDays(TODAY, 1));
    queue.rescan();
    await queue.idle();
    assert.ok(currentReviewQuestion(s.study.db, "cd-05") !== undefined, "tomorrow the queue tries again by itself");
  } finally {
    s.study.dispose();
  }
});

test("a dropped connection is tried once more by itself; a signed-out Claude fails the rest of the queue the same way, with no more calls", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -80), { subject: "cd", position: 5 });
    const flaky = writer((_note, n) => (n === 1 ? "error" : "ok"));
    const queue = queueOf(s, flaky);
    queue.enqueue(["cd-05"]);
    await queue.idle();
    assert.equal(AUTOMATIC_TRIES, 2);
    assert.equal(flaky.seen.length, 2, "one more try after a passing failure");
    assert.ok(currentReviewQuestion(s.study.db, "cd-05") !== undefined);

    // Always failing in a way that is not an outage: two tries, then the failure is kept.
    startConcept(s.study.db, "cd-09", addDays(TODAY, -70), { subject: "cd", position: 9 });
    const broken = writer(() => "error");
    const q2 = queueOf(s, broken);
    q2.enqueue(["cd-09"]);
    await q2.idle();
    assert.equal(broken.seen.length, 2);
    assert.equal(questionFailures(s.study.db, TODAY).get("cd-09")?.outcome, "error");

    // Signed out: the first call finds out; the queue's other concepts fail with it, and nothing more is asked.
    s.study.db.prepare("DELETE FROM review_question_failures").run();
    startConcept(s.study.db, "cd-01", addDays(TODAY, -60), { subject: "cd", position: 1 });
    s.study.db.prepare("UPDATE review_questions SET state = 'replaced'").run();
    const out = writer(() => "signed_out");
    const q3 = queueOf(s, out);
    q3.enqueue(["cd-05", "cd-09", "cd-01"]);
    await q3.idle();
    assert.equal(out.seen.length, 1, "the other two are not tried against a Claude that is signed out");
    assert.deepEqual([...questionFailures(s.study.db, TODAY).keys()].sort(), ["cd-01", "cd-05", "cd-09"]);
    assert.equal(questionFailures(s.study.db, TODAY).get("cd-09")?.outcome, "outage");
    assert.deepEqual(q3.status(), { waiting: 0, writing: 0, held: null });
  } finally {
    s.study.dispose();
  }
});

// ---- The usage stop ------------------------------------------------------------------------------

function usageAt(s: Setup, state: { five: number }): PlanUsage {
  return new PlanUsage({
    db: s.study.db,
    clock: () => s.clock.value,
    reader: async () => ({
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: state.five, resets_at: new Date(s.clock.value.getTime() + 3_600_000).toISOString() },
        seven_day: { utilization: 10, resets_at: "2099-12-01T00:00:00.000Z" },
      },
    }),
  });
}

test("writing ahead is held by the usage stop and goes on at the reset; a rewrite the user pressed for runs past it", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -80), { subject: "cd", position: 5 });
    startConcept(s.study.db, "cd-09", addDays(TODAY, -70), { subject: "cd", position: 9 });
    const state = { five: 95 };
    const later: { run: () => void; ms: number }[] = [];
    const fake = writer();
    const queue = queueOf(s, fake, { usage: usageAt(s, state), schedule: (run, ms) => (later.push({ run, ms }), { cancel: () => undefined }) });
    queue.enqueue(["cd-05", "cd-09"]);
    await queue.idle();
    assert.equal(fake.seen.length, 0, "no call starts at 95% of the 5-hour window");
    const held = queue.status();
    assert.equal(held.waiting, 2);
    assert.equal(queue.stateOf("cd-05"), "held");
    assert.equal(queue.stateOf("cd-01"), null);
    assert.match(queue.pauseNotice() ?? "", /Writing questions is paused until .*Your Claude usage has reached the stop you set\./);
    assert.match(held.held?.text ?? "", /Your Claude usage is at 95%/);
    assert.equal(later.length, 1);
    assert.ok(later[0]!.ms >= 1000 && later[0]!.ms <= 3_600_000, `it wakes at the reset: ${later[0]?.ms} ms`);

    // What the user pressed runs past the stop.
    const pressed = await queue.writeNow(["cd-09"]);
    assert.deepEqual(pressed.map((o) => o.ok), [true]);
    assert.equal(fake.seen.length, 1);

    // The window resets: the held writing goes on, and only for what still needs a question.
    state.five = 5;
    s.clock.value = new Date(s.clock.value.getTime() + 2 * 3_600_000);
    later[0]!.run();
    await queue.idle();
    assert.deepEqual(fake.asked, ["cd-09", "cd-05"]);
    assert.deepEqual(queue.status(), { waiting: 0, writing: 0, held: null });
  } finally {
    s.study.dispose();
  }
});

test("Resume now: writing ahead held by the usage stop goes on at once, past the stop, without waiting for the reset", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -80), { subject: "cd", position: 5 });
    const usage = usageAt(s, { five: 95 });
    const fake = writer();
    const queue = queueOf(s, fake, { usage, schedule: () => ({ cancel: () => undefined }) });
    queue.enqueue(["cd-05"]);
    await queue.idle();
    assert.equal(fake.seen.length, 0);
    assert.ok(queue.status().held !== null);
    assert.equal(await usage.goOn(), 1);
    queue.usageSettingsChanged();
    await queue.idle();
    assert.deepEqual(fake.asked, ["cd-05"]);
    assert.deepEqual(queue.status(), { waiting: 0, writing: 0, held: null });
  } finally {
    s.study.dispose();
  }
});

// ---- The out-of-date check at Review's opening --------------------------------------------------------

test("a question is out of date when its note changed or the concept has a newer answer; with no model call, in today's plan only", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -60), { subject: "cd", position: 5 });
    startConcept(s.study.db, "cd-01", addDays(TODAY, -60), { subject: "cd", position: 1 });
    const hash = (id: string): string => noteHash(s.study.dir, id);
    const q05 = addQuestion(s.study.db, "cd-05", { hash: hash("cd-05"), lastAnswerId: null });
    addQuestion(s.study.db, "cd-01", { hash: hash("cd-01"), lastAnswerId: null });
    const check = (ids: string[]) => outOfDateQuestions(s.study.db, s.study.dir, ids).map((o) => [o.noteId, o.reason]);
    assert.deepEqual(check(["cd-05", "cd-01"]), []);

    // The note is rewritten.
    writeFileSync(notePath(s.study.dir, "cd-05"), "A rewritten note.", "utf8");
    assert.deepEqual(check(["cd-05", "cd-01"]), [["cd-05", "note_changed"]]);
    assert.deepEqual(check(["cd-01"]), [], "a concept outside today's plan is not looked at");

    // The concept has a newer answer than the one the question was written after.
    ask(s.study.db, "cd-01", TODAY, "pass");
    s.study.db.prepare("UPDATE review_questions SET state = 'answered' WHERE note_id = 'cd-01' AND id = (SELECT MIN(id) FROM review_questions WHERE note_id = 'cd-01')").run();
    const replaced = addQuestion(s.study.db, "cd-01", { hash: hash("cd-01"), lastAnswerId: null });
    assert.deepEqual(check(["cd-01"]), [["cd-01", "newer_answer"]]);
    s.study.db.prepare("UPDATE review_questions SET last_answer_id = ? WHERE id = ?").run(lastAnswerId(s.study.db, "cd-01"), replaced);
    assert.deepEqual(check(["cd-01"]), [], "written after the latest answer: current");

    // A question already shown stays as the user saw it.
    s.study.db.prepare("UPDATE review_questions SET state = 'served' WHERE id = ?").run(q05);
    assert.deepEqual(check(["cd-05"]), []);

    // A change to About me or a goal does not count.
    s.study.db.prepare("INSERT INTO learner (id, about_me, created_at) VALUES (1, 'New about me', '2026-12-01T00:00:00Z')").run();
    s.study.db.prepare("INSERT INTO goals (position, name, due_date, created_at) VALUES (1, 'A new goal', NULL, '2026-12-01T00:00:00Z')").run();
    assert.deepEqual(check(["cd-01"]), []);

    assert.deepEqual(missingQuestions(s.study.db, ["cd-01", "cd-05", "cd-09"], new Set()), ["cd-09"]);
    assert.deepEqual(missingQuestions(s.study.db, ["cd-09"], new Set(["cd-09"])), [], "one that failed today waits for tomorrow");
  } finally {
    s.study.dispose();
  }
});

test("at Review's opening the out-of-date and the missing questions of today's plan are written, one by one as they are ready, past the usage stop", async () => {
  const s = await setup();
  try {
    startConcept(s.study.db, "cd-05", addDays(TODAY, -60), { subject: "cd", position: 5 });
    startConcept(s.study.db, "cd-01", addDays(TODAY, -60), { subject: "cd", position: 1 });
    startConcept(s.study.db, "cd-09", addDays(TODAY, -60), { subject: "cd", position: 9 });
    const stale = addQuestion(s.study.db, "cd-05", { hash: "an older note" });
    addQuestion(s.study.db, "cd-01", { hash: noteHash(s.study.dir, "cd-01"), lastAnswerId: null }); // current
    const fake = writer();
    const state = { five: 99 };
    const queue = queueOf(s, fake, { usage: usageAt(s, state), concurrency: 3 });
    const progress: [string, number, number][] = [];
    const result = await queue.prepareForOpening(["cd-01", "cd-05", "cd-09"], (o, done, total) => progress.push([o.noteId, done, total]));

    assert.deepEqual(result.outOfDate.map((o) => [o.noteId, o.reason]), [["cd-05", "note_changed"]]);
    assert.equal(fake.seen.length, 2, "only the stale one and the missing one: the current one is left alone");
    assert.deepEqual([...fake.asked].sort(), ["cd-05", "cd-09"]);
    assert.deepEqual(progress.map(([, done, total]) => [done, total]), [[1, 2], [2, 2]], "Review can start as soon as the first is ready");
    assert.equal(reviewQuestionRow(s.study.db, stale)?.state, "replaced");
    assert.notEqual(currentReviewQuestion(s.study.db, "cd-05")?.id, stale);
    assert.equal(currentReviewQuestion(s.study.db, "cd-05")?.noteHash, noteHash(s.study.dir, "cd-05"));
    assert.ok(currentReviewQuestion(s.study.db, "cd-09") !== undefined);
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM model_calls").get()?.["n"], 2, "no call for the check itself");

    // One that cannot be written is told, and the rest are not held up.
    s.study.db.prepare("UPDATE review_questions SET state = 'replaced' WHERE note_id = 'cd-09'").run();
    const failing = queueOf(s, writer((n) => (n === "cd-09" ? "refuse" : "ok")));
    const again = await failing.prepareForOpening(["cd-09"]);
    assert.deepEqual(again.outcomes.map((o) => o.ok), [false]);
    const next = await failing.prepareForOpening(["cd-09"]);
    assert.deepEqual(next.outcomes, [], "it failed today: opening does not try it again, Try again does");
  } finally {
    s.study.dispose();
  }
});

test("a shared failure stays visible on Home and Review during one retry, including a refusal and a later success", async () => {
  const s = await setup();
  try {
    const { db, dir } = s.study;
    setMinutes(db, sameMinutes(30));
    addSubject(db, "ef");
    startConcept(db, "cd-05", addDays(TODAY, -80), { subject: "cd", position: 5 });
    db.prepare(`INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
      VALUES ('ef', 'pattern', 'cd-05', 1, 'Pattern', 'Understand', '', '{}', 'existing', 'x')`).run();
    let behave: Behaviour = "refuse";
    const fake = writer(() => behave);
    const queue = queueOf(s, fake);
    const sessions = new ReviewSessions({ db, studyDir: dir, queue, notes: s.store, clock: () => s.clock.value });
    queue.rescan();
    await queue.idle();
    const first = sessions.overview();
    assert.equal(first.mixed.failure?.ids.length, 1);
    assert.equal(first.mixed.left.questions, 0);
    const retry = sessions.retry("ef");
    assert.deepEqual(sessions.overview().courses.map((c) => c.failure?.retrying), [true, true]);
    await Promise.all([retry, sessions.retry(null)]);
    assert.equal(fake.seen.length, 2);
    assert.equal(sessions.overview().mixed.failure?.retrying, false);
    behave = "ok";
    await sessions.retry("cd");
    assert.equal(fake.seen.length, 3);
    const day = sessions.overview();
    assert.equal(day.mixed.failure, null);
    assert.equal(day.sharedQuestions, 1);
    assert.equal(day.mixed.ready, 1);
    assert.equal(day.active, null);
    assert.equal(db.prepare("SELECT * FROM review_answers").get(), undefined);
  } finally {
    s.study.dispose();
  }
});

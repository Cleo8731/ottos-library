// The Review sitting (milestone 2a, step 4): the quiz, pausing and resuming, Skip, "Finish for now", the review
// screen with its carried rows and pre-ticks, Continue, the open difficulties, "The key is wrong", the questions
// written at opening, and Home's card and progress lines. Model calls are faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { recallStates } from "../src/core/notes/recall.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import type { StudyDb } from "../src/core/db.ts";
import { addDays } from "../src/core/review/days.ts";
import { openDifficulties } from "../src/core/review/difficulties.ts";
import { homeReview } from "../src/core/review/home.ts";
import { skipOffset } from "../src/core/review/targets.ts";
import { conceptSkip } from "../src/core/review/goals.ts";
import { loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { currentReviewQuestion, reviewQuestionRow } from "../src/core/review/question-store.ts";
import { goalProgress } from "../src/core/review/progress.ts";
import { QuestionQueue } from "../src/core/review/queue.ts";
import { quizBodyOf, ReviewSessions } from "../src/core/review/session.ts";
import { loadHistories, memoryOf } from "../src/core/review/history.ts";
import { dayNumber } from "../src/core/review/days.ts";
import { recallOn } from "../src/core/review/memory.ts";
import { factorsOf } from "../src/core/review/timing.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import type { Question } from "../src/shared/lesson.ts";
import type { ReviewView } from "../src/shared/review-session.ts";
import { assistantText, fakeQuery, resultOk, type FakeQuery } from "./helpers/fake-query.ts";
import { writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { enterReview, addGoal, addQuestion, addSubject, pickQuestion, sameMinutes, setMinutes, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy, tempStudyDir, type TempStudy } from "./helpers/temp.ts";
import { join } from "node:path";

const TODAY = "2026-12-15";
const noon = (day: string): Date => new Date(`${day}T12:00:00Z`);
const NOTES = ["cd-01", "cd-05", "cd-09"] as const;
const TITLES: Record<string, string> = { "cd-01": "Array", "cd-05": "Binary search", "cd-09": "Halving" };

/** The question a fake writer gives for a note: a pick that cites the note's first claim. */
function writtenFor(noteId: string): Record<string, unknown> {
  return {
    kind: "say what it is",
    stem: `A fresh question about ${noteId}?`,
    source: { type: "note", refs: [{ note: noteId, claim: "c1" }] },
    explanation: "The first option.",
    answer: {
      format: "pick",
      options: [
        { text: "What the note says", right: true, feedback: "Right." },
        { text: "The opposite of it", right: false, lure: "misconception", error: "Mixing the idea up.", feedback: "No." },
        { text: "Something unrelated", right: false, lure: "other", feedback: "No." },
      ],
    },
  };
}

/** A fake Claude that writes a question for whichever concept it is asked about. */
function writer(): FakeQuery {
  return fakeQuery(async (ctx) => {
    const title = /Review question on one concept: "([^"]+)"/.exec(ctx.prompt)?.[1] ?? "?";
    const noteId = Object.entries(TITLES).find(([, t]) => t === title)?.[0] ?? "cd-01";
    for (let tries = 0; tries < 2; tries++) if (!(await ctx.callTool(writtenFor(noteId))).isError) break;
    return [resultOk({ "claude-opus-5-5": { inputTokens: 900, outputTokens: 600, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
  });
}

interface Setup {
  study: TempStudy;
  store: NoteStore;
  clock: { value: Date };
  fake: FakeQuery;
  queue: QuestionQueue;
  sessions: ReviewSessions;
  changes: number;
  /** The sittings that ended after the user studied in them: each asks for a backup (PD-34). */
  finished: number[];
}

/** Three started Coding concepts, all due, each with a ready question that is up to date; 60 minutes every day. */
async function setup(opts: { questions?: boolean; started?: readonly string[] } = {}): Promise<Setup> {
  const study = tempStudy();
  const clock = { value: noon(TODAY) };
  const store = await NoteStore.open(study.dir, study.db, () => clock.value);
  await writeFixtureNotes(study.dir, store);
  addSubject(study.db, "cd", "medium");
  setMinutes(study.db, sameMinutes(60));
  const started = opts.started ?? NOTES;
  started.forEach((id, i) => {
    startConcept(study.db, id, addDays(TODAY, -30), { subject: "cd", position: i + 1, title: TITLES[id] as string });
    if (opts.questions !== false) addQuestion(study.db, id, { hash: noteHash(study.dir, id) });
  });
  const fake = writer();
  const queue = new QuestionQueue({ db: study.db, studyDir: study.dir, notes: store, clock: () => clock.value, call: { query: fake, tempRoot: study.dir }, concurrency: 1 });
  const s: Setup = { study, store, clock, fake, queue, changes: 0, finished: [], sessions: undefined as unknown as ReviewSessions };
  // The conversation has no model in these tests (review-conversation.test.ts fakes one): its calls end as an outage.
  const noModel = fakeQuery(async () => [assistantText("Please run /login", "authentication_failed"), resultOk()]);
  s.sessions = new ReviewSessions({ db: study.db, studyDir: study.dir, queue, notes: store, call: { query: noModel, tempRoot: study.dir }, clock: () => clock.value, onChange: () => void (s.changes += 1), onSittingFinished: (id) => void s.finished.push(id) });
  return s;
}

/** Lets the background writing end, so no write reaches a database that is closed, then removes the study folder. */
async function finish(s: Setup): Promise<void> {
  await s.sessions.idle();
  await s.queue.idle();
  s.study.dispose();
}

/** The quiz's current question, or a failure naming what the view was. */
function quizOf(view: ReviewView): Extract<ReviewView, { kind: "quiz" }> {
  assert.equal(view.kind, "quiz", `expected the quiz, got ${view.kind}`);
  return view as Extract<ReviewView, { kind: "quiz" }>;
}

const PASS = { kind: "pick", choice: "o1" } as const;
const MISS = { kind: "pick", choice: "o2" } as const;

/** Answers the question shown the way a test says, and returns the next view. */
function answer(s: Setup, view: ReviewView, how: "pass" | "miss" | "idk"): ReviewView {
  const q = quizOf(view).question;
  return s.sessions.submit(q.answerId, how === "pass" ? PASS : how === "miss" ? MISS : { kind: "idk" });
}

/** Ends a sitting the way an older build did when the user left its ticked rows: they stay open and come back on the next review screen. */
function endSitting(db: StudyDb, id: number): void {
  db.prepare("UPDATE review_sessions SET step = 'ended', ended_at = ?, ended_how = 'conversation_skipped' WHERE id = ?").run(`${TODAY}T13:00:00Z`, id);
}

const rowOf = (db: StudyDb, noteId: string): { outcome: string; session_id: number | null; study_day: string } =>
  db.prepare("SELECT outcome, session_id, study_day FROM review_answers WHERE note_id = ? ORDER BY id DESC LIMIT 1").get(noteId) as never;

test("Start mixed review begins a sitting with the day's plan; the quiz serves one question at a time with no key or feedback, and answers are graded on submit", async () => {
  const s = await setup();
  try {
    const first = quizOf(enterReview(s.sessions));
    assert.equal(first.number, 1);
    assert.equal(first.total, 3);
    // Only what the user needs: no key, no feedback, no source, no lure.
    const shown = JSON.stringify(first.question);
    for (const secret of ["right", "feedback", "lure", "error", "explanation", "source"]) assert.ok(!shown.includes(`"${secret}"`), `the quiz never carries ${secret}`);
    assert.deepEqual(first.question.body, { format: "pick", options: [{ id: "o1", text: "The right one" }, { id: "o2", text: "A wrong one" }, { id: "o3", text: "Another wrong one" }] });

    let view = answer(s, first, "pass");
    const second = quizOf(view);
    assert.equal(second.number, 2);
    view = answer(s, view, "miss");
    view = answer(s, view, "idk");
    assert.equal(view.kind, "review", "after the last question the review screen opens");

    const rows = s.study.db.prepare("SELECT note_id, outcome, session_id, study_day FROM review_answers ORDER BY id").all() as { note_id: string; outcome: string; session_id: number; study_day: string }[];
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => r.outcome).sort(), ["idk", "miss", "pass"]);
    assert.ok(rows.every((r) => r.session_id === first.sessionId && r.study_day === TODAY));
    // An answered question is not served again, and the step is saved.
    const sitting = s.study.db.prepare("SELECT step FROM review_sessions").get() as { step: string };
    assert.equal(sitting.step, "review");
  } finally {
    await finish(s);
  }
});

test("quizBodyOf keeps only what the user needs for each format", () => {
  const base = pickQuestion("cd-01").question;
  const questions: Question[] = [
    { ...base, body: { format: "select_all", items: [{ id: "a", text: "A", in: true, why: "because" }, { id: "b", text: "B", in: false, why: "because" }] } },
    { ...base, body: { format: "order", pieces: [{ id: "p2", text: "Second" }, { id: "p1", text: "First" }], key: ["p1", "p2"], feedback: { right: "yes", wrong: "no" } } },
    { ...base, body: { format: "match", left: [{ id: "l1", text: "L1" }], right: [{ id: "r1", text: "R1" }], key: { l1: "r1" }, feedback: { right: "yes", wrong: "no" } } },
  ];
  assert.deepEqual(questions.map((q) => quizBodyOf(q)), [
    { format: "select_all", items: [{ id: "a", text: "A" }, { id: "b", text: "B" }] },
    { format: "order", pieces: [{ id: "p2", text: "Second" }, { id: "p1", text: "First" }] },
    { format: "match", left: [{ id: "l1", text: "L1" }], right: [{ id: "r1", text: "R1" }] },
  ]);
});

test("leaving pauses and opening again resumes at the question left, charging it once; a question left on screen comes first at the next visit", async () => {
  const s = await setup();
  try {
    const first = quizOf(enterReview(s.sessions));
    const held = s.study.db.prepare("SELECT COALESCE(SUM(planned_minutes), 0) AS m FROM review_answers").get() as { m: number };
    // Leaving the screen changes nothing; opening again shows the same question and holds nothing more.
    const again = quizOf(enterReview(s.sessions));
    assert.equal(again.question.answerId, first.question.answerId);
    assert.equal(again.sessionId, first.sessionId);
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM review_answers").get()?.["n"], 1);
    assert.equal((s.study.db.prepare("SELECT COALESCE(SUM(planned_minutes), 0) AS m FROM review_answers").get() as { m: number }).m, held.m);

    answer(s, again, "pass");
    const resumed = quizOf(enterReview(s.sessions));
    assert.equal(resumed.question.noteId === first.question.noteId, false);
    assert.equal(resumed.number, 2);
  } finally {
    await finish(s);
  }
});

test("a quiz left unfinished on an earlier study day is closed at the next opening: unanswered questions go back, misses are carried to the next review screen", async () => {
  const s = await setup();
  try {
    let view = enterReview(s.sessions);
    const firstNote = quizOf(view).question.noteId;
    view = answer(s, view, "miss");
    await s.queue.idle();
    const secondQuestion = quizOf(view).question; // shown, not answered
    const shownQuestionId = (s.study.db.prepare("SELECT question_id FROM review_answers WHERE id = ?").get(secondQuestion.answerId) as { question_id: number }).question_id;
    assert.equal(reviewQuestionRow(s.study.db, shownQuestionId)?.state, "served");

    // The next day the unanswered concept is not in the plan (it is taken out of the course), so nothing serves its question again.
    s.study.db.prepare("DELETE FROM concept_starts WHERE note_id = ?").run(secondQuestion.noteId);
    s.clock.value = noon(addDays(TODAY, 1));
    const next = enterReview(s.sessions);
    const closed = s.study.db.prepare("SELECT step, ended_how FROM review_sessions ORDER BY id").all() as { step: string; ended_how: string | null }[];
    assert.deepEqual({ ...closed[0] }, { step: "ended", ended_how: "closed_unfinished" });
    assert.equal(reviewQuestionRow(s.study.db, shownQuestionId)?.state, "ready", "the unanswered question goes back to scheduling");
    // The new day starts a new sitting (the missed concept is due again at once: a relearning review).
    assert.equal(next.kind, "quiz");
    assert.equal(quizOf(next).sessionId, closed.length === 1 ? 2 : 2);
    // The miss was never on a review screen, so it comes back on the next one.
    const missed = openDifficulties(s.study.db).map((d) => d.noteId);
    assert.deepEqual(missed, [firstNote]);
  } finally {
    await finish(s);
  }
});

test("Skip lowers the concept's target and is neither a pass nor a miss; the concept is out for the day; Undo brings it back", async () => {
  const s = await setup();
  try {
    const first = quizOf(enterReview(s.sessions));
    const noteId = first.question.noteId;
    const { view, skipped } = s.sessions.skip(first.question.answerId);
    assert.equal(skipped.noteId, noteId);
    assert.equal(skipped.title, TITLES[noteId]);
    assert.ok(skipOffset(s.study.db, noteId) > 0);
    assert.equal(loadHistories(s.study.db).get(noteId)?.answers.length, 0, "no answer for the model");
    assert.notEqual(quizOf(view).question.noteId, noteId);
    assert.equal(currentReviewQuestion(s.study.db, noteId)?.state, "ready", "its question is kept unseen for its next due day");

    // Undo: the target is as it was and the question is asked again, first.
    const undone = quizOf(s.sessions.undoSkip(skipped.answerId));
    assert.equal(skipOffset(s.study.db, noteId), 0);
    assert.equal(undone.question.noteId, noteId);
    assert.equal(undone.question.answerId, skipped.answerId);

    // Skipped for good: it does not come again today, even when the rest is answered.
    s.sessions.skip(undone.question.answerId);
    let next = s.sessions.view();
    while (next.kind === "quiz") next = answer(s, next, "pass");
    assert.equal(next.kind, "review");
    const asked = (s.study.db.prepare("SELECT note_id FROM review_answers WHERE outcome = 'pass'").all() as { note_id: string }[]).map((r) => r.note_id);
    assert.equal(asked.includes(noteId), false);
    assert.equal(asked.length, 2);
  } finally {
    await finish(s);
  }
});

test("Skip, the quiz, its timing and the review screen use the strictest course, including on a general note", async () => {
  for (const id of ["cd-05", "lib-01"]) {
    const s = await setup({ started: [] });
    try {
      const db = s.study.db;
      addSubject(db, "we", "high");
      startConcept(db, id, addDays(TODAY, -30), { subject: "cd", position: 1, title: "Weave" });
      db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('we', 'pattern', ?, 2, 'Weave', 'Understand', '', '{}', 'existing', 'x')").run(id);
      addQuestion(db, id, { hash: noteHash(s.study.dir, id) });
      if (id === "lib-01") addGoal(db, { subjects: ["we"], level: "amazing", dueDate: addDays(TODAY, 10) });
      const normal = id === "lib-01" ? 0.95 : 0.9;
      const scheduled = () => schedulesOf(loadScheduleContext(db, TODAY, () => s.clock.value)).get(id);
      assert.equal(scheduled()?.target, normal);
      const first = quizOf(enterReview(s.sessions));
      assert.equal(first.question.subject, "WE");
      assert.equal(db.prepare("SELECT json_extract(time_factors, '$.subject') AS code FROM review_answers").get()?.code, "we");
      const { skipped } = s.sessions.skip(first.question.answerId);
      assert.equal(skipped.target, id === "lib-01" ? 0.92 : 0.87);
      assert.equal(skipped.target, scheduled()?.target);
      const line = conceptSkip(db, id, TODAY);
      assert.deepEqual(line, { subjectName: "WE", normalTarget: normal, target: skipped.target, liftedByGoal: id === "lib-01" });
      s.clock.value = noon(addDays(TODAY, 1));
      const next = quizOf(enterReview(s.sessions));
      assert.deepEqual(next.corner, line);
      s.sessions.cornerBackToNormal(id);
      assert.equal(conceptSkip(db, id, TODAY), null);
      assert.equal(scheduled()?.target, normal);
      const view = answer(s, next, "pass");
      assert.equal(view.kind, "review");
      assert.equal(view.screen.rows[0]?.subject, "WE");
    } finally {
      await finish(s);
    }
  }
});

test("a skipped concept comes up with the corner notice, and its two buttons change the concept's target", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    const first = quizOf(enterReview(s.sessions));
    assert.equal(first.corner, null, "a concept never skipped has no notice");
    // Skipping the only question ends the quiz; Undo still brings the question back.
    assert.equal(s.sessions.skip(first.question.answerId).view.kind, "end");
    const back = quizOf(s.sessions.undoSkip(first.question.answerId));
    assert.equal(skipOffset(s.study.db, "cd-05"), 0);
    s.sessions.skip(back.question.answerId);
    assert.ok(skipOffset(s.study.db, "cd-05") > 0);
    // The next day the concept is asked again, with the notice.
    s.clock.value = noon(addDays(TODAY, 1));
    const next = quizOf(enterReview(s.sessions));
    assert.equal(next.question.noteId, "cd-05");
    assert.ok(next.corner !== null);
    assert.equal(next.corner?.subjectName, "CD");
    const before = skipOffset(s.study.db, "cd-05");
    s.sessions.cornerSeeMoreOften("cd-05");
    assert.ok(skipOffset(s.study.db, "cd-05") < before, "See it more often again raises the target");
    s.sessions.cornerBackToNormal("cd-05");
    assert.equal(skipOffset(s.study.db, "cd-05"), 0);
    assert.equal(quizOf(s.sessions.view()).corner, null);
  } finally {
    await finish(s);
  }
});

test("a finished sitting asks for a backup, as a finished lesson does; a sitting with nothing asked does not", async () => {
  const s = await setup();
  try {
    let view = enterReview(s.sessions);
    const id = quizOf(view).sessionId;
    view = answer(s, view, "pass");
    s.sessions.finishForNow(id);
    assert.deepEqual(s.finished, [], "the sitting is not over at the review screen");
    assert.equal(s.sessions.continueReview(id).kind, "end");
    assert.deepEqual(s.finished, [id]);
  } finally {
    await finish(s);
  }
  const none = await setup({ started: [] });
  try {
    enterReview(none.sessions);
    assert.deepEqual(none.finished, []);
  } finally {
    await finish(none);
  }
});

test("Finish for now ends the quiz at the review screen; the rest wait for the next Review that day, the unanswered question first", async () => {
  const s = await setup();
  try {
    let view = enterReview(s.sessions);
    view = answer(s, view, "pass");
    const onScreen = quizOf(view).question; // shown, not answered
    const after = s.sessions.finishForNow(quizOf(view).sessionId);
    assert.equal(after.kind, "review");
    if (after.kind === "review") assert.equal(after.screen.rows.length, 1);
    // Continue with nothing ticked ends the sitting.
    const end = s.sessions.continueReview(quizOf(view).sessionId);
    assert.equal(end.kind, "end");
    if (end.kind === "end") {
      assert.equal(end.end.how, "finished");
      assert.equal(end.end.answered, 1);
      assert.equal(end.end.left.questions, 2, "the rest of the day's plan is left");
    }
    // The next opening that day starts a new sitting; the question that was on screen comes first, at no extra charge.
    const heldBefore = (s.study.db.prepare("SELECT SUM(planned_minutes) AS m FROM review_answers").get() as { m: number }).m;
    const resumed = quizOf(enterReview(s.sessions));
    assert.equal(resumed.question.answerId, onScreen.answerId);
    assert.equal((s.study.db.prepare("SELECT SUM(planned_minutes) AS m FROM review_answers").get() as { m: number }).m, heldBefore);
    assert.notEqual(resumed.sessionId, quizOf(view).sessionId);
    answer(s, resumed, "pass");
    assert.equal(rowOf(s.study.db, onScreen.noteId).session_id, resumed.sessionId, "answered in the sitting that asked it again");
  } finally {
    await finish(s);
  }
});

test("the review screen: misses first, passes after; a miss after a miss comes ticked with its line; Continue closes the unticked misses", async () => {
  const s = await setup();
  try {
    // cd-05 was missed at its last review, so a second miss comes ticked.
    const earlier = (day: string, outcome: "pass" | "miss"): void => {
      const questionId = addQuestion(s.study.db, "cd-05", { hash: noteHash(s.study.dir, "cd-05") });
      s.study.db.prepare("UPDATE review_questions SET state = 'answered' WHERE id = ?").run(questionId);
      s.study.db
        .prepare("INSERT INTO review_answers (note_id, question_id, study_day, shown_at, submitted_at, planned_minutes, time_factors, outcome, response, due_day) VALUES ('cd-05', ?, ?, ?, ?, 1, ?, ?, ?, ?)")
        .run(questionId, day, `${day}T10:00:00Z`, `${day}T10:00:20Z`, JSON.stringify(factorsOf(pickQuestion("cd-05").question, "cd", "Understand")), outcome, JSON.stringify(outcome === "pass" ? PASS : MISS), addDays(day, 1));
    };
    earlier(addDays(TODAY, -3), "miss");
    // The concept's waiting question was written after that answer, so it is up to date.
    const earlierId = (s.study.db.prepare("SELECT MAX(id) AS id FROM review_answers").get() as { id: number }).id;
    s.study.db.prepare("UPDATE review_questions SET last_answer_id = ? WHERE note_id = 'cd-05' AND state = 'ready'").run(earlierId);
    let view = enterReview(s.sessions);
    const order: string[] = [];
    while (view.kind === "quiz") {
      order.push(quizOf(view).question.noteId);
      view = answer(s, view, quizOf(view).question.noteId === "cd-01" ? "pass" : "miss");
    }
    assert.equal(view.kind, "review");
    if (view.kind !== "review") return;
    const rows = view.screen.rows;
    assert.deepEqual(rows.map((r) => r.current?.grade), ["miss", "miss", "pass"], "misses first");
    const twice = rows.find((r) => r.noteId === "cd-05");
    assert.equal(twice?.ticked, true);
    assert.equal(twice?.preTick, "missed_twice");
    assert.equal(twice?.earlier.length, 1, "the earlier open miss sits in the same row");
    const once = rows.find((r) => r.noteId === "cd-09");
    assert.equal(once?.ticked, false);
    assert.equal(once?.preTick, null);

    // The user unticks cd-05 and writes a note on the other one (the window sends both the tick and the note).
    s.sessions.setTick(view.sessionId, "cd-05", false, "");
    s.sessions.setTick(view.sessionId, "cd-09", true, "I mix this up with Array");
    const again = s.sessions.view();
    assert.equal(again.kind === "review" && again.screen.rows.find((r) => r.noteId === "cd-09")?.note, "I mix this up with Array");
    assert.equal(again.kind === "review" && again.screen.rows.find((r) => r.noteId === "cd-05")?.ticked, false);

    const before = openDifficulties(s.study.db).map((d) => d.noteId).sort();
    assert.deepEqual(before, ["cd-05", "cd-05", "cd-09"]);
    const next = s.sessions.continueReview(view.sessionId);
    assert.equal(next.kind, "conversation", "one row is ticked");
    if (next.kind === "conversation") assert.deepEqual(next.conversation.ticked, [{ noteId: "cd-09", title: "Halving", note: "I mix this up with Array" }]);
    // The unticked misses are closed; the ticked one stays open.
    assert.deepEqual(openDifficulties(s.study.db).map((d) => d.noteId), ["cd-09"]);
  } finally {
    await finish(s);
  }
});

test("ticked rows of a sitting that was ended without finishing come back on the next review screen with their tick and note; a later pass closes them", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    let view = enterReview(s.sessions);
    view = answer(s, view, "miss");
    assert.equal(view.kind, "review");
    const id = (view as Extract<ReviewView, { kind: "review" }>).sessionId;
    s.sessions.setTick(id, "cd-05", true, "Why halving?");
    assert.equal(s.sessions.continueReview(id).kind, "conversation");
    await s.sessions.idle();
    endSitting(s.study.db, id);
    await s.queue.idle();

    // A miss is due the next day; on that day's review screen the carried row shows first, ticked, with its note.
    s.clock.value = noon(addDays(TODAY, 1));
    let next = enterReview(s.sessions);
    // Answer the relearning question with a miss again: both sit in one row; the earlier one carries the user's tick and note.
    next = answer(s, next, "miss");
    assert.equal(next.kind, "review");
    if (next.kind === "review") {
      assert.equal(next.screen.carried.length, 0);
      const row = next.screen.rows[0];
      assert.equal(row?.earlier.length, 1);
      assert.equal(row?.ticked, true);
      assert.equal(row?.note, "Why halving?");
      assert.equal(row?.preTick, "carried", "ticked before and not finished");
      assert.ok(openDifficulties(s.study.db).length === 2);
    }
  } finally {
    await finish(s);
  }
});

test("a carried row shows above the rest when its concept is not asked again; a later pass closes the difficulty", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    // Day 1: cd-05 is missed, ticked and left for later.
    let view = enterReview(s.sessions);
    view = answer(s, view, "miss");
    const id = (view as Extract<ReviewView, { kind: "review" }>).sessionId;
    s.sessions.setTick(id, "cd-05", true, "Why halving?");
    s.sessions.continueReview(id);
    await s.sessions.idle();
    endSitting(s.study.db, id);
    await s.queue.idle();
    assert.deepEqual(openDifficulties(s.study.db).map((d) => d.noteId), ["cd-05"]);

    // Day 2: the relearning question is skipped, so nothing is answered; the review screen still shows the carried row first.
    s.clock.value = noon(addDays(TODAY, 1));
    const first = quizOf(enterReview(s.sessions));
    s.sessions.skip(first.question.answerId);
    const screen = s.sessions.view();
    assert.equal(screen.kind, "review");
    if (screen.kind === "review") {
      assert.equal(screen.screen.rows.length, 0);
      assert.equal(screen.screen.carried.length, 1);
      const row = screen.screen.carried[0];
      assert.equal(row?.noteId, "cd-05");
      assert.equal(row?.ticked, true);
      assert.equal(row?.note, "Why halving?");
      assert.equal(row?.preTick, "carried");
      assert.equal(row?.earlier[0]?.grade, "miss");
      // Leaving without Continue closes nothing, and the row comes back; Continue with it still ticked keeps it open.
      assert.equal(openDifficulties(s.study.db).length, 1);
      s.sessions.continueReview(screen.sessionId);
      assert.equal(openDifficulties(s.study.db).length, 1);
    }
  } finally {
    await finish(s);
  }
});

test("a later pass closes the earlier miss, so it is not carried again", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    let view = answer(s, enterReview(s.sessions), "miss");
    const id = (view as Extract<ReviewView, { kind: "review" }>).sessionId;
    s.sessions.setTick(id, "cd-05", true, "");
    s.sessions.continueReview(id);
    await s.sessions.idle();
    endSitting(s.study.db, id);
    await s.queue.idle();

    s.clock.value = noon(addDays(TODAY, 1));
    view = enterReview(s.sessions);
    view = answer(s, view, "pass");
    assert.equal(view.kind, "review");
    assert.deepEqual(openDifficulties(s.study.db), [], "a later unaided pass closes the earlier miss");
    if (view.kind === "review") {
      assert.equal(view.screen.carried.length, 0);
      assert.equal(view.screen.rows[0]?.earlier.length, 0, "the closed miss is not shown inside the row");
      assert.equal(view.screen.rows[0]?.ticked, false, "a pass takes no tick from the miss it closed");
    }
  } finally {
    await finish(s);
  }
});

test("a pass ticked as unclear is an open difficulty too, and Continue with it unticked closes nothing for a pass", async () => {
  const s = await setup({ started: ["cd-01"] });
  try {
    let view = enterReview(s.sessions);
    view = answer(s, view, "pass");
    const id = (view as Extract<ReviewView, { kind: "review" }>).sessionId;
    assert.deepEqual(openDifficulties(s.study.db), []);
    s.sessions.setTick(id, "cd-01", true, "");
    assert.deepEqual(openDifficulties(s.study.db).map((d) => [d.noteId, d.outcome]), [["cd-01", "pass"]]);
    s.sessions.setTick(id, "cd-01", false, "");
    assert.deepEqual(openDifficulties(s.study.db), []);
  } finally {
    await finish(s);
  }
});

test("the review screen's reading time is recorded when the screen is left", async () => {
  const s = await setup({ started: ["cd-01"] });
  try {
    let view = enterReview(s.sessions);
    view = answer(s, view, "pass");
    assert.equal(view.kind, "review");
    s.clock.value = new Date(s.clock.value.getTime() + 95_000);
    s.sessions.screenLeft((view as Extract<ReviewView, { kind: "review" }>).sessionId);
    const row = s.study.db.prepare("SELECT screen_seconds, screen_opened_at FROM review_sessions").get() as { screen_seconds: number; screen_opened_at: string | null };
    assert.equal(row.screen_seconds, 95);
    assert.equal(row.screen_opened_at, null);
  } finally {
    await finish(s);
  }
});

test("The key is wrong: the answer is taken out, the concept's state is rebuilt without it, its question is dropped and a fresh one is written that is told about the mistake", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    const view = answer(s, enterReview(s.sessions), "miss");
    assert.equal(view.kind, "review");
    const id = (view as Extract<ReviewView, { kind: "review" }>).sessionId;
    const missId = (s.study.db.prepare("SELECT id, question_id FROM review_answers").get() as { id: number; question_id: number });
    const missedMemory = memoryOf(loadHistories(s.study.db).get("cd-05") as never);
    assert.ok(loadHistories(s.study.db).get("cd-05")?.answers.length === 1);

    const next = s.sessions.keyIsWrong(id, missId.id, "  The key should be the second option.  ");
    await s.sessions.idle();
    // The answer counts as never given.
    assert.equal(loadHistories(s.study.db).get("cd-05")?.answers.length, 0);
    const restored = memoryOf(loadHistories(s.study.db).get("cd-05") as never);
    assert.notDeepEqual(restored, missedMemory);
    assert.equal(recallOn(restored, dayNumber(TODAY)) < 1, true, "back to the lesson's state: not seen today");
    assert.deepEqual(openDifficulties(s.study.db), [], "its open miss is closed");
    assert.equal(reviewQuestionRow(s.study.db, missId.question_id)?.state, "dropped");
    const log = s.study.db.prepare("SELECT data FROM events WHERE kind = 'review_key_wrong'").all() as { data: string }[];
    assert.equal(log.length, 1);
    const marked = s.study.db.prepare("SELECT key_wrong, key_wrong_note FROM review_answers WHERE id = ?").get(missId.id) as { key_wrong: number; key_wrong_note: string };
    assert.deepEqual({ ...marked }, { key_wrong: 1, key_wrong_note: "The key should be the second option." });

    // The fresh question was written, and the writer was told about the mistake.
    const fresh = currentReviewQuestion(s.study.db, "cd-05");
    assert.ok(fresh !== undefined && fresh.id !== missId.question_id);
    assert.equal(fresh.input.keyMistake?.userLine, "The key should be the second option.");
    assert.equal(fresh.input.keyMistake?.stem, pickQuestion("cd-05").question.stem);
    const prompt = s.fake.seen.at(-1)?.prompt ?? "";
    assert.match(prompt, /REPORTED AS WRONG/);
    assert.match(prompt, /The key should be the second option\./);

    // The concept can be asked again today, with the fresh question; the screen no longer shows the row.
    assert.equal(next.kind === "review" && next.screen.rows.length, 0);
    s.sessions.continueReview(id);
    const again = quizOf(enterReview(s.sessions));
    assert.equal(again.question.noteId, "cd-05");
    assert.ok(again.question.stem.startsWith("A fresh question"));
  } finally {
    await finish(s);
  }
});

test("opening with questions missing shows \"Writing question 1 of 5\" style progress and starts as soon as the first is ready", async () => {
  const s = await setup({ questions: false });
  try {
    const view = enterReview(s.sessions);
    assert.equal(view.kind, "writing");
    assert.deepEqual(view.kind === "writing" && { done: view.done, total: view.total }, { done: 0, total: 3 });
    await s.sessions.idle();
    assert.ok(s.changes > 0, "the window was told as questions were written");
    // All three were written by the time the work is done; the quiz starts.
    assert.equal(s.sessions.view().kind, "quiz");
    assert.equal(s.fake.seen.length, 3);
    assert.equal(quizOf(s.sessions.view()).total, 3);
  } finally {
    await finish(s);
  }
});

test("Start keeps preparing after leaving, but a notification or a visit to the day does not serve the first question", async () => {
  const s = await setup({ questions: false });
  try {
    const id = s.sessions.start({ studyDay: TODAY, courseCode: "cd", kind: "planned" });
    assert.ok(id);
    assert.equal(s.sessions.overview().active?.state, "writing");
    await s.sessions.idle();
    assert.equal(s.sessions.overview().active?.state, "ready");
    assert.equal(s.sessions.overview().mixed.ready, 3);
    assert.equal(s.study.db.prepare("SELECT * FROM review_answers").get(), undefined);
    assert.equal(quizOf(s.sessions.resume(id)).number, 1);
  } finally {
    await finish(s);
  }
});

test("an out-of-date question is rewritten at opening and not asked until it is ready; one that was already served is left as it is", async () => {
  const s = await setup({ questions: false, started: ["cd-01", "cd-05"] });
  try {
    addQuestion(s.study.db, "cd-01", { hash: noteHash(s.study.dir, "cd-01") });
    addQuestion(s.study.db, "cd-05", { hash: "an old fingerprint" });
    const view = enterReview(s.sessions);
    // cd-01 is ready and shown at once while cd-05 is rewritten in the background.
    assert.equal(quizOf(view).question.noteId, "cd-01");
    assert.equal(quizOf(view).total, 2);
    await s.sessions.idle();
    assert.equal(s.fake.seen.length, 1, "one rewrite");
    const rewritten = currentReviewQuestion(s.study.db, "cd-05");
    assert.equal(rewritten?.noteHash, noteHash(s.study.dir, "cd-05"));
  } finally {
    await finish(s);
  }
});

test("a concept whose question cannot be written is left out of the quiz and the quiz goes on with the rest", async () => {
  const s = await setup({ questions: false, started: ["cd-01", "cd-05"] });
  try {
    addQuestion(s.study.db, "cd-01", { hash: noteHash(s.study.dir, "cd-01") });
    // Nothing for cd-05, and the writer is signed out.
    const signedOut = fakeQuery(async () => [assistantText("Not logged in. Please run /login", "authentication_failed")]);
    const queue = new QuestionQueue({ db: s.study.db, studyDir: s.study.dir, notes: s.store, clock: () => s.clock.value, call: { query: signedOut, tempRoot: s.study.dir }, concurrency: 1 });
    const sessions = new ReviewSessions({ db: s.study.db, studyDir: s.study.dir, queue, notes: s.store, clock: () => s.clock.value });
    let view = enterReview(sessions);
    await sessions.idle();
    view = sessions.view();
    assert.equal(quizOf(view).question.noteId, "cd-01");
    view = sessions.submit(quizOf(view).question.answerId, PASS);
    assert.equal(view.kind, "review", "cd-05 is not waited for");
    const home = homeReview({ db: s.study.db, studyDir: s.study.dir, clock: () => s.clock.value, queue });
    assert.equal(home.mixed.failure?.ids.length, 1);
    assert.deepEqual([...sessions.failures()].map(([course, { ids }]) => [course, ids]), [["cd", ["cd-05"]]], "it is a notification of its course");
    assert.equal(s.sessions.failures().size, 1);
    await sessions.idle();
    await queue.idle();
  } finally {
    await finish(s);
  }
});

test("after the quiz, the concepts it asked get their next question written ahead", async () => {
  const s = await setup({ started: ["cd-01"] });
  try {
    answer(s, enterReview(s.sessions), "pass");
    await s.queue.idle();
    // The answered question is not waiting any more, so a new one was written (its history holds the answer).
    const fresh = currentReviewQuestion(s.study.db, "cd-01");
    assert.ok(fresh !== undefined);
    assert.equal(fresh.input.history.length, 1);
  } finally {
    await finish(s);
  }
});

test("Review opens with no plan until the user has set their minutes", async () => {
  const s = await setup();
  try {
    s.study.db.prepare("DELETE FROM study_time").run();
    assert.equal(s.sessions.overview().minutesSet, false);
    assert.equal(homeReview({ db: s.study.db, studyDir: s.study.dir, clock: () => s.clock.value }).minutesSet, false);
  } finally {
    await finish(s);
  }
});

test("Home: the card counts the questions and minutes left, identifies a paused sitting and counts extras once the plan is done", async () => {
  const s = await setup();
  try {
    const deps = { db: s.study.db, studyDir: s.study.dir, clock: () => s.clock.value, queue: s.queue };
    const start = homeReview(deps);
    assert.equal(start.active, null);
    assert.equal(start.mixed.left.questions, 3);
    assert.ok(start.mixed.left.minutes > 0);
    enterReview(s.sessions);
    assert.equal(homeReview(deps).active?.step, "quiz");

    // The next day an unfinished quiz of yesterday is not "Continue Review": opening closes it and starts a new sitting.
    s.clock.value = noon(addDays(TODAY, 1));
    assert.equal(homeReview(deps).active, null);
    s.clock.value = noon(TODAY);

    // A day with room for one question only: the rest is left out, and Keep going asks for them.
    s.study.db.prepare("DELETE FROM review_answers").run();
    s.study.db.prepare("DELETE FROM review_sessions").run();
    s.study.db.prepare("UPDATE review_questions SET state = 'ready'").run();
    setMinutes(s.study.db, sameMinutes(1));
    // Half a minute of the day is already held by a question shown earlier today.
    s.study.db
      .prepare("INSERT INTO review_answers (note_id, study_day, shown_at, planned_minutes, time_factors, outcome) VALUES ('zz-01', ?, 't', 0.5, ?, 'skipped')")
      .run(TODAY, JSON.stringify(factorsOf(pickQuestion("cd-05").question, "cd", "Understand")));
    s.study.db.prepare("UPDATE review_plans SET state = 'replaced'").run();
    let view = enterReview(s.sessions);
    const planned = homeReview(deps).mixed.left.questions;
    assert.ok(planned >= 1 && planned < 3, `the limit holds back some (planned ${planned})`);
    while (view.kind === "quiz") view = answer(s, view, "pass");
    const sitting = quizOfSession(s);
    s.sessions.continueReview(sitting);
    const done = homeReview(deps);
    assert.equal(done.mixed.left.questions, 0);
    assert.ok(done.mixed.canKeepGoing && done.mixed.extras === 3 - planned);

    // Keep going: 10 more starts a sitting of what the limit left out.
    const more = quizOf(enterReview(s.sessions, null, 10));
    assert.equal(more.total, 3 - planned);
  } finally {
    await finish(s);
  }
});

function quizOfSession(s: Setup): number {
  return (s.study.db.prepare("SELECT id FROM review_sessions ORDER BY id DESC LIMIT 1").get() as { id: number }).id;
}

test("the progress line: the average recall of the goal's concepts, with a concept not started counting 0, and the counts on the goal's day", async () => {
  const s = await setup({ started: ["cd-01", "cd-05"] });
  try {
    // cd-09 is a planned concept that is not started.
    s.study.db
      .prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('cd', 'k9', 'cd-09', 3, 'Halving', 'Understand', 'r', '{}', 'done', '2026-11-01')")
      .run();
    s.study.db
      .prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('cd', 'k10', 'cd-10', 4, 'Dropped', 'Understand', 'r', '{}', 'dropped', '2026-11-01')")
      .run();
    const goalId = addGoal(s.study.db, { text: "Interviews", dueDate: addDays(TODAY, 40), level: "strong" });
    const undated = addGoal(s.study.db, { text: "Understand databases", dueDate: null });
    const lines = goalProgress(s.study.db, TODAY, () => s.clock.value);
    assert.deepEqual(lines.map((l) => l.goalId), [goalId, undated]);
    const dated = lines[0];
    assert.ok(dated?.dated !== null && dated?.dated !== undefined);
    // Three concepts count (cd-01, cd-05, cd-09; the dropped one is left out); one is not started.
    assert.equal(dated.dated.notStarted, 1);
    assert.equal(dated.dated.ready + dated.dated.needReviews, 2);
    assert.ok(dated.readyToday > 0 && dated.readyToday < 2 / 3, "two started concepts at under 1, one at 0");
    assert.deepEqual(lines[1]?.undated, { started: 2, notStarted: 1 });

    // Answering today makes a concept read 1 today.
    answer(s, enterReview(s.sessions), "pass");
    const after = goalProgress(s.study.db, TODAY, () => s.clock.value)[0] as { readyToday: number };
    assert.ok(after.readyToday > (lines[0] as { readyToday: number }).readyToday);

    // A goal marked Done has no line, nor one whose day has passed.
    s.study.db.prepare("UPDATE goals SET done_at = '2026-12-01' WHERE id = ?").run(undated);
    s.study.db.prepare("UPDATE goals SET due_date = ? WHERE id = ?").run(addDays(TODAY, -1), goalId);
    assert.deepEqual(goalProgress(s.study.db, TODAY, () => s.clock.value), []);
  } finally {
    await finish(s);
  }
});

test("the Library graph's recall colours read the same model: never studied, due, and a recall for what is studied", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    const states = recallStates(s.study.db, ["cd-01", "cd-05"], s.clock.value);
    assert.deepEqual(states["cd-01"], { kind: "never" });
    const studied = states["cd-05"];
    assert.ok(studied?.kind === "studied" && studied.due === true && studied.recall > 0 && studied.recall < 0.85);
    answer(s, enterReview(s.sessions), "pass");
    const after = recallStates(s.study.db, ["cd-05"], s.clock.value)["cd-05"];
    assert.ok(after?.kind === "studied" && after.recall === 1 && after.due === false);
  } finally {
    await finish(s);
  }
});

test("a database at version 16 gets the sittings table, keeps its answers and links them to a sitting", () => {
  const { dir, remove } = tempStudyDir();
  try {
    const path = join(dir, "old.db");
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 16));
    old.prepare("INSERT INTO review_answers (note_id, session_id, study_day, shown_at, planned_minutes, time_factors, outcome) VALUES ('cd-01', NULL, '2026-12-01', 't', 1.5, '{}', 'shown')").run();
    old.close();
    const db = openDbFile(path);
    const row = db.prepare("SELECT note_id, planned_minutes, outcome FROM review_answers").get() as { note_id: string; planned_minutes: number; outcome: string };
    assert.deepEqual({ ...row }, { note_id: "cd-01", planned_minutes: 1.5, outcome: "shown" });
    db.prepare("INSERT INTO review_sessions (study_day, began_at, step, queue) VALUES ('2026-12-01', 't', 'quiz', '[]')").run();
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM review_sessions").get() as { n: number }).n, 1);
    db.close();
  } finally {
    remove();
  }
});

test("migration 70 keeps a saved quiz and its reservation as ordinary mixed work", () => {
  const { dir, remove } = tempStudyDir();
  try {
    const path = join(dir, "previous.db");
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version < 70));
    old.prepare("INSERT INTO review_sessions (study_day, began_at, step, queue) VALUES (?, 't', 'quiz', ?)").run(TODAY, JSON.stringify(["ab-01"]));
    old.prepare("INSERT INTO review_answers (note_id, session_id, study_day, shown_at, planned_minutes, time_factors) VALUES ('ab-01', 1, ?, 't', 1.5, '{}')").run(TODAY);
    old.close();
    const db = openDbFile(path);
    try {
      const row = db.prepare("SELECT course_code, kind, queue, extra, planned_minutes FROM review_sessions s JOIN review_answers a ON a.session_id = s.id").get();
      assert.deepEqual({ ...row }, { course_code: null, kind: "planned", queue: JSON.stringify(["ab-01"]), extra: 0, planned_minutes: 1.5 });
    } finally {
      db.close();
    }
  } finally {
    remove();
  }
});

test("an answer counts on the study day its sitting began, even when it is given after 4 a.m.", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    // The sitting begins at 11 p.m. on the study day, and the answer comes at 5 a.m. the next calendar morning, past the 4 a.m. line.
    const [y, m, d] = TODAY.split("-").map(Number) as [number, number, number];
    s.clock.value = new Date(y, m - 1, d, 23, 0);
    const view = enterReview(s.sessions);
    s.clock.value = new Date(y, m - 1, d + 1, 5, 0);
    answer(s, view, "pass");
    const row = s.study.db.prepare("SELECT study_day FROM review_answers").get() as { study_day: string };
    assert.equal(row.study_day, TODAY, "counted on the day the sitting began");
  } finally {
    await finish(s);
  }
});

test("leaving the review screen without Continue closes nothing: the sitting waits at the screen, even on a later day", async () => {
  const s = await setup({ started: ["cd-05"] });
  try {
    const view = answer(s, enterReview(s.sessions), "miss");
    assert.equal(view.kind, "review");
    await s.queue.idle();
    // The user leaves (the window shows something else) and comes back the next day.
    s.clock.value = noon(addDays(TODAY, 1));
    const back = enterReview(s.sessions);
    assert.equal(back.kind, "review", "a review screen is not closed at the next opening: it resumes");
    assert.equal(back.kind === "review" && back.screen.rows[0]?.current?.grade, "miss");
    assert.deepEqual(openDifficulties(s.study.db).map((d) => d.noteId), ["cd-05"], "the miss is still open");
  } finally {
    await finish(s);
  }
});

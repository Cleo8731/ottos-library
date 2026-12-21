// Start with ready questions and a stopped background queue. Reading the page must not ask the writer for anything.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import type { NoteStore } from "../src/core/notes/store.ts";
import { heldMinutes } from "../src/core/review/answers.ts";
import { addDays } from "../src/core/review/days.ts";
import { QuestionQueue } from "../src/core/review/queue.ts";
import { ReviewSessions } from "../src/core/review/session.ts";
import { openSitting, sittingById } from "../src/core/review/sittings.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { reviewApi } from "../src/preload/review.ts";
import type { ReviewView, StartReview } from "../src/shared/review-session.ts";
import { addQuestion, addSubject, sameMinutes, setMinutes, setPriority, startConcept } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const pass = { kind: "pick", choice: "o1" } as const;

function setup(t: TestContext, minutes = 30) {
  const { db, dir, dispose } = tempStudy();
  t.after(dispose);
  const now = new Date();
  const clock = () => now;
  const today = studyDayOf(now);
  const notes = {} as NoteStore;
  const queue = new QuestionQueue({ db, studyDir: dir, clock, notes });
  queue.stop();
  const reopen = () => new ReviewSessions({ db, studyDir: dir, queue, clock, notes });
  const sessions = reopen();
  setMinutes(db, sameMinutes(minutes));
  let position = 0;
  function due(subject: string, id: string, shared?: string, stem?: string) {
    startConcept(db, id, addDays(today, -365), { subject, position: ++position });
    if (shared) db.prepare(`INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
      VALUES (?, ?, ?, ?, 'Shared', 'Understand', '', '{}', 'existing', 'x')`).run(shared, id, id, position);
    return addQuestion(db, id, { hash: noteHash(dir, id), ...(stem ? { stem } : {}) });
  }
  const start = (courseCode: string | null, over: Partial<StartReview> = {}) => {
    const id = sessions.start({ studyDay: today, courseCode, kind: "planned", ...over });
    assert.ok(id);
    return id;
  };
  return { db, dir, now, today, sessions, start, reopen, due, queue, notes };
}

function quiz(view: ReviewView) {
  assert.equal(view.kind, "quiz");
  return view;
}

test("the bridge reads without starting, reserves nothing until resume and rejects a stale or competing choice", async (t) => {
  const { db, dir, due, queue, notes, today } = setup(t);
  addSubject(db, "ab");
  due("ab", "ab-01");
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      return specifier === "electron" ? { url: "test:electron", shortCircuit: true } : next(specifier, context);
    },
    load(url, context, next) {
      if (url === "test:electron") return { format: "module", shortCircuit: true, source: `
        export const handlers = new Map();
        export const ipcMain = { handle: (name, fn) => handlers.set(name, fn) };
        export const BrowserWindow = { getAllWindows: () => [] };
      ` };
      if (url.endsWith("/main/backups.ts")) return { format: "module", shortCircuit: true, source: "export function backupAfter() {}" };
      return next(url, context);
    },
  });
  t.after(() => hooks.deregister());
  const { registerReviewBridge } = await import("../src/main/review-bridge.ts");
  const { handlers } = await import("electron") as unknown as { handlers: Map<string, (...args: unknown[]) => unknown> };
  registerReviewBridge(db, dir, queue, () => { throw new Error("No lessons requested"); }, notes);
  const api = reviewApi({ invoke: async (name: string, ...args: unknown[]) => handlers.get(name)!(null, ...args) } as import("electron").IpcRenderer);
  const choice = { courseCode: "ab", kind: "planned", studyDay: today } as const;
  assert.equal((await api.getReviewOverview()).mixed.left.questions, 1);
  assert.equal((await api.getHomeReview()).active, null);
  assert.equal(await api.startReview({ ...choice, studyDay: addDays(today, -1) }), null);
  assert.equal(await api.startReview({ ...choice, courseCode: "empty" }), null);
  assert.equal(openSitting(db), undefined);
  const id = await api.startReview(choice);
  assert.ok(id);
  assert.equal(await api.startReview({ ...choice, courseCode: null }), null);
  assert.equal((await api.getReviewView(id + 1)).kind, "overview");
  assert.equal((await api.getReviewOverview()).active?.sessionId, id);
  assert.equal(heldMinutes(db, today), 0);
  assert.equal(db.prepare("SELECT * FROM review_answers").get(), undefined);
  const shown = quiz(await api.resumeReview(id));
  assert.equal((await api.getReviewOverview()).mixed.shown, 1);
  assert.deepEqual(quiz(await api.resumeReview(id)), shown);
  assert.equal((await api.finishQuizForNow(id)).kind, "overview");
  assert.equal((await api.resumeReview(id)).kind, "overview");
  assert.equal(db.prepare("SELECT * FROM review_rows").get(), undefined);
});

test("shared questions use the chosen course's name and the scheduler's target, one record even with identical courses", (t) => {
  const { db, due, start, sessions, reopen } = setup(t);
  addSubject(db, "ab", "low");
  addSubject(db, "xy", "max");
  due("ab", "ab-01", "xy");
  due("ab", "ab-02", "xy");
  const page = sessions.overview();
  assert.equal(page.sharedQuestions, 2);
  assert.deepEqual(page.courses.map((c) => c.left), [page.mixed.left, page.mixed.left]);
  const id = start("ab");
  const first = quiz(sessions.resume(id));
  assert.equal(first.question.subject, "AB");
  assert.equal(db.prepare("SELECT json_extract(time_factors, '$.subject') AS code FROM review_answers").get()?.code, "xy");
  assert.deepEqual(reopen().resume(id), first);
  const next = quiz(sessions.submit(first.question.answerId, pass));
  const after = sessions.overview();
  assert.deepEqual(after.courses.map((c) => c.left.questions), [1, 1]);
  assert.equal(after.mixed.left.questions, 1);
  assert.equal(after.mixed.answeredToday, 1);
  assert.equal(after.active?.number, 2);
  assert.equal(next.total, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM review_answers WHERE note_id = ?").get(first.question.noteId)?.n, 1);
});

test("finishing early keeps a shown question and its minutes in its own course across a rebuilt plan", (t) => {
  const { db, due, start, sessions, today } = setup(t);
  addSubject(db, "ab");
  addSubject(db, "xy");
  due("ab", "ab-01");
  due("ab", "ab-02");
  due("xy", "xy-01");
  const id = start("ab");
  const first = quiz(sessions.resume(id));
  const left = quiz(sessions.submit(first.question.answerId, pass));
  assert.equal(sessions.finishForNow(id).kind, "review");
  const end = sessions.continueReview(id);
  assert.equal(end.kind, "end");
  assert.equal(end.end.other.questions, 1);
  assert.equal(end.end.left.questions, 1);
  assert.equal(end.end.right, 1);
  setPriority(db, "xy", "high");
  const saved = db.prepare("SELECT planned_minutes FROM review_answers WHERE id = ?").get(left.question.answerId)!;
  assert.equal(sessions.overview().courses[0]?.left.minutes, saved.planned_minutes);
  const second = quiz(sessions.resume(start("xy")));
  assert.equal(second.total, 1);
  assert.equal(second.question.noteId, "xy-01");
  assert.throws(() => sessions.submit(left.question.answerId, pass));
  assert.throws(() => sessions.skip(left.question.answerId));
  sessions.submit(second.question.answerId, pass);
  sessions.continueReview(second.sessionId);
  const held = heldMinutes(db, today);
  assert.deepEqual(quiz(sessions.resume(start("ab"))).question, left.question);
  assert.equal(heldMinutes(db, today), held);
});

test("earlier answers alone keep their ticks and notes, and an unrelated screen never sees or closes them", (t) => {
  const { db, due, start, sessions, reopen } = setup(t);
  addSubject(db, "ab");
  addSubject(db, "xy");
  due("ab", "ab-01");
  due("xy", "xy-01");
  const id = start("ab");
  const first = quiz(sessions.resume(id));
  sessions.submit(first.question.answerId, { kind: "idk" });
  sessions.setTick(id, "ab-01", true, "Why this step?");
  db.prepare("UPDATE review_sessions SET step = 'ended', ended_how = 'conversation_skipped' WHERE id = ?").run(id);
  const previous = db.prepare("SELECT * FROM review_rows WHERE answer_id = ?");
  const saved = previous.get(first.question.answerId);
  const other = quiz(sessions.resume(start("xy")));
  const screen = sessions.submit(other.question.answerId, pass);
  assert.equal(screen.kind, "review");
  assert.deepEqual(screen.screen.carried, []);
  sessions.setTick(other.sessionId, "ab-01", false, "");
  sessions.continueReview(other.sessionId);
  assert.deepEqual(previous.get(first.question.answerId), saved);
  assert.deepEqual(sessions.overview().courses.map((c) => c.earlier), [1, 0]);
  const earlier = start("ab", { kind: "earlier" });
  const back = reopen().resume(earlier);
  assert.equal(back.kind, "review");
  assert.equal(back.screen.carried[0]?.ticked, true);
  assert.equal(back.screen.carried[0]?.note, "Why this step?");
  sessions.setTick(earlier, "ab-01", false, "");
  const end = sessions.continueReview(earlier);
  assert.equal(end.kind, "end");
  assert.equal(end.end.earlierReviewed, 1);
  assert.equal(end.end.answered, 0);
  assert.equal(sessions.overview().mixed.earlier, 0);
});

test("extra questions preserve another course's ordinary plan, including after recalculation and a partial extra sitting", (t) => {
  const { db, due, start, sessions, today } = setup(t, 1);
  addSubject(db, "ab", "very_low");
  addSubject(db, "xy", "high");
  for (let i = 1; i <= 4; i++) due("ab", "ab-0" + i, undefined, "word ".repeat(190));
  due("xy", "xy-01");
  const page = sessions.overview();
  assert.equal(page.courses[0]?.canKeepGoing, true);
  assert.equal(page.mixed.canKeepGoing, false);
  const id = start("ab", { kind: "extra", keepGoing: 2 });
  const first = quiz(sessions.resume(id));
  const second = quiz(sessions.submit(first.question.answerId, pass));
  sessions.finishForNow(id);
  const end = sessions.continueReview(id);
  assert.equal(end.kind, "end");
  assert.equal(end.end.keepGoing, null);
  assert.equal(end.end.left.questions, 1);
  assert.equal(heldMinutes(db, today), 0);
  assert.ok(heldMinutes(db, today, true) > 1);
  setPriority(db, "xy", "max");
  assert.deepEqual(sessions.overview().mixed.left, page.mixed.left);
  const batch = start("ab", { kind: "extra", continueId: id });
  const back = quiz(sessions.resume(batch));
  assert.equal(back.total, 1);
  assert.equal(back.question.answerId, second.question.answerId);
  const skip = sessions.skip(back.question.answerId);
  assert.equal(skip.view.kind, "end");
  assert.equal(skip.view.end.skipped, 1);
  assert.equal(skip.view.end.keepGoing?.available, 2);
  assert.equal(quiz(sessions.undoSkip(skip.skipped.answerId)).sessionId, batch);
  assert.equal(openSitting(db)?.kind, "extra");
  assert.equal(openSitting(db)?.courseCode, "ab");
  sessions.finishForNow(batch);
  assert.equal(quiz(sessions.resume(start(null))).question.noteId, "xy-01");
});

test("every course in Library order, zero minutes, nothing due, no fit and Off", (t) => {
  const { db, due, sessions, start } = setup(t, 0);
  assert.deepEqual(sessions.overview().courses, []);
  addSubject(db, "ab");
  assert.equal(sessions.overview().mixed.canKeepGoing, false);
  due("ab", "ab-01", undefined, "word ".repeat(190));
  for (let i = 1; i <= 17; i++) {
    const code = "a" + String.fromCharCode(98 + i);
    addSubject(db, code, "off");
    db.prepare("UPDATE subjects SET name = ? WHERE code = ?").run("An introduction to the study of river sediments " + i, code);
    if ([1, 2, 11, 17].includes(i)) {
      const day = sessions.overview();
      assert.equal(day.courses.length, i + 1);
      assert.equal(day.courses[i]?.order, i);
      assert.equal(day.courses[i]?.code, code);
    }
  }
  assert.equal(sessions.overview().minutesSet, true);
  assert.equal(sessions.overview().mixed.left.questions, 0);
  const quizId = start("ab", { kind: "extra", keepGoing: "all" });
  assert.equal(quiz(sessions.resume(quizId)).total, 1);
  sessions.finishForNow(quizId);
  setMinutes(db, sameMinutes(1));
  due("ab", "ab-02", undefined, "word ".repeat(190));
  assert.equal(sessions.overview().mixed.extras, 2);
  setPriority(db, "ab", "off");
  assert.equal(sessions.overview().mixed.extras, 0);
  assert.equal(sessions.overview().mixed.left.questions, 0);
});

test("crossing 4 a.m. retires a paused quiz but keeps the unread answers for their course", (t) => {
  const { db, now, due, start, sessions, today, reopen } = setup(t);
  addSubject(db, "ab");
  addSubject(db, "xy");
  due("ab", "ab-01");
  due("ab", "ab-02");
  due("xy", "xy-01");
  const id = start("ab");
  const first = quiz(sessions.resume(id));
  sessions.submit(first.question.answerId, pass);
  now.setTime(new Date(addDays(today, 1) + "T03:59:00").getTime());
  assert.equal(reopen().overview().active?.sessionId, id);
  now.setHours(4);
  const back = reopen();
  const day = back.overview();
  assert.equal(day.active, null);
  assert.equal(sittingById(db, id)?.endedHow, "closed_unfinished");
  assert.equal(day.courses[0]?.earlier, 1);
  assert.equal(day.courses[1]?.earlier, 0);
  assert.equal(db.prepare("SELECT * FROM review_rows").get(), undefined);
  assert.equal(back.resume(id).kind, "overview");
});

test("an unseen shared pass survives leaving the answers page and is reviewed once across courses", (t) => {
  const { db, now, due, start, sessions, today, reopen } = setup(t);
  addSubject(db, "ab");
  addSubject(db, "xy");
  due("ab", "ab-01", "xy");
  due("ab", "ab-02");
  const first = quiz(sessions.resume(start("ab")));
  assert.equal(first.question.noteId, "ab-01");
  sessions.submit(first.question.answerId, pass);
  now.setTime(new Date(addDays(today, 1) + "T04:01:00").getTime());
  setMinutes(db, sameMinutes(0));
  const back = reopen();
  const day = back.overview();
  assert.equal(day.mixed.earlier, 1);
  assert.deepEqual(day.courses.map((c) => c.earlier), [1, 1]);
  const id = back.start({ studyDay: day.studyDay, courseCode: "xy", kind: "earlier" });
  assert.ok(id);
  assert.equal(db.prepare("SELECT * FROM review_rows").get(), undefined);
  const screen = back.resume(id);
  assert.equal(screen.kind, "review");
  assert.equal(screen.screen.carried[0]?.subject, "XY");
  back.screenLeft(id);
  assert.deepEqual(reopen().resume(id), screen);
  back.continueReview(id);
  assert.deepEqual(back.overview().courses.map((c) => c.earlier), [0, 0]);
});

test("the default sitting is mixed and planned, and Practice conversations occupy no Review place", (t) => {
  const { db, today, sessions } = setup(t);
  const insert = db.prepare("INSERT INTO review_sessions (study_day, began_at, step, queue, mode) VALUES (?, 't', ?, '[]', ?)");
  insert.run(today, "conversation", "practice");
  assert.equal(sessions.overview().active, null);
  const saved = insert.run(today, "quiz", "review");
  const sitting = openSitting(db);
  assert.equal(sitting?.id, saved.lastInsertRowid);
  assert.equal(sitting?.kind, "planned");
  assert.equal(sitting?.courseCode, null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { CLASS_WRITE_AHEAD, LessonService, WRITE_AHEAD, markLessonReplaced, type LessonServiceDeps } from "../src/core/teach/lessons.ts";
import { claimsPath } from "../src/core/notes/paths.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import type { LearnEvent } from "../src/shared/learn.ts";
import { questionsOf, rightResponse, type Answers, type Lesson, type Question } from "../src/shared/lesson.ts";
import type { ClaimsFile } from "../src/shared/claims.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { assistantText, fakeQuery, resultError, resultOk } from "./helpers/fake-query.ts";
import { lessonFigures } from "../src/shared/figures.ts";
import type { Figures } from "../src/core/figures/figures.ts";
import { model, picture, rig } from "./helpers/figures-rig.ts";
import { CLAIMS, goodLesson, scriptedTeacher, simpleLesson, writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy, tempStudyDir, type TempStudy } from "./helpers/temp.ts";

const NOW = new Date("2026-11-24T20:15:00Z");

interface Setup {
  study: TempStudy;
  store: NoteStore;
  service: LessonService;
  events: LearnEvent[];
  finished: { lessonId: number; noteId: string; title: string }[];
}

async function setup(query: LessonServiceDeps["query"], extra: Partial<LessonServiceDeps> | ((study: TempStudy, store: NoteStore) => Partial<LessonServiceDeps>) = {}): Promise<Setup> {
  const study = tempStudy();
  const store = await NoteStore.open(study.dir, study.db, () => NOW);
  await writeFixtureNotes(study.dir, store);
  const events: LearnEvent[] = [];
  const finished: Setup["finished"] = [];
  const service = new LessonService({
    db: study.db,
    studyDir: study.dir,
    notes: store,
    clock: () => NOW,
    tempRoot: study.dir,
    ...(query === undefined ? {} : { query }),
    onEvent: (e) => events.push(e),
    onFinished: (info) => finished.push(info),
    ...(typeof extra === "function" ? extra(study, store) : extra),
  });
  return { study, store, service, events, finished };
}

/** Answers every question of a view with "I don't know" or the right answer. */
function answerAll(lesson: Lesson, right: boolean): Answers {
  const answers: Answers = {};
  for (const q of questionsOf(lesson)) {
    if (!right) answers[q.id] = { kind: "idk" };
    else answers[q.id] = rightResponse(q);
  }
  return answers;
}

test("the list holds the ready notes not yet started, prerequisites first; notes not ready or without claims are left out", async () => {
  const s = await setup(undefined);
  try {
    const list = s.service.list();
    assert.deepEqual(list.entries.map((e) => e.id), ["cd-01", "cd-05", "cd-09"]);
    assert.equal(list.startedCount, 0);
    const binary = list.entries.find((e) => e.id === "cd-05");
    assert.deepEqual(binary?.buildsOn, ["Array"]);
    assert.equal(binary?.status, "none");
  } finally {
    s.study.dispose();
  }
});

test("a started concept leaves the list, and its prerequisite no longer needs pointing out", async () => {
  const s = await setup(undefined);
  try {
    s.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('cd-01', ?, '2026-11-24', 'lesson')").run(NOW.toISOString());
    const list = s.service.list();
    assert.deepEqual(list.entries.map((e) => e.id), ["cd-05", "cd-09"]);
    assert.deepEqual(list.entries[0]?.buildsOn, []);
    assert.equal(list.startedCount, 1);
  } finally {
    s.study.dispose();
  }
});

test("opening writes the lesson with the Teacher and logs the call; opening again reuses it with no second call", async () => {
  const fake = scriptedTeacher([goodLesson()]);
  const s = await setup(fake);
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    assert.equal(opened.view.lesson.conceptTitle, "Binary search");
    assert.equal(opened.view.noteId, "cd-05");
    assert.equal(fake.seen.length, 1);
    // The request names the job's model and carries the note as the Teacher may see it.
    assert.equal(fake.seen[0]?.options.model, "claude-opus-5-5");
    assert.match(fake.seen[0]?.prompt ?? "", /Binary search finds a value in a sorted array\.⟦c1⟧/);
    assert.doesNotMatch(fake.seen[0]?.prompt ?? "", /always the fastest search/);

    const calls = s.study.db.prepare("SELECT job, outcome, attempts FROM model_calls").all();
    assert.deepEqual(calls.map((c) => ({ ...c })), [{ job: "teacher", outcome: "ok", attempts: 1 }]);
    const row = s.study.db.prepare("SELECT state, call_id, author, opened_at FROM lessons").get() as { state: string; call_id: number; author: string; opened_at: string };
    assert.equal(row.state, "written");
    assert.equal(row.opened_at, NOW.toISOString());
    assert.equal(JSON.parse(row.author).model, "claude-opus-5-5");
    // The page names the model that wrote the lesson, and the day, from what was recorded with it.
    assert.deepEqual(opened.view.byline, { by: "model", model: "claude-opus-5-5", at: NOW.toISOString() });

    const again = await s.service.open("cd-05");
    assert.ok(again.ok);
    assert.deepEqual(again.view.byline, opened.view.byline, "a reopened lesson names the same writer");
    assert.ok(again.ok);
    assert.equal(again.view.lessonId, opened.view.lessonId);
    assert.equal(fake.seen.length, 1);

    // A course renamed after the lesson was written: the kept lesson is still the one shown, under the course's new name.
    assert.equal(again.view.lesson.subject, "Coding");
    s.study.db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Interview coding', 'taught', 0, ?)").run(NOW.toISOString());
    const renamed = await s.service.open("cd-05");
    assert.ok(renamed.ok);
    assert.equal(renamed.view.lessonId, opened.view.lessonId);
    assert.equal(renamed.view.lesson.subject, "Interview coding");
    assert.equal(fake.seen.length, 1);
  } finally {
    s.study.dispose();
  }
});

test("a lesson that cites an unusable claim goes back once, and the rewrite is what the user gets", async () => {
  const bad = goodLesson();
  bad.blocks[0] = { kind: "text", text: "It is always the fastest.", source: { type: "note", refs: [{ note: "cd-05", claim: "c3" }] } };
  const fake = scriptedTeacher([bad, goodLesson()]);
  const s = await setup(fake);
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    assert.doesNotMatch(JSON.stringify(opened.view.lesson.blocks), /always the fastest/);
    const call = s.study.db.prepare("SELECT outcome, attempts FROM model_calls").get();
    assert.deepEqual({ ...call }, { outcome: "ok", attempts: 2 });
    assert.ok(s.events.some((e) => e.kind === "stage" && e.stage === "rewriting"));
  } finally {
    s.study.dispose();
  }
});

test("two refusals leave no lesson, and the user is told in plain words", async () => {
  const bad = goodLesson();
  bad.blocks[0] = { kind: "text", text: "x", source: { type: "note", refs: [{ note: "cd-05", claim: "c9" }] } };
  const s = await setup(scriptedTeacher([bad, bad]));
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(!opened.ok);
    assert.match(opened.message, /did not pass the app's checks/);
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM lessons").get()?.["n"], 0);
    assert.ok(s.events.some((e) => e.kind === "failed"));
  } finally {
    s.study.dispose();
  }
});

test("when Claude is signed out the message says what to do", async () => {
  const signedOut = fakeQuery(async () => [assistantText("Not logged in. Please run /login", "authentication_failed"), resultError("Not logged in. Please run /login")]);
  const s = await setup(signedOut);
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(!opened.ok);
    assert.match(opened.message, /signed out/);
  } finally {
    s.study.dispose();
  }
});

test("answers are saved as given; a changed answer, a stranger's question and a wrong shape are dropped", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const { lessonId, lesson } = opened.view;
    const answers = answerAll(lesson, true);
    assert.equal(s.service.saveAnswers(lessonId, { q1: answers["q1"], q9: { kind: "idk" }, q2: { kind: "pick", choice: "nope" } }), true);
    const afterFirst = JSON.parse((s.study.db.prepare("SELECT answers FROM lessons").get() as { answers: string }).answers);
    assert.deepEqual(Object.keys(afterFirst), ["q1"]);
    // An answer, once given, stays.
    s.service.saveAnswers(lessonId, { q1: { kind: "idk" } });
    assert.deepEqual(JSON.parse((s.study.db.prepare("SELECT answers FROM lessons").get() as { answers: string }).answers).q1, answers["q1"]);
  } finally {
    s.study.dispose();
  }
});

test("a lesson's question takes more tries after a miss: the first try is kept as the answer, and finishing waits until each is done", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const { lessonId, lesson } = opened.view;
    const answers = answerAll(lesson, true);
    const q1 = questionsOf(lesson)[0] as Question;
    assert.ok(q1.body.format === "pick");
    const wrong = { kind: "pick" as const, choice: q1.body.options.find((o) => !o.right)?.id as string };
    s.service.saveAnswers(lessonId, { ...answers, q1: { ...wrong, later: [] } });
    const early = s.service.finish(lessonId);
    assert.ok(!early.ok, "q1 is still open after one wrong try");
    s.service.saveAnswers(lessonId, { ...answers, q1: { ...answers["q1"], later: [] } });
    s.service.saveAnswers(lessonId, { ...answers, q1: { ...wrong, later: [answers["q1"]] } });
    const saved = JSON.parse((s.study.db.prepare("SELECT answers FROM lessons").get() as { answers: string }).answers);
    assert.deepEqual(saved.q1, { ...wrong, later: [answers["q1"]] }, "the first try stays; the right second try is added after it");
    assert.ok(s.service.finish(lessonId).ok);
  } finally {
    s.study.dispose();
  }
});

test("finishing needs every question answered, then starts the concept and keeps the lesson as shown with its answers", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const { lessonId, lesson } = opened.view;

    const early = s.service.finish(lessonId);
    assert.ok(!early.ok);
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM concept_starts").get()?.["n"], 0);

    const answers = answerAll(lesson, false);
    s.service.saveAnswers(lessonId, answers);
    const done = s.service.finish(lessonId);
    assert.ok(done.ok);
    assert.deepEqual(done.next, { id: "cd-01", title: "Array" }, "the concept after it in teaching order");
    assert.equal(done.started, true);

    const start = s.study.db.prepare("SELECT note_id, started_at, study_day, how, lesson_id FROM concept_starts").get();
    assert.deepEqual({ ...start }, { note_id: "cd-05", started_at: NOW.toISOString(), study_day: studyDayOf(NOW), how: "lesson", lesson_id: lessonId });
    const row = s.study.db.prepare("SELECT state, finished_at, finished_study_day, answers, lesson FROM lessons").get() as Record<string, string>;
    assert.equal(row["state"], "finished");
    assert.equal(row["finished_at"], NOW.toISOString());
    assert.equal(row["finished_study_day"], studyDayOf(NOW));
    assert.deepEqual(JSON.parse(row["answers"] as string), answers);
    assert.deepEqual(JSON.parse(row["lesson"] as string), lesson);
    // The backup hook ran once, with the concept's title.
    assert.deepEqual(s.finished, [{ lessonId, noteId: "cd-05", title: "Binary search" }]);
    assert.ok(!s.service.list().entries.some((e) => e.id === "cd-05"));
    // Finishing twice starts nothing more.
    assert.ok(!s.service.finish(lessonId).ok);
    assert.equal(s.finished.length, 1);
  } finally {
    s.study.dispose();
  }
});

test("a concept its class started stays in Learn, its lesson optional and not counted as next on Home, until a lesson on it is finished", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    s.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES ('cd-05', ?, ?, 'class', NULL)").run(NOW.toISOString(), studyDayOf(NOW));
    const listed = s.service.list();
    assert.deepEqual(
      listed.entries.map((e) => [e.id, e.startedBy]),
      [
        ["cd-01", null],
        ["cd-05", "class"],
        ["cd-09", null],
      ],
    );
    assert.deepEqual(listed.studiedBefore, []);
    assert.equal(listed.startedCount, 1);
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    s.service.saveAnswers(opened.view.lessonId, answerAll(opened.view.lesson, false));
    const done = s.service.finish(opened.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.started, false, "the class had started it");
    assert.ok(!s.service.list().entries.some((e) => e.id === "cd-05"), "gone once its lesson is finished");
    // The concept keeps the day its class started it: the lesson changes no review date.
    assert.equal((s.study.db.prepare("SELECT how FROM concept_starts WHERE note_id = 'cd-05'").get() as { how: string }).how, "class");
  } finally {
    s.study.dispose();
  }
});

test("a concept marked Studied before is listed on its own, written only when asked, and keeps its start when its lesson is finished", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    s.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES ('cd-05', ?, ?, 'studied', NULL)").run(NOW.toISOString(), studyDayOf(NOW));
    const listed = s.service.list();
    assert.deepEqual(listed.entries.map((e) => e.id), ["cd-01", "cd-09"]);
    assert.deepEqual(
      listed.studiedBefore.map((e) => [e.id, e.startedBy, e.status]),
      [["cd-05", "studied", "none"]],
    );

    // Write lesson writes it; Start opens it; an answer moves it to the unfinished lessons at the top, holding back no other lesson.
    assert.ok((await s.service.write("cd-05")).ok);
    assert.equal(s.service.list().studiedBefore[0]?.status, "written");
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const answers = answerAll(opened.view.lesson, false);
    s.service.saveAnswers(opened.view.lessonId, { q1: answers["q1"] });
    const under = s.service.list();
    assert.deepEqual(under.entries.map((e) => [e.id, e.status, e.waitsFor]), [
      ["cd-05", "in_progress", null],
      ["cd-01", "none", null],
      ["cd-09", "none", null],
    ]);
    assert.deepEqual(under.studiedBefore, []);

    s.service.saveAnswers(opened.view.lessonId, answers);
    const done = s.service.finish(opened.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.started, false);
    assert.equal(done.next, null, "no other Studied before concept is left in its course");
    const after = s.service.list();
    assert.ok(![...after.entries, ...after.studiedBefore].some((e) => e.id === "cd-05"), "gone once its lesson is finished");
    assert.equal((s.study.db.prepare("SELECT how FROM concept_starts WHERE note_id = 'cd-05'").get() as { how: string }).how, "studied");
  } finally {
    s.study.dispose();
  }
});

test("no lesson is written ahead for a concept marked Studied before", async () => {
  const fake = scriptedTeacher([goodLesson()]);
  const s = await setup(fake, { ahead: () => 5 });
  try {
    const start = s.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, ?, NULL)");
    start.run("cd-01", NOW.toISOString(), studyDayOf(NOW), "lesson");
    start.run("cd-09", NOW.toISOString(), studyDayOf(NOW), "lesson");
    start.run("cd-05", NOW.toISOString(), studyDayOf(NOW), "studied");
    await s.service.prepareAhead();
    assert.equal(fake.seen.length, 0);
    assert.equal(s.service.list().studiedBefore[0]?.status, "none");
  } finally {
    s.study.dispose();
  }
});

test("practice questions feed no recall record: finishing writes no answer or review rows", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    s.service.saveAnswers(opened.view.lessonId, answerAll(opened.view.lesson, true));
    assert.ok(s.service.finish(opened.view.lessonId).ok);
    const tables = (s.study.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    // Review's tables exist (its writer's questions, its answers); finishing a lesson writes no question and no answer.
    // Practice has its own attempts table (practice_attempts), which a lesson never writes either.
    assert.ok(!tables.some((t) => (/attempt/.test(t) && t !== "practice_attempts") || (/answer/.test(t) && t !== "review_answers")), tables.join());
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM practice_attempts").get()?.["n"], 0, "practice_attempts");
    for (const table of ["review_questions", "review_answers", "memory_fit", "concept_targets"]) {
      assert.equal(s.study.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.["n"], 0, table);
    }
  } finally {
    s.study.dispose();
  }
});

test("an unfinished lesson comes first, reopens as it was with no rewrite, and holds back the subject's other lessons", async () => {
  const fake = scriptedTeacher([goodLesson()]);
  const s = await setup(fake);
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const answers = answerAll(opened.view.lesson, true);
    s.service.saveAnswers(opened.view.lessonId, { q1: answers["q1"] });

    const list = s.service.list();
    assert.deepEqual(list.entries.map((e) => e.id), ["cd-05", "cd-01", "cd-09"], "the unfinished lesson is first, in spite of its prerequisite");
    assert.equal(list.entries[0]?.status, "in_progress");
    assert.equal(list.entries[0]?.waitsFor, null);
    assert.equal(list.entries[1]?.waitsFor, "Binary search");

    const blocked = await s.service.open("cd-01");
    assert.ok(!blocked.ok);
    assert.match(blocked.message, /Finish your lesson on Binary search first/);

    const reopened = await s.service.open("cd-05");
    assert.ok(reopened.ok);
    assert.deepEqual(reopened.view.answers, { q1: answers["q1"] });
    assert.deepEqual(reopened.view.lesson, opened.view.lesson);
    assert.equal(fake.seen.length, 1);
  } finally {
    s.study.dispose();
  }
});

test("opening a lesson to look, and leaving without answering, does not hold back the other lessons", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const list = s.service.list();
    assert.deepEqual(list.entries.map((e) => e.id), ["cd-01", "cd-05", "cd-09"]);
    assert.ok(list.entries.every((e) => e.waitsFor === null));
    assert.equal(list.entries.find((e) => e.id === "cd-05")?.status, "written");
  } finally {
    s.study.dispose();
  }
});

test("a lesson is replaced only when a claim it used changes", async () => {
  const fake = scriptedTeacher([goodLesson(), goodLesson({ win: "You will be able to find a value fast." })]);
  const s = await setup(fake);
  try {
    const first = await s.service.open("cd-05");
    assert.ok(first.ok);
    // The same claims saved again (only the file's layout changes) keep the lesson.
    const claims = CLAIMS["cd-05"] as ClaimsFile;
    writeFileSync(claimsPath(s.study.dir, "cd-05"), JSON.stringify(claims), "utf8");
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05")?.status, "written");
    // The disputed claim was never used. Clearing it leaves the same lesson in place.
    writeFileSync(claimsPath(s.study.dir, "cd-05"), JSON.stringify({ ...claims, claims: claims.claims.map((c) => (c.id === "c3" ? { ...c, status: "cited" } : c)) }), "utf8");
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05")?.status, "written");
    writeFileSync(claimsPath(s.study.dir, "cd-05"), JSON.stringify({ claims: claims.claims.map((c) => c.id === "c5" ? { ...c, basis: { kind: "computed", detail: "log2(1024) = 10 exactly" } } : c) }), "utf8");
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05")?.status, "none");
    const second = await s.service.open("cd-05");
    assert.ok(second.ok);
    assert.notEqual(second.view.lessonId, first.view.lessonId);
    assert.equal(second.view.lesson.win, "You will be able to find a value fast.");
    assert.equal(s.study.db.prepare("SELECT state FROM lessons WHERE id = ?").get(first.view.lessonId)?.["state"], "replaced");
  } finally {
    s.study.dispose();
  }
});

test("a written lesson marked replaced is written again the next time the concept is opened, and a finished one is refused", async () => {
  const fake = scriptedTeacher([goodLesson(), goodLesson({ win: "You will be able to find a value fast." }), simpleLesson("cd-01")]);
  const s = await setup(fake);
  try {
    const first = await s.service.open("cd-05");
    assert.ok(first.ok);
    s.service.saveAnswers(first.view.lessonId, { q1: { kind: "idk" } });
    const done = markLessonReplaced(s.study.db, first.view.lessonId, () => NOW);
    assert.deepEqual(done, { ok: true, lessonId: first.view.lessonId, noteId: "cd-05", title: "Binary search", answered: 1 });
    assert.equal(s.study.db.prepare("SELECT state FROM lessons WHERE id = ?").get(first.view.lessonId)?.["state"], "replaced");
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'lesson_replaced'").get()?.["n"], 1);
    // The app's normal path: the list shows the concept as not written, and opening it writes a fresh lesson with no answers.
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05")?.status, "none");
    const second = await s.service.open("cd-05");
    assert.ok(second.ok);
    assert.notEqual(second.view.lessonId, first.view.lessonId);
    assert.equal(second.view.lesson.win, "You will be able to find a value fast.");
    assert.deepEqual(second.view.answers, {});

    assert.match((markLessonReplaced(s.study.db, first.view.lessonId) as { message: string }).message, /already replaced/);
    assert.match((markLessonReplaced(s.study.db, 999) as { message: string }).message, /There is no lesson 999/);
    s.service.saveAnswers(second.view.lessonId, answerAll(second.view.lesson, true));
    assert.ok(s.service.finish(second.view.lessonId).ok);
    const refused = markLessonReplaced(s.study.db, second.view.lessonId);
    assert.equal(refused.ok, false);
    assert.match((refused as { message: string }).message, /is finished, so it is kept as it was/);
    assert.equal(s.study.db.prepare("SELECT state FROM lessons WHERE id = ?").get(second.view.lessonId)?.["state"], "finished");
  } finally {
    s.study.dispose();
  }
});

test("scripts/rewrite-lesson.ts lists the lessons that can be replaced, replaces one in the folder named in OTTO_STUDY_DIR, and refuses a finished lesson", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const first = await s.service.open("cd-05");
    assert.ok(first.ok);
    const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/rewrite-lesson.ts", ...args], { env: { ...process.env, OTTO_STUDY_DIR: s.study.dir }, encoding: "utf8" });
    const listed = run("--list");
    assert.equal(listed.status, 0, listed.stderr);
    assert.match(listed.stdout, new RegExp(`^${first.view.lessonId}\\tcd-05\\tBinary search\\topened, 0 answered`, "m"));
    const bad = run("abc");
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /Name the lesson/);
    const done = run(String(first.view.lessonId));
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, new RegExp(`Marked lesson ${first.view.lessonId} \\("Binary search", note cd-05\\) as replaced in `));
    assert.equal(s.study.db.prepare("SELECT state FROM lessons WHERE id = ?").get(first.view.lessonId)?.["state"], "replaced");
    assert.equal(run(String(first.view.lessonId)).status, 1, "a lesson already replaced is not marked again");

    s.study.db.prepare("UPDATE lessons SET state = 'finished' WHERE id = ?").run(first.view.lessonId);
    const finished = run(String(first.view.lessonId));
    assert.equal(finished.status, 1);
    assert.match(finished.stderr, /is finished, so it is kept as it was/);

    // A folder with no study.db is not opened (it would be created empty).
    const empty = tempStudyDir();
    try {
      const none = spawnSync(process.execPath, ["scripts/rewrite-lesson.ts", "1"], { env: { ...process.env, OTTO_STUDY_DIR: empty.dir }, encoding: "utf8" });
      assert.equal(none.status, 1);
      assert.match(none.stderr, /There is no study\.db in /);
    } finally {
      empty.remove();
    }
  } finally {
    s.study.dispose();
  }
});

test("finishing names the lesson's course, and asks the Practice planner where its page may offer to plan ladders", async () => {
  const asked: [string, string][] = [];
  const s = await setup(scriptedTeacher([goodLesson()]), { ladderOffer: (course, noteId) => (asked.push([course, noteId]), { subject: course, section: "Searching" }) });
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    s.service.saveAnswers(opened.view.lessonId, answerAll(opened.view.lesson, false));
    const subject = s.service.list().entries[0]?.subject;
    // The fixture's notes stand in no course's plan; the lesson is given one, as a planned course's lesson has.
    s.study.db.prepare("UPDATE lessons SET course = 'cd'").run();
    const done = s.service.finish(opened.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.course, subject, "the course whose lesson it was, by the name the list uses");
    assert.deepEqual(asked, [["cd", "cd-05"]]);
    assert.deepEqual(done.ladders, { subject: "cd", section: "Searching" });
  } finally {
    s.study.dispose();
  }
});

test("writing ahead writes the next lessons in the background, once, so opening them waits for nothing", async () => {
  const fake = scriptedTeacher([simpleLesson("cd-01"), goodLesson()]);
  const s = await setup(fake);
  try {
    // Two requests while the first runs share one run.
    const a = s.service.prepareAhead();
    const b = s.service.prepareAhead();
    assert.equal(a, b);
    await a;
    assert.equal(fake.seen.length, WRITE_AHEAD);
    const statuses = s.service.list().entries.map((e) => `${e.id}:${e.status}`);
    assert.deepEqual(statuses, ["cd-01:written", "cd-05:written", "cd-09:none"]);
    // Opening the first needs no new call.
    const opened = await s.service.open("cd-01");
    assert.ok(opened.ok);
    assert.equal(fake.seen.length, WRITE_AHEAD);
    // A second run finds nothing left to write.
    await s.service.prepareAhead();
    assert.equal(fake.seen.length, WRITE_AHEAD);
  } finally {
    s.study.dispose();
  }
});

test("lessons written ahead follow the setting: 0 writes none, and Write lesson writes one without opening it", async () => {
  const fake = scriptedTeacher([simpleLesson("cd-01"), goodLesson()]);
  let ahead = 0;
  const s = await setup(fake, { ahead: () => ahead });
  try {
    await s.service.prepareAhead();
    assert.equal(fake.seen.length, 0, "0 ahead: nothing is written");
    // The user asks for the first concept's lesson: written, not opened.
    assert.deepEqual(await s.service.write("cd-01"), { ok: true });
    assert.equal(fake.seen.length, 1);
    assert.deepEqual(s.service.list().entries.map((e) => `${e.id}:${e.status}`), ["cd-01:written", "cd-05:none", "cd-09:none"]);
    // Asking again needs no new call; a concept that is not in the list says why.
    assert.deepEqual(await s.service.write("cd-01"), { ok: true });
    assert.equal(fake.seen.length, 1);
    assert.equal((await s.service.write("zz-99")).ok, false);
    // A larger setting is read at the next run.
    ahead = 2;
    await s.service.prepareAhead();
    assert.equal(fake.seen.length, 2);
    assert.deepEqual(s.service.list().entries.map((e) => `${e.id}:${e.status}`), ["cd-01:written", "cd-05:written", "cd-09:none"]);
  } finally {
    s.study.dispose();
  }
});

test("a course learned in class writes no lessons ahead by default; its own setting writes its first ones; the same pages taught by the app follow the usual setting", async () => {
  const fake = scriptedTeacher([simpleLesson("cd-01"), goodLesson()]);
  let classAhead: number | undefined;
  const s = await setup(fake, { aheadInClass: () => classAhead ?? CLASS_WRITE_AHEAD });
  try {
    s.study.db.prepare("INSERT INTO subjects (code, name, mode, in_class, position, created_at) VALUES ('cd', 'Coding', 'course', 1, 0, ?)").run(NOW.toISOString());
    await s.service.prepareAhead();
    assert.equal(fake.seen.length, 0, "a course learned in class: nothing is written ahead");
    classAhead = 1;
    await s.service.prepareAhead();
    assert.deepEqual(s.service.list().entries.map((e) => `${e.id}:${e.status}`), ["cd-01:written", "cd-05:none", "cd-09:none"]);
    // The same pages taught by the app (kind "course") follow the usual setting (2).
    s.study.db.prepare("UPDATE subjects SET in_class = 0 WHERE code = 'cd'").run();
    await s.service.prepareAhead();
    assert.deepEqual(s.service.list().entries.map((e) => `${e.id}:${e.status}`), ["cd-01:written", "cd-05:written", "cd-09:none"]);
  } finally {
    s.study.dispose();
  }
});

test("opening a lesson that is being written ahead waits for that writing instead of starting another", async () => {
  const fake = scriptedTeacher([simpleLesson("cd-01"), goodLesson()]);
  const s = await setup(fake);
  try {
    const ahead = s.service.prepareAhead();
    const opened = await s.service.open("cd-01");
    await ahead;
    assert.ok(opened.ok);
    assert.equal(fake.seen.length, WRITE_AHEAD, "one call per concept: cd-01 once, cd-05 once");
  } finally {
    s.study.dispose();
  }
});

test("a failure while writing ahead stops the run quietly and leaves the list as it was", async () => {
  const failing = fakeQuery(async () => [assistantText("Not logged in", "authentication_failed"), resultError("Not logged in")]);
  const s = await setup(failing);
  try {
    await s.service.prepareAhead();
    assert.equal(failing.seen.length, 1, "no hammering after the first failure");
    assert.ok(s.service.list().entries.every((e) => e.status === "none"));
  } finally {
    s.study.dispose();
  }
});

test("a model that answered with no lesson at all is reported, not stored", async () => {
  const silent = fakeQuery(async () => [assistantText("I would rather not."), resultOk()]);
  const s = await setup(silent);
  try {
    const opened = await s.service.open("cd-01");
    assert.ok(!opened.ok);
    assert.equal(s.study.db.prepare("SELECT COUNT(*) AS n FROM lessons").get()?.["n"], 0);
  } finally {
    s.study.dispose();
  }
});

test("a concept that is not ready to learn cannot be opened", async () => {
  const s = await setup(undefined);
  try {
    for (const id of ["cd-03", "cd-04", "cd-99"]) {
      const opened = await s.service.open(id);
      assert.ok(!opened.ok, id);
    }
  } finally {
    s.study.dispose();
  }
});

test("the notes store is the only writer of notes: the service leaves the notes folder untouched", async () => {
  const s = await setup(scriptedTeacher([goodLesson()]));
  try {
    const before = s.store.list().map((n) => n.id + n.body);
    await s.service.open("cd-05");
    assert.deepEqual(s.store.list().map((n) => n.id + n.body), before);
  } finally {
    s.study.dispose();
  }
});

// ---- Figures

const LESSON_FIGURE = "![A sorted row of eight boxes with the middle one marked](figure:f1)";

/** The good lesson with a figure after its first paragraph. */
function lessonWithFigure(): ReturnType<typeof goodLesson> {
  const lesson = goodLesson();
  const [first, ...rest] = lesson.blocks;
  assert.ok(first?.kind === "text");
  return { ...lesson, blocks: [{ ...first, text: `${first.text}\n\n${LESSON_FIGURE}` }, ...rest], figures: [{ id: "f1", notice: "The middle box is the one that is compared first.", details: "8 boxes", hidden: "" }] };
}

test("a lesson is kept with its figure asked for, and the figure is drawn afterwards; a figure's line in a heading is refused", async () => {
  const m = model((figure) => picture(figure));
  let figures: Figures | undefined;
  const inHeading = { ...lessonWithFigure(), blocks: [{ kind: "heading" as const, text: LESSON_FIGURE }, ...lessonWithFigure().blocks] };
  const fake = scriptedTeacher([inHeading, lessonWithFigure()]);
  const s = await setup(fake, (study, store) => {
    figures = rig(study, store, m).figures;
    return { figures };
  });
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok, JSON.stringify(opened));
    assert.match(fake.seen[0]?.prompt ?? "", /FIGURES\nA new figure can be drawn for this lesson\./);
    assert.ok(String(fake.seen[0]?.options.systemPrompt).includes("Figures are optional."));
    const first = opened.view.lesson.blocks[0];
    assert.ok(first?.kind === "text" && first.text.endsWith(LESSON_FIGURE), "the rewrite, with its figure's line, is the lesson");

    await figures?.idle();
    const owner = lessonFigures(opened.view.lessonId);
    assert.deepEqual(figures?.figuresOf(owner).map((f) => [f.id, f.shows, f.state]), [["f1", "A sorted row of eight boxes with the middle one marked", "drawn"]]);
    // The figure writer reads the whole lesson, with what the learner sees only after answering marked as such.
    const drawing = m.query.seen[0]?.prompt ?? "";
    assert.match(drawing, /This text is a lesson/);
    assert.match(drawing, /Predict first:\n\nHow many halvings[\s\S]*Shown after the learner answers:\n\nAbout 10/);
    assert.match(drawing, /- To use exactly: 8 boxes/);
  } finally {
    await figures?.stop();
    s.study.dispose();
  }
});

test("a lesson written where no figure can be drawn is told so, and one that asks for a figure anyway goes back", async () => {
  const fake = scriptedTeacher([lessonWithFigure(), goodLesson()]);
  const s = await setup(fake);
  try {
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok, JSON.stringify(opened));
    assert.match(fake.seen[0]?.prompt ?? "", /FIGURES\nNo figure can be drawn now\. Write this lesson without one\./);
    const first = opened.view.lesson.blocks[0];
    assert.ok(first?.kind === "text" && !first.text.includes("figure:"));
  } finally {
    s.study.dispose();
  }
});

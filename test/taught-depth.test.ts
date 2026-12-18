// How far a note was taught is read one way by Review and Practice (teach/taught.ts): a course planned later that asks more of a note an
// earlier course taught gets a lesson that goes deeper, and until it is finished Review asks at what was taught and the skill waits
// (the user, 2026-12-17).
import { test } from "node:test";
import assert from "node:assert/strict";
import { NoteStore } from "../src/core/notes/store.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { askedDepth, skillOpenDay, type Taught } from "../src/core/teach/taught.ts";
import { loadConceptInfos, loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { outOfDateQuestions } from "../src/core/review/freshness.ts";
import { syncNew } from "../src/core/practice/rules.ts";
import { entryById, insertEntry } from "../src/core/practice/store.ts";
import type { StudyDb } from "../src/core/db.ts";
import type { Depth } from "../src/shared/courses.ts";
import { writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const TODAY = "2026-12-17";
const clock = (): Date => new Date(`${TODAY}T12:00:00Z`);

/** Two courses: Coding (cd) holds Binary search (cd-05) at `codingDepth`; Algorithms (al), planned later, reuses it at `algorithmsDepth`. */
async function setup(codingDepth: Depth, algorithmsDepth: Depth): Promise<TempStudy> {
  const study = tempStudy();
  const store = await NoteStore.open(study.dir, study.db, clock);
  await writeFixtureNotes(study.dir, store);
  const db = study.db;
  const subject = db.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, created_at) VALUES (?, ?, 'taught', ?, 1, 'medium', 'x')");
  subject.run("cd", "Coding", 1);
  subject.run("al", "Algorithms", 2);
  const concept = db.prepare(
    `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, 'cd-05', 1, 'Binary search', ?, 'r', '{}', ?, 'x')`,
  );
  concept.run("cd", "k5", codingDepth, "done");
  concept.run("al", "a1", algorithmsDepth, "existing");
  return study;
}

/** A finished lesson on Binary search at a depth, on a day; the first one starts the concept. */
function finish(db: StudyDb, depth: Depth, day: string, course = "cd"): void {
  const at = `${day}T18:00:00.000Z`;
  const id = Number(
    db
      .prepare(
        `INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, opened_at, answers, finished_at, finished_study_day, course, depth)
         VALUES ('cd-05', 'h', ?, ?, '{}', '{}', 'finished', ?, '{}', ?, ?, ?, ?)`,
      )
      .run(at, day, at, at, day, course, depth).lastInsertRowid,
  );
  db.prepare("INSERT OR IGNORE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES ('cd-05', ?, ?, 'lesson', ?)").run(at, day, id);
}

test("Review asks at what was taught, and a note only taught at Reference waits for the lesson that goes deeper", async () => {
  const study = await setup("Reference", "Understand");
  try {
    finish(study.db, "Reference", "2026-12-10");
    assert.equal(loadConceptInfos(study.db).get("cd-05")?.depth, "Reference");
    assert.equal(schedulesOf(loadScheduleContext(study.db, TODAY, clock)).has("cd-05"), false, "not asked about before its deeper lesson");

    finish(study.db, "Understand", "2026-12-16", "al");
    assert.equal(loadConceptInfos(study.db).get("cd-05")?.depth, "Understand");
    assert.equal(schedulesOf(loadScheduleContext(study.db, TODAY, clock)).has("cd-05"), true, "the deeper lesson puts it in Review");
  } finally {
    study.dispose();
  }
});

/** A waiting Review question on Binary search, written at a depth, current in every other way. */
function waitingQuestion(study: TempStudy, depth: Depth): void {
  study.db
    .prepare("INSERT INTO review_questions (note_id, note_hash, last_answer_id, written_at, study_day, author, input, question, state) VALUES ('cd-05', ?, NULL, 'x', ?, '{}', ?, '{}', 'ready')")
    .run(noteHash(study.dir, "cd-05"), TODAY, JSON.stringify({ depth }));
}

test("a waiting question written at a shallower level is out of date once the lesson that goes deeper is finished", async () => {
  const study = await setup("Recognize", "Understand");
  try {
    finish(study.db, "Recognize", "2026-12-10");
    waitingQuestion(study, "Recognize");
    const check = (): string[] => outOfDateQuestions(study.db, study.dir, ["cd-05"]).map((o) => o.reason);
    assert.deepEqual(check(), [], "before the deeper lesson Review keeps to Recognize");
    finish(study.db, "Understand", "2026-12-16", "al");
    assert.deepEqual(check(), ["depth_changed"]);
  } finally {
    study.dispose();
  }
});

test("a move between Understand and Apply keeps the waiting question: an Apply concept is asked at Understand", async () => {
  const study = await setup("Understand", "Apply");
  try {
    finish(study.db, "Understand", "2026-12-10");
    waitingQuestion(study, "Understand");
    finish(study.db, "Apply", "2026-12-16", "al");
    assert.deepEqual(outOfDateQuestions(study.db, study.dir, ["cd-05"]), []);
  } finally {
    study.dispose();
  }
});

test("a skill taught at a shallower depth for another course opens for Practice on the day its Apply lesson is finished", async () => {
  const study = await setup("Understand", "Apply");
  try {
    const db = study.db;
    const id = insertEntry(db, { kind: "skill", subject: "al", section: "Searching", key: "a1", conceptKey: "a1", noteId: "cd-05", title: "Binary search", position: 1, recipe: null }, clock);
    finish(db, "Understand", "2026-12-10");
    assert.deepEqual(syncNew({ db, clock }), [], "started at Understand: the skill waits for its lesson at Apply");
    finish(db, "Apply", "2026-12-16", "al");
    assert.deepEqual(syncNew({ db, clock }), [id]);
    assert.equal(entryById(db, id)?.joinedNewDay, "2026-12-16");
  } finally {
    study.dispose();
  }
});

test("when a skill opens: a start with no lesson or a class opens it at once; a lesson must have taught it at Apply", () => {
  const taught = (depth: Depth, finishedDay: string): Taught => ({ lessonId: 1, course: "cd", depth, finishedDay });
  assert.equal(skillOpenDay(undefined, undefined, false), null);
  assert.equal(skillOpenDay({ day: "2026-12-10", how: "studied" }, taught("Recognize", "2026-12-12"), false), "2026-12-10", "a Studied before mark is the user's word");
  assert.equal(skillOpenDay({ day: "2026-12-10", how: "lesson" }, taught("Understand", "2026-12-10"), true), "2026-12-10", "a course learned in class needs no lesson");
  assert.equal(skillOpenDay({ day: "2026-12-10", how: "lesson" }, undefined, false), "2026-12-10", "a lesson kept with no depth");
  assert.equal(skillOpenDay({ day: "2026-12-10", how: "lesson" }, taught("Understand", "2026-12-10"), false), null);
  assert.equal(skillOpenDay({ day: "2026-12-10", how: "lesson" }, taught("Apply", "2026-12-14"), false), "2026-12-14");
  assert.equal(askedDepth("Apply", "Recognize"), "Recognize");
  assert.equal(askedDepth("Recognize", "Apply"), "Recognize", "a course that asks less is asked at what it asks");
  assert.equal(askedDepth("Understand", null), "Understand");
});

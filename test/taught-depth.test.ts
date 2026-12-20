// How far a note was taught is read one way by Review and Practice (teach/taught.ts): a course planned later that asks more of a note an
// earlier course taught gets a lesson that goes deeper, and until it is finished Review asks at what was taught and the skill waits
// (the user, 2026-12-17).
import { test } from "node:test";
import assert from "node:assert/strict";
import { NoteStore } from "../src/core/notes/store.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { askedDepth, deepestTaught, skillOpenDay } from "../src/core/teach/taught.ts";
import { deeperOwed } from "../src/core/teach/lessons.ts";
import { markConceptStudied } from "../src/core/librarian/studied.ts";
import { DEPTHS } from "../src/shared/courses.ts";
import { loadConceptInfos, loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { outOfDateQuestions } from "../src/core/review/freshness.ts";
import { syncNew } from "../src/core/practice/rules.ts";
import { entryById, insertEntry, skillOpening } from "../src/core/practice/store.ts";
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

test("a skill waits for Apply whatever started the note, except for a legacy lesson with no recorded depth", () => {
  assert.equal(skillOpenDay(undefined, undefined), null);
  const start = { day: "2026-12-10", how: "lesson" };
  assert.equal(skillOpenDay(start, undefined), start.day);
  for (const how of ["lesson", "studied", "class", "split"]) {
    assert.equal(skillOpenDay({ ...start, how }, { depth: "Understand", finishedDay: start.day }), null);
    assert.equal(skillOpenDay({ ...start, how }, { depth: "Apply", finishedDay: "2026-12-14" }), "2026-12-14");
  }
  assert.equal(askedDepth("Apply", "Recognize"), "Recognize");
  assert.equal(askedDepth("Recognize", "Apply"), "Recognize", "a course that asks less is asked at what it asks");
  assert.equal(askedDepth("Understand", null), "Understand");
});

test("a tick before or after the second course's yes gives the same lesson, Review and Practice at every pair of depths", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    const subject = db.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, created_at) VALUES (?, ?, 'taught', ?, 1, 'medium', 'x')");
    subject.run("pt", "Patterns", 1);
    subject.run("we", "Weaving", 2);
    const add = db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, ?, 'Weave', ?, '', '{}', ?, 'x')");
    let i = 0;
    for (const known of DEPTHS) for (const need of DEPTHS) for (const before of [true, false]) {
      const key = `weave-${++i}`;
      const id = `pt-${i}`;
      add.run("pt", key, id, i, known, "done");
      if (before) markConceptStudied(db, "pt", key, true, clock);
      add.run("we", key, id, i, need, "existing");
      if (!before) markConceptStudied(db, "pt", key, true, clock);
      assert.equal(deeperOwed(db).has(id), DEPTHS.indexOf(need) > DEPTHS.indexOf(known), `${known} to ${need}`);
      assert.equal(loadConceptInfos(db).get(id)?.depth, known);
      if (need === "Apply") assert.equal(skillOpening(db)("we", id), known === "Apply" ? TODAY : null);
      assert.equal(schedulesOf(loadScheduleContext(db, TODAY, clock)).has(id), known !== "Reference");
    }
  } finally {
    study.dispose();
  }
});

test("a deeper tick after a shallow lesson opens Practice on the tick's day without moving Review", async () => {
  const study = await setup("Understand", "Apply");
  try {
    const db = study.db;
    finish(db, "Understand", "2026-12-10");
    assert.ok(deeperOwed(db).has("cd-05"));
    markConceptStudied(db, "al", "a1", true, clock);
    assert.equal(deepestTaught(db).get("cd-05")?.depth, "Apply");
    assert.equal(deeperOwed(db).size, 0);
    assert.equal(skillOpening(db)("al", "cd-05"), TODAY);
    assert.equal(db.prepare("SELECT study_day FROM concept_starts").get()?.study_day, "2026-12-10");
    markConceptStudied(db, "al", "a1", false, clock);
    assert.equal(skillOpening(db)("al", "cd-05"), null);
    assert.ok(deeperOwed(db).has("cd-05"));
  } finally {
    study.dispose();
  }
});

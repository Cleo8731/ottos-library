// Studied before on a note several courses hold, on a note a course reuses before it is written, and on a concept whose lesson is
// finished (src/core/librarian/studied.ts): the marks a note page's tick makes must keep every course's word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate, openDbFile, type StudyDb } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { markConceptStudied, markStudied, startIfStudied } from "../src/core/librarian/studied.ts";
import { setInClass, startClassNotes, startIfInClass } from "../src/core/librarian/in-class.ts";
import { deepestTaught, startSplit } from "../src/core/teach/taught.ts";
import { deeperOwed } from "../src/core/teach/lessons.ts";
import { entryById, insertEntry, replaceRungs, skillOpening } from "../src/core/practice/store.ts";
import { checkSkillStarts, placeEntry } from "../src/core/practice/start.ts";
import { replayEntry } from "../src/core/practice/replay.ts";
import { syncNew } from "../src/core/practice/rules.ts";
import { addSubject } from "./helpers/review-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";

const at = (): Date => new Date(2026, 11, 15, 12);

/** Two courses, Coding (cd) and System design (sd), each with an approved plan of one section; sd reuses Coding's note cd-01. */
function twoCourses(db: StudyDb, cdStatus = "done"): void {
  addSubject(db, "cd");
  addSubject(db, "sd");
  const concept = (key: string) => ({ key, title: key, idea: "", terms: [], kind: "idea", depth: "Understand", depthReason: "", prerequisites: [], kindOf: null, existingNote: null, passages: [] });
  const plan = (title: string, keys: string[]) => JSON.stringify({ summary: "", references: [], sections: [{ title, concepts: keys.map(concept) }], forwardLinks: [] });
  const addPlan = (code: string, title: string, keys: string[]) =>
    db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits, planned_at, approved_at) VALUES (?, 'approved', ?, '{}', 'x', 'x')").run(code, plan(title, keys));
  const addRow = (code: string, key: string, noteId: string, status: string, position: number) =>
    db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, ?, ?, 'Understand', '', '{}', ?, 'x')").run(code, key, noteId, position, key, status);
  addPlan("cd", "Searching", ["array"]);
  addPlan("sd", "Scaling out", ["array-again"]);
  addRow("cd", "array", "cd-01", cdStatus, 1);
  addRow("sd", "array-again", "cd-01", "existing", 1);
}

const startOf = (db: StudyDb, noteId: string): string | null => (db.prepare("SELECT how FROM concept_starts WHERE note_id = ?").get(noteId) as { how: string } | undefined)?.how ?? null;

function skill(db: StudyDb, subject: string, key: string): number {
  const id = insertEntry(db, { subject, key, task: subject === "cd" ? "Trace the ordering" : "Write the comparison", title: "Arrange", kind: "skill", section: "Basics", noteId: "cd-01", conceptKey: key, position: 1, recipe: null }, at);
  replaceRungs(db, id, [1, 2, 3, 4, 5].map((number) => ({ number, kind: "plain", items: [] })), null, at);
  placeEntry(db, id);
  return id;
}

test("a split keeps the older note's knowledge at the split, and the new course can still need more", () => {
  const s = tempStudy();
  try {
    const db = s.db;
    twoCourses(db);
    db.exec("UPDATE plan_concepts SET depth = 'Apply' WHERE subject_code = 'sd'");
    markConceptStudied(db, "cd", "array", true, at);
    db.exec("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('sd','order','lib-01',2,'Order','Apply','','{}','done','x')");
    startSplit(db, "lib-01", "cd-01", at());
    markConceptStudied(db, "sd", "array-again", true, at);
    assert.equal(deepestTaught(db).get("cd-01")?.depth, "Apply");
    assert.equal(deepestTaught(db).get("lib-01")?.depth, "Understand");
    assert.equal(deeperOwed(db).get("lib-01")?.lens.subject, "sd");
    assert.equal(skillOpening(db)("sd", "lib-01"), null);
  } finally {
    s.dispose();
  }
});

test("existing class and split starts keep their dates and an untouched ladder loses an unrelated tick's lift", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 61), at);
  try {
    twoCourses(db);
    db.exec(`
      UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'cd';
      UPDATE plan_concepts SET depth = 'Apply' WHERE subject_code = 'sd';
      INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('cd-01', '2026-12-10', '2026-12-10', 'class'), ('lib-01', '2026-12-11', '2026-12-11', 'split');
      INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
      VALUES ('sd','order','lib-01',2,'Order','Apply','','{"splitFrom":"cd-01"}','done','x');
    `);
    migrate(db, MIGRATIONS, at);
    assert.equal(deepestTaught(db).get("cd-01")?.finishedDay, "2026-12-10");
    assert.equal(deepestTaught(db).get("lib-01")?.depth, "Understand");
    const id = skill(db, "sd", "array-again");
    markConceptStudied(db, "cd", "array", true, at);
    db.prepare("UPDATE practice_entries SET phase = 'climbing', rung = 3, joined_new_day = '2026-12-12' WHERE id = ?").run(id);
    checkSkillStarts(db);
    const entry = entryById(db, id);
    assert.deepEqual([entry?.phase, entry?.rung, entry?.joinedNewDay], ["new", 1, null]);
  } finally {
    db.close();
  }
});

test("a tick lifts only its course's skill, even when another course started the note and when replayed", () => {
  const s = tempStudy();
  try {
    const db = s.db;
    twoCourses(db);
    db.exec("UPDATE plan_concepts SET depth = 'Apply'");
    markStudied(db, "cd", "Searching", true, "user", "", at);
    const a = skill(db, "cd", "array");
    const b = skill(db, "sd", "array-again");
    assert.deepEqual(syncNew({ db, clock: at }), [b]);
    assert.deepEqual([entryById(db, a)?.rung, entryById(db, b)?.rung], [3, 1]);
    assert.deepEqual([replayEntry(db, a)?.rung, replayEntry(db, b)?.rung], [3, 1]);
    markConceptStudied(db, "sd", "array-again", true, at);
    markConceptStudied(db, "cd", "array", false, at);
    assert.deepEqual([entryById(db, a)?.rung, entryById(db, b)?.rung], [1, 3]);
    assert.equal(startOf(db, "cd-01"), "studied");
  } finally {
    s.dispose();
  }
});

test("a tick and a class work in either order and either can be removed without losing the other", () => {
  for (const classFirst of [false, true]) for (const removeClass of [false, true]) {
    const s = tempStudy();
    try {
      const db = s.db;
      twoCourses(db);
      db.exec("UPDATE subjects SET mode = 'course' WHERE code = 'sd'; UPDATE plan_concepts SET depth = 'Apply' WHERE subject_code = 'sd'");
      const id = skill(db, "sd", "array-again");
      const later = () => new Date(2026, 11, 17, 12);
      const tick = (on: boolean) => markConceptStudied(db, "cd", "array", on, classFirst ? later : at);
      const learnInClass = (on: boolean) => setInClass(db, "sd", on, classFirst ? at : later);
      if (classFirst) learnInClass(true);
      tick(true);
      if (!classFirst) learnInClass(true);
      assert.equal(deepestTaught(db).get("cd-01")?.depth, "Apply");
      assert.equal(skillOpening(db)("sd", "cd-01"), classFirst ? "2026-12-15" : "2026-12-17");
      assert.deepEqual(syncNew({ db, clock: later }), [id]);
      assert.equal(entryById(db, id)?.rung, 1, "a class is not a tick");
      if (removeClass) learnInClass(false);
      else tick(false);
      assert.equal(startOf(db, "cd-01"), removeClass ? "studied" : "class");
      assert.equal(db.prepare("SELECT study_day FROM concept_starts").get()?.study_day, "2026-12-15");
      assert.equal(deepestTaught(db).get("cd-01")?.depth, removeClass ? "Understand" : "Apply");
      assert.equal(entryById(db, id)?.joinedNewDay === null, removeClass);
      if (removeClass) tick(false);
      else learnInClass(false);
      assert.equal(startOf(db, "cd-01"), null);
    } finally {
      s.dispose();
    }
  }
});

test("a class waits for the course writing its reused note, then starts it at the class's own depth", () => {
  const s = tempStudy();
  try {
    const db = s.db;
    twoCourses(db, "writing");
    db.exec("UPDATE subjects SET mode = 'course' WHERE code = 'sd'; UPDATE plan_concepts SET depth = 'Recognize' WHERE subject_code = 'sd'");
    assert.deepEqual(setInClass(db, "sd", true, at).started, []);
    assert.deepEqual(startClassNotes(db, at), []);
    assert.equal(startIfInClass(db, "sd", "array-again", at), null);
    assert.equal(startOf(db, "cd-01"), null);
    db.exec("UPDATE plan_concepts SET status = 'done' WHERE subject_code = 'cd'");
    assert.equal(startIfInClass(db, "cd", "array", at), "cd-01");
    assert.equal(startOf(db, "cd-01"), "class");
    assert.equal(deepestTaught(db).get("cd-01")?.depth, "Recognize");
  } finally {
    s.dispose();
  }
});

test("Review work keeps the start at the old depth when its last tick or class goes", () => {
  for (const inClass of [true, false]) {
    const s = tempStudy();
    try {
      const db = s.db;
      twoCourses(db);
      db.exec("UPDATE subjects SET mode = 'course' WHERE code = 'cd'; UPDATE plan_concepts SET depth = 'Apply' WHERE subject_code = 'sd'");
      const choose = (on: boolean) => inClass ? setInClass(db, "cd", on, at) : markConceptStudied(db, "cd", "array", on, at);
      choose(true);
      db.exec("INSERT INTO review_answers (note_id, study_day, shown_at, planned_minutes, time_factors, outcome) VALUES ('cd-01', '2026-12-16', 'x', 1, '{}', 'pass')");
      assert.equal(choose(false).kept, 1);
      assert.ok(startOf(db, "cd-01"));
      assert.equal(deepestTaught(db).get("cd-01")?.depth, "Understand");
      assert.equal(skillOpening(db)("sd", "cd-01"), null);
    } finally {
      s.dispose();
    }
  }
});

test("a note two courses tick stays started until the last tick is taken off, whether the other mark is a tick or a section's mark", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    twoCourses(db);
    markConceptStudied(db, "cd", "array", true, at);
    markConceptStudied(db, "sd", "array-again", true, at);
    assert.equal(startOf(db, "cd-01"), "studied");
    markConceptStudied(db, "sd", "array-again", false, at);
    assert.equal(startOf(db, "cd-01"), "studied", "Coding still ticks it");
    markConceptStudied(db, "cd", "array", false, at);
    assert.equal(startOf(db, "cd-01"), null, "the last tick is gone");

    // A section's mark in one course keeps the note started when the other course's tick goes, and the other way round.
    markStudied(db, "cd", "Searching", true, "user", "", at);
    markConceptStudied(db, "sd", "array-again", true, at);
    markConceptStudied(db, "sd", "array-again", false, at);
    assert.equal(startOf(db, "cd-01"), "studied");
    markConceptStudied(db, "sd", "array-again", true, at);
    markStudied(db, "cd", "Searching", false, "user", "", at);
    assert.equal(startOf(db, "cd-01"), "studied", "System design still ticks it");
  } finally {
    study.dispose();
  }
});

test("a course's tick on a note another course is still writing starts nothing until the note is written, then starts it", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    twoCourses(db, "writing");
    assert.deepEqual(markConceptStudied(db, "sd", "array-again", true, at).started, []);
    assert.equal(startOf(db, "cd-01"), null, "no start before the note exists");
    db.prepare("UPDATE plan_concepts SET status = 'done' WHERE subject_code = 'cd'").run();
    assert.equal(startIfStudied(db, "cd", "array", at), "cd-01", "written by Coding, it starts for System design's tick");
  } finally {
    study.dispose();
  }
});

test("unticking a concept whose lesson is finished keeps it started, now as the lesson's start", () => {
  const study = tempStudy();
  try {
    const db = study.db;
    twoCourses(db);
    markConceptStudied(db, "cd", "array", true, at);
    db.prepare("INSERT INTO lessons (id, note_id, note_hash, written_at, study_day, author, lesson, state, finished_at, finished_study_day) VALUES (7, 'cd-01', 'h', 'x', '2026-12-15', '{}', '{}', 'finished', 'x', '2026-12-15')").run();
    const effect = markConceptStudied(db, "cd", "array", false, at);
    assert.equal(effect.kept, 1);
    assert.deepEqual({ ...(db.prepare("SELECT how, lesson_id FROM concept_starts WHERE note_id = 'cd-01'").get() as object) }, { how: "lesson", lesson_id: 7 });
    // A later tick and untick leave it as it is.
    markConceptStudied(db, "cd", "array", true, at);
    markConceptStudied(db, "cd", "array", false, at);
    assert.equal(startOf(db, "cd-01"), "lesson");
  } finally {
    study.dispose();
  }
});

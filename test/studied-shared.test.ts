// Studied before on a note several courses hold, on a note a course reuses before it is written, and on a concept whose lesson is
// finished (src/core/librarian/studied.ts): the marks a note page's tick makes must keep every course's word.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { StudyDb } from "../src/core/db.ts";
import { markConceptStudied, markStudied, startIfStudied } from "../src/core/librarian/studied.ts";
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

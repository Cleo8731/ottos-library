// Learn's Course outline, History and finished lessons read again (M22.10; the user, 2026-12-15). The outline is each course's
// chapters and sections with every lesson's state; History is every finished lesson and re-teach unit, newest first; a finished
// lesson opens as it was kept, saying when its note or a passage it cites reads differently now.
import { test } from "node:test";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { claimsPath } from "../src/core/notes/paths.ts";
import assert from "node:assert/strict";
import { NoteStore } from "../src/core/notes/store.ts";
import { keptLesson, keptReteachUnit, learnOutline, lessonHistory, passageChanges } from "../src/core/teach/outline.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import type { StudyDb } from "../src/core/db.ts";
import type { Citation, Lesson } from "../src/shared/lesson.ts";
import { writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const NOW = new Date("2026-12-15T20:00:00Z");
const ARRAY_NOW = "An array keeps its items one after another in memory.";

interface Setup {
  study: TempStudy;
  store: NoteStore;
  service: LessonService;
}

/**
 * The fixture notes in one course, "Coding", planned as a chapter "Arrays" of two sections (Basics: Array and Two pointers;
 * Searching: Binary search) and a section "Later" outside a chapter (Halving). Sliding window is in no plan.
 */
async function setup(): Promise<Setup> {
  const study = tempStudy();
  const store = await NoteStore.open(study.dir, study.db, () => NOW);
  await writeFixtureNotes(study.dir, store);
  const db = study.db;
  db.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, created_at) VALUES ('cd', 'Coding', 'taught', 1, 1, 'low', 'x')").run();
  const sections = [
    { title: "Basics", chapter: "Arrays", concepts: [{ key: "k1" }, { key: "k3" }] },
    { title: "Searching", chapter: "Arrays", concepts: [{ key: "k5" }] },
    { title: "Later", concepts: [{ key: "k9" }] },
  ];
  db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits) VALUES ('cd', 'approved', ?, '{}')").run(JSON.stringify({ summary: "s", references: [], forwardLinks: [], sections }));
  const concept = db.prepare(
    `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
     VALUES ('cd', ?, ?, ?, ?, 'Understand', 'r', '{}', 'done', 'x')`,
  );
  const rows: [string, string, string][] = [["k1", "cd-01", "Array"], ["k3", "cd-03", "Two pointers"], ["k5", "cd-05", "Binary search"], ["k9", "cd-09", "Halving"]];
  rows.forEach(([key, note, title], i) => concept.run(key, note, i + 1, title));
  const service = new LessonService({ db, studyDir: study.dir, notes: store, clock: () => NOW, tempRoot: study.dir });
  return { study, store, service };
}

const citation = (note: string, claim: string, noteTitle: string, claimText: string): Citation => ({ ref: { note, claim }, noteTitle, mark: "", basis: "quote", claimText });

function lessonOf(noteId: string, title: string, citations: Citation[] = []): Lesson {
  return {
    conceptId: noteId,
    conceptTitle: title,
    subject: "Coding",
    win: "A win.",
    goalLine: null,
    taught: "Taught.",
    blocks: [{ kind: "text", text: "Some text.", source: { type: "beyond" } }],
    citations: Object.fromEntries(citations.map((c) => [`${c.ref.note}#${c.ref.claim}`, c])),
  };
}

/** A finished lesson, as Learn keeps one, and the start it made. Returns its id. */
function finishLesson(db: StudyDb, noteId: string, lesson: Lesson, at: string, hash: string): number {
  const day = at.slice(0, 10);
  const saved = db
    .prepare(
      `INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, opened_at, answers, finished_at, finished_study_day)
       VALUES (?, ?, ?, ?, ?, ?, 'finished', ?, '{"q1":{"kind":"idk"}}', ?, ?)`,
    )
    .run(noteId, hash, at, day, JSON.stringify({ model: "claude-opus-5-5", effort: "high", at }), JSON.stringify(lesson), at, at, day);
  const id = Number(saved.lastInsertRowid);
  db.prepare("INSERT OR REPLACE INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES (?, ?, ?, 'lesson', ?)").run(noteId, at, day, id);
  return id;
}

/** A finished re-teach of two units, from a Review sitting of that day. Returns its id. */
function finishReteach(db: StudyDb, at: string): number {
  const day = at.slice(0, 10);
  const sitting = db.prepare("INSERT INTO review_sessions (study_day, began_at, step, queue) VALUES (?, ?, 'ended', '[]')").run(day, at);
  const units = [
    { noteId: "cd-05", title: "Binary search", covers: ["cd-05"], assessmentId: 1, lesson: lessonOf("cd-05", "Binary search") },
    { noteId: "cd-09", title: "Halving", covers: ["cd-09"], assessmentId: 2, lesson: lessonOf("cd-09", "Halving") },
  ];
  const saved = db
    .prepare(
      `INSERT INTO reteaches (session_id, study_day, written_at, author, units, answers, unit_at, state, finished_at, finished_study_day)
       VALUES (?, ?, ?, ?, ?, '{"1":{"q1":{"kind":"idk"}}}', 2, 'finished', ?, ?)`,
    )
    .run(Number(sitting.lastInsertRowid), day, at, JSON.stringify({ model: "claude-opus-5-5", effort: "high", at }), JSON.stringify(units), at, day);
  return Number(saved.lastInsertRowid);
}

test("the Learn list follows a missing, unreadable and restored claims file without reopening the study", async () => {
  const { study, service } = await setup();
  try {
    const listed = () => service.list().entries.some((e) => e.id === "cd-01");
    const path = claimsPath(study.dir, "cd-01");
    const original = readFileSync(path);
    assert.equal(listed(), true);
    unlinkSync(path);
    assert.equal(listed(), false);
    writeFileSync(path, "{}");
    assert.equal(listed(), false);
    writeFileSync(path, original);
    assert.equal(listed(), true);
  } finally {
    study.dispose();
  }
});

test("the outline is each course's chapters in plan order, a section outside a chapter on its own, and notes no plan lists last", async () => {
  const s = await setup();
  try {
    finishLesson(s.study.db, "cd-01", lessonOf("cd-01", "Array"), "2026-12-10T15:00:00Z", noteHash(s.study.dir, "cd-01"));
    s.study.db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('cd-03', 'x', '2026-12-01', 'studied')").run();
    const outline = learnOutline(s.study.db, s.store, s.service.list());
    assert.equal(outline.courses.length, 1);
    const course = outline.courses[0];
    assert.equal(course?.name, "Coding");
    assert.equal(course?.count, 5, "the four planned concepts and the one note no plan lists");
    assert.deepEqual(
      course?.chapters.map((c) => [c.title, c.kind, c.sections.map((x) => x.title)]),
      [
        ["Arrays", "chapter", ["Basics", "Searching"]],
        ["Later", "section", ["Later"]],
        ["Other concepts", "section", ["Other concepts"]],
      ],
    );
    const arrays = course?.chapters[0];
    assert.equal(arrays?.total, 3);
    assert.equal(arrays?.started, 2, "Array (its lesson) and Two pointers (Studied before)");
    assert.equal(arrays?.next, "Binary search", "the chapter's first concept not started");
    const lessons = new Map(course?.chapters.flatMap((c) => c.sections.flatMap((x) => x.lessons)).map((l) => [l.id, l] as const));
    assert.equal(lessons.get("cd-01")?.state, "finished");
    assert.equal(lessons.get("cd-01")?.finished?.day, "2026-12-10");
    assert.equal(lessons.get("cd-03")?.state, "unlisted", "its note has no checked claims, so Learn does not list it");
    assert.equal(lessons.get("cd-03")?.startedBy, "studied");
    assert.equal(lessons.get("cd-03")?.started, true, "so its row is not drawn as waiting for its note");
    assert.equal(lessons.get("cd-04")?.started, false);
    // Why a lesson cannot be written yet is said on its row; a started, finished or listed one has nothing to say.
    assert.deepEqual(["cd-01", "cd-03", "cd-05"].map((id) => lessons.get(id)?.noteState), [null, null, null]);
    assert.equal(lessons.get("cd-04")?.noteState, "unchecked", "its note is written, and its claims are not checked");
    // A concept of the plan with no note yet: its row says how far the note is.
    s.study.db.prepare(
      `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
       VALUES ('cd', 'k10', 'cd-10', 5, 'Heap', 'Understand', 'r', '{}', 'shell', 'x')`,
    ).run();
    for (const [status, state] of [["shell", "waiting"], ["queued", "waiting"], ["writing", "writing"], ["failed", "failed"]] as const) {
      s.study.db.prepare("UPDATE plan_concepts SET status = ? WHERE note_id = 'cd-10'").run(status);
      const rows = learnOutline(s.study.db, s.store, s.service.list()).courses[0]?.chapters.flatMap((c) => c.sections.flatMap((x) => x.lessons));
      assert.equal(rows?.find((l) => l.id === "cd-10")?.noteState, state);
    }
    assert.equal(lessons.get("cd-05")?.state, "listed");
    assert.equal(lessons.get("cd-05")?.entry?.status, "none");
  } finally {
    s.study.dispose();
  }
});

test("History holds every finished lesson and each unit of a finished re-teach, newest first, with its course and chapter now", async () => {
  const s = await setup();
  try {
    const db = s.study.db;
    finishLesson(db, "cd-01", lessonOf("cd-01", "Array"), "2026-12-10T15:00:00Z", "h");
    const reteach = finishReteach(db, "2026-12-12T18:00:00Z");
    finishLesson(db, "cd-05", lessonOf("cd-05", "Binary search"), "2026-12-14T09:00:00Z", "h");
    db.prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state) VALUES ('cd-09', 'h', 'x', 'x', '{}', '{}', 'written')").run();
    const history = lessonHistory(db, s.store);
    assert.deepEqual(
      history.map((h) => [h.kind, h.title, h.day]),
      [
        ["lesson", "Binary search", "2026-12-14"],
        ["reteach", "Binary search", "2026-12-12"],
        ["reteach", "Halving", "2026-12-12"],
        ["lesson", "Array", "2026-12-10"],
      ],
      "an unfinished lesson is not in History",
    );
    assert.deepEqual(history.map((h) => h.chapter), ["Arrays", "Arrays", "Later", "Arrays"], "a section outside a chapter stands for its chapter");
    assert.ok(history.every((h) => h.course === "Coding" && h.courseCode === "cd"));
    assert.deepEqual(history.filter((h) => h.kind === "reteach").map((h) => [h.id, h.unit]), [[reteach, 0], [reteach, 1]]);
  } finally {
    s.study.dispose();
  }
});

test("a finished lesson opens as it was kept, and says when its note has changed and which passages read differently now", async () => {
  const s = await setup();
  try {
    const db = s.study.db;
    const changed = lessonOf("cd-01", "Array", [citation("cd-01", "c1", "Array", "An older wording of the claim.")]);
    const id = finishLesson(db, "cd-01", changed, "2026-12-10T15:00:00Z", "an older note");
    const view = keptLesson(db, s.study.dir, s.store, id);
    assert.equal(view?.lesson.conceptTitle, "Array");
    assert.equal(view?.lessonId, id);
    assert.equal(view?.finishedAt, "2026-12-10T15:00:00Z");
    assert.deepEqual(view?.answers, { q1: { kind: "idk" } }, "the answers the user gave");
    assert.equal(view?.noteChanged, true);
    assert.deepEqual(view?.changes, [{ noteId: "cd-01", claim: "c1", noteTitle: "Array", then: "An older wording of the claim.", now: ARRAY_NOW }]);

    const same = lessonOf("cd-05", "Binary search", [citation("cd-01", "c1", "Array", ARRAY_NOW)]);
    const sameId = finishLesson(db, "cd-05", same, "2026-12-11T15:00:00Z", noteHash(s.study.dir, "cd-05"));
    const unchanged = keptLesson(db, s.study.dir, s.store, sameId);
    assert.equal(unchanged?.noteChanged, false);
    assert.deepEqual(unchanged?.changes, [], "a passage that reads the same is not a change");

    const written = Number(db.prepare("INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state) VALUES ('cd-09', 'h', 'x', 'x', '{}', ?, 'written')").run(JSON.stringify(lessonOf("cd-09", "Halving"))).lastInsertRowid);
    assert.equal(keptLesson(db, s.study.dir, s.store, written), null, "only a finished lesson is read again");
  } finally {
    s.study.dispose();
  }
});

test("a passage whose claim is gone from its note, or whose note is gone, reads as no longer there; one with no kept words is skipped", async () => {
  const s = await setup();
  try {
    const lesson = lessonOf("cd-05", "Binary search", [
      citation("cd-05", "c9", "Binary search", "A claim the note no longer has."),
      citation("cd-77", "c1", "A removed note", "A claim of a note that is gone."),
      citation("cd-05", "c1", "Binary search", ""),
    ]);
    assert.deepEqual(passageChanges(lesson, s.store), [
      { noteId: "cd-05", claim: "c9", noteTitle: "Binary search", then: "A claim the note no longer has.", now: null },
      { noteId: "cd-77", claim: "c1", noteTitle: "A removed note", then: "A claim of a note that is gone.", now: null },
    ]);
  } finally {
    s.study.dispose();
  }
});

test("a unit of a finished re-teach opens with its own answers; a unit it does not have, or an unfinished re-teach, does not open", async () => {
  const s = await setup();
  try {
    const db = s.study.db;
    const id = finishReteach(db, "2026-12-12T18:00:00Z");
    const second = keptReteachUnit(db, s.store, id, 1);
    assert.equal(second?.lesson.conceptTitle, "Halving");
    assert.deepEqual(second?.answers, { q1: { kind: "idk" } });
    assert.equal(second?.finishedAt, "2026-12-12T18:00:00Z");
    assert.equal(second?.lessonId, null, "a re-teach's figures are not a lesson's");
    assert.deepEqual(keptReteachUnit(db, s.store, id, 0)?.answers, {}, "a unit with no answers kept opens with none");
    assert.equal(keptReteachUnit(db, s.store, id, 2), null);
    db.prepare("UPDATE reteaches SET state = 'written', finished_at = NULL WHERE id = ?").run(id);
    assert.equal(keptReteachUnit(db, s.store, id, 0), null);
  } finally {
    s.study.dispose();
  }
});

test("a written lesson held back by an unfinished one in its course names that lesson, by title and by id", async () => {
  const s = await setup();
  try {
    const db = s.study.db;
    const write = db.prepare(
      `INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, opened_at, answers) VALUES (?, ?, 'x', '2026-12-15', '{}', ?, 'written', ?, ?)`,
    );
    write.run("cd-05", noteHash(s.study.dir, "cd-05"), JSON.stringify(lessonOf("cd-05", "Binary search")), "2026-12-15T10:00:00Z", '{"q1":{"kind":"idk"}}');
    write.run("cd-09", noteHash(s.study.dir, "cd-09"), JSON.stringify(lessonOf("cd-09", "Halving")), null, "{}");
    const entries = new Map(s.service.list().entries.map((e) => [e.id, e] as const));
    assert.equal(entries.get("cd-05")?.status, "in_progress");
    assert.equal(entries.get("cd-09")?.waitsFor, "Binary search");
    assert.equal(entries.get("cd-09")?.waitsForId, "cd-05", "so its button can open the lesson it waits for");
    assert.equal(entries.get("cd-05")?.waitsForId, null);
    // Array comes first in the chapter and is not started, but the lesson under way is the one to go on with.
    assert.equal(learnOutline(db, s.store, s.service.list()).courses[0]?.chapters[0]?.next, "Binary search");
  } finally {
    s.study.dispose();
  }
});

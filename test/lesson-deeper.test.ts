// A note several courses hold is taught once, at the depth the course that asks the most of it needs; when a course planned later
// needs a note deeper than its finished lesson taught it, Learn offers a lesson that goes deeper, as that course's (the user,
// 2026-12-15). The planners also see every course's chapters and sections, with their notes and depths.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NoteStore } from "../src/core/notes/store.ts";
import { LessonService, deeperOwed } from "../src/core/teach/lessons.ts";
import { learnOutline, lessonHistory } from "../src/core/teach/outline.ts";
import { markConceptStudied } from "../src/core/librarian/studied.ts";
import { startClassNotes } from "../src/core/librarian/in-class.ts";
import { insertEntry as insertTopic, setTimetable } from "../src/core/timetable/store.ts";
import { homeLessons, nextOfEachCourse } from "../src/shared/learn-next.ts";
import { libraryLayout, libraryLines } from "../src/core/librarian/library-index.ts";
import type { StudyDb } from "../src/core/db.ts";
import type { Depth } from "../src/shared/courses.ts";
import { questionsOf, type Answers, type Lesson } from "../src/shared/lesson.ts";
import { goodLesson, scriptedTeacher, simpleLesson, writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import type { FakeQuery } from "./helpers/fake-query.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const NOW = new Date("2026-12-15T20:00:00Z");

interface Setup {
  study: TempStudy;
  store: NoteStore;
  service: LessonService;
}

/**
 * Two courses. "Coding" (cd) holds Array and Binary search at Understand, in a chapter "Arrays" with one section "Basics".
 * "Algorithms" (al) has a section "Searching" outside a chapter that holds Binary search at `algorithmsDepth`, or no plan at all
 * when that is null.
 */
async function setup(algorithmsDepth: Depth | null, query?: FakeQuery): Promise<Setup> {
  const study = tempStudy();
  const store = await NoteStore.open(study.dir, study.db, () => NOW);
  await writeFixtureNotes(study.dir, store);
  const db = study.db;
  const subject = db.prepare("INSERT INTO subjects (code, name, mode, position, rank, priority, created_at) VALUES (?, ?, 'taught', ?, 1, 'low', 'x')");
  subject.run("cd", "Coding", 1);
  subject.run("al", "Algorithms", 2);
  plan(db, "cd", [{ title: "Basics", chapter: "Arrays", concepts: [{ key: "k1" }, { key: "k5" }] }]);
  concept(db, "cd", "k1", "cd-01", 1, "Array", "Understand");
  concept(db, "cd", "k5", "cd-05", 2, "Binary search", "Understand");
  if (algorithmsDepth !== null) addAlgorithms(db, algorithmsDepth);
  const service = new LessonService({ db, studyDir: study.dir, notes: store, clock: () => NOW, tempRoot: study.dir, ...(query === undefined ? {} : { query }) });
  return { study, store, service };
}

function plan(db: StudyDb, code: string, sections: unknown[]): void {
  db.prepare("INSERT INTO course_plans (subject_code, status, plan, edits) VALUES (?, 'approved', ?, '{}')").run(code, JSON.stringify({ summary: "s", references: [], forwardLinks: [], sections }));
}

function concept(db: StudyDb, code: string, key: string, noteId: string, position: number, title: string, depth: Depth): void {
  db.prepare(
    `INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'r', '{}', ?, 'x')`,
  ).run(code, key, noteId, position, title, depth, noteId.startsWith(`${code}-`) ? "done" : "existing");
}

/** Algorithms, planned later: it reuses Binary search at the depth given. */
function addAlgorithms(db: StudyDb, depth: Depth): void {
  plan(db, "al", [{ title: "Searching", chapter: null, concepts: [{ key: "a1" }] }]);
  concept(db, "al", "a1", "cd-05", 1, "Binary search", depth);
}

const keptLesson = (title: string): Lesson => ({
  conceptId: "cd-05",
  conceptTitle: title,
  subject: "Coding",
  win: "Say what binary search does.",
  goalLine: null,
  taught: "Taught.",
  blocks: [{ kind: "text", text: "Binary search halves a sorted range each step.", source: { type: "beyond" } }],
  citations: {},
});

/** A finished lesson on Binary search, written for Coding at Understand, and the start it made. */
function finishBinarySearch(db: StudyDb): number {
  const at = "2026-12-10T18:00:00.000Z";
  const saved = db
    .prepare(
      `INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, opened_at, answers, finished_at, finished_study_day, course, depth)
       VALUES ('cd-05', 'h', ?, '2026-12-10', ?, ?, 'finished', ?, '{}', ?, '2026-12-10', 'cd', 'Understand')`,
    )
    .run(at, JSON.stringify({ model: "claude-opus-5-5", effort: "high", at }), JSON.stringify(keptLesson("Binary search")), at, at);
  const id = Number(saved.lastInsertRowid);
  db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how, lesson_id) VALUES ('cd-05', ?, '2026-12-10', 'lesson', ?)").run(at, id);
  return id;
}

const idk = (lesson: Lesson): Answers => Object.fromEntries(questionsOf(lesson).map((q) => [q.id, { kind: "idk" }]));

test("a course that needs a finished lesson's note deeper gets a lesson that goes deeper, listed as its own", async () => {
  const s = await setup(null);
  try {
    finishBinarySearch(s.study.db);
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05"), undefined, "a finished lesson leaves the list");
    addAlgorithms(s.study.db, "Apply");

    const entry = s.service.list().entries.find((e) => e.id === "cd-05");
    assert.ok(entry !== undefined, "Algorithms needs Binary search at Apply, so it is ready to learn again");
    assert.deepEqual(entry.deeper, { from: "Understand", fromCourse: "Coding", to: "Apply" });
    assert.equal(entry.subject, "Algorithms");
    assert.equal(entry.section, "Searching");
    assert.equal(entry.chapter, null);
    assert.equal(entry.startedBy, null);

    // Course outline: Coding's row keeps its finished lesson; Algorithms' row offers the deeper lesson and is its next lesson.
    const outline = learnOutline(s.study.db, s.store, s.service.list());
    const row = (code: string) => outline.courses.find((c) => c.code === code)?.chapters.flatMap((ch) => ch.sections.flatMap((x) => x.lessons)).find((l) => l.id === "cd-05");
    assert.equal(row("cd")?.state, "finished");
    assert.equal(row("cd")?.entry, null);
    assert.equal(row("al")?.state, "listed");
    assert.equal(row("al")?.finished, null);
    assert.deepEqual(row("al")?.entry?.deeper, { from: "Understand", fromCourse: "Coding", to: "Apply" });
    assert.equal(outline.courses.find((c) => c.code === "al")?.chapters[0]?.next, "Binary search");
  } finally {
    s.study.dispose();
  }
});

test("the lesson that goes deeper is written for the asking course with the earlier lesson in view; finishing it moves no review", async () => {
  const teacher = scriptedTeacher([goodLesson()]);
  const s = await setup("Apply", teacher);
  try {
    const db = s.study.db;
    const first = finishBinarySearch(db);
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const prompt = teacher.seen[0]?.prompt ?? "";
    assert.match(prompt, /Course: Algorithms\. Depth in this course: Apply\./);
    assert.match(prompt, /What this depth asks of the lesson's questions: The user should use it on unseen problems: ask them to carry out what the lesson showed on a new case/, "the lesson's own depth says what its questions ask");
    assert.doesNotMatch(prompt, /What this depth asks[^\n]*explain how and why/, "only the lesson's own depth is given");
    assert.match(prompt, /THIS LESSON GOES DEEPER\nThe user has finished a lesson on this note already, at the depth Understand, written for Coding\. This lesson takes the idea to Apply, the depth Algorithms needs\./);
    assert.match(prompt, /Binary search halves a sorted range each step\./, "the earlier lesson is given as the user saw it");
    assert.match(prompt, /The same note is part of these courses too: Coding\./);
    assert.equal(opened.view.lesson.subject, "Algorithms", "the page names the course the lesson is for");
    assert.deepEqual({ ...(db.prepare("SELECT course, depth FROM lessons WHERE id = ?").get(opened.view.lessonId) as object) }, { course: "al", depth: "Apply" });

    assert.ok(s.service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson)));
    const done = s.service.finish(opened.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.started, false, "the concept was started by its first lesson");
    const start = db.prepare("SELECT started_at, lesson_id FROM concept_starts WHERE note_id = 'cd-05'").get() as { started_at: string; lesson_id: number };
    assert.deepEqual({ ...start }, { started_at: "2026-12-10T18:00:00.000Z", lesson_id: first });
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05"), undefined, "nothing more is owed");
    assert.equal(deeperOwed(db).size, 0);

    // History keeps both lessons, each in the course it was written for.
    const history = lessonHistory(db, s.store);
    const outline = learnOutline(db, s.store, s.service.list());
    const versions = outline.courses.map((course) => course.chapters.flatMap((ch) => ch.sections.flatMap((x) => x.lessons)).find((l) => l.id === "cd-05")?.finished?.lessonId);
    assert.deepEqual(versions, [first, opened.view.lessonId], "Revisit opens the version that served each course");
    assert.deepEqual(
      history.map((h) => [h.id, h.course, h.chapter]),
      [
        [opened.view.lessonId, "Algorithms", "Searching"],
        [first, "Coding", "Arrays"],
      ],
    );
  } finally {
    s.study.dispose();
  }
});

test("a Deeper lesson builds on a tick even if a full lesson had already been written ahead", async () => {
  const teacher = scriptedTeacher([goodLesson(), goodLesson()]);
  const s = await setup("Apply", teacher);
  try {
    assert.ok((await s.service.write("cd-05")).ok);
    markConceptStudied(s.study.db, "cd", "k5", true, () => NOW);
    const entry = s.service.list().entries.find((e) => e.id === "cd-05");
    assert.deepEqual(entry?.deeper, { from: "Understand", fromCourse: "Coding", to: "Apply" });
    assert.equal(entry?.status, "none");
    const opened = await s.service.open("cd-05", "al");
    assert.ok(opened.ok);
    const prompt = teacher.seen[1]?.prompt ?? "";
    assert.match(prompt, /Studied before at Understand in Coding.*Apply, the depth Algorithms needs/);
    assert.match(prompt, /Do not refer to a previous lesson/);
    assert.doesNotMatch(prompt, /has finished a lesson|The earlier lesson, as the user saw it/);
    assert.ok(s.service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson)));
    assert.ok(s.service.finish(opened.view.lessonId).ok);
    assert.equal(deeperOwed(s.study.db).size, 0);
  } finally {
    s.study.dispose();
  }
});

test("a course chosen in the outline stays with an unfinished shared lesson, Home, the next lesson and the ladder offer", async () => {
  const s = await setup("Apply");
  try {
    const db = s.study.db;
    const service = new LessonService({
      db, studyDir: s.study.dir, notes: s.store, clock: () => NOW, tempRoot: s.study.dir,
      query: scriptedTeacher([goodLesson()]), ladderOffer: (subject) => ({ subject, section: "Basics" }),
    });
    const outline = learnOutline(db, s.store, service.list());
    const picked = outline.courses[0]?.chapters[0]?.sections[0]?.lessons[1]?.entry;
    assert.equal(picked?.courseCode, "cd");
    const opened = await service.open(picked.id, picked.courseCode);
    assert.ok(opened.ok);
    assert.equal(opened.view.lesson.subject, "Algorithms");
    assert.equal(opened.view.depth, "Apply");
    assert.equal(opened.view.courseCode, "cd");
    service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson));
    const home = homeLessons(service.list().entries);
    assert.deepEqual(home.filter((e) => e.status === "in_progress").map((e) => [e.id, e.courseCode, e.subject]), [["cd-05", "cd", "Coding"]]);
    const resumed = await service.open("cd-05");
    assert.ok(resumed.ok);
    assert.equal(resumed.view.courseCode, "cd");
    const done = service.finish(resumed.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.courseCode, "cd");
    assert.equal(done.course, "Coding");
    assert.equal(done.next?.id, "cd-01");
    assert.equal(done.ladders?.subject, "cd");
    const history = lessonHistory(db, s.store);
    assert.equal(history.length, 1);
    assert.equal(history[0]?.courseCode, "al");
    assert.deepEqual(history[0]?.alsoServed, ["cd"]);
  } finally {
    s.study.dispose();
  }
});

test("a second course can continue a lesson supplied and written by the first course", async () => {
  const s = await setup("Recognize", scriptedTeacher([goodLesson()]));
  try {
    const db = s.study.db;
    concept(db, "al", "a2", "cd-09", 2, "Halving", "Understand");
    markConceptStudied(db, "cd", "k1", true, () => NOW);
    const next = nextOfEachCourse(s.service.list().entries);
    assert.deepEqual(next.filter((e) => e.id === "cd-05").map((e) => e.courseCode).sort(), ["al", "cd"]);
    const opened = await s.service.open("cd-05", "al");
    assert.ok(opened.ok);
    assert.equal(opened.view.lesson.subject, "Coding");
    s.service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson));
    const home = homeLessons(s.service.list().entries);
    assert.equal(home.find((e) => e.status === "in_progress")?.subject, "Algorithms");
    const done = s.service.finish(opened.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.course, "Algorithms");
    assert.equal(done.next?.id, "cd-09");
  } finally {
    s.study.dispose();
  }
});

test("Next and Home follow a far prerequisite across courses, then continue in the course that needed it", async () => {
  const s = await setup("Apply", scriptedTeacher([simpleLesson()]));
  try {
    const db = s.study.db;
    db.prepare("UPDATE plan_concepts SET position = 50 WHERE key = 'k1'").run();
    const next = () => nextOfEachCourse(s.service.list().entries).find((e) => e.courseCode === "al");
    const first = next();
    assert.equal(first?.id, "cd-01");
    assert.deepEqual(first.neededFor, { id: "cd-05", title: "Binary search" });
    assert.equal(homeLessons(s.service.list().entries).find((e) => e.courseCode === "al")?.id, first.id);
    const opened = await s.service.open(first.id, first.courseCode);
    assert.ok(opened.ok);
    s.service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson));
    assert.equal(s.service.list().entries[0]?.subject, "Algorithms");
    const done = s.service.finish(opened.view.lessonId);
    assert.ok(done.ok);
    assert.equal(done.courseCode, "al");
    assert.equal(done.next?.id, "cd-05");
    assert.equal(next()?.id, "cd-05");
  } finally {
    s.study.dispose();
  }
});

test("an unwritten prerequisite follows the other course's writing row, through a reused plan key", async () => {
  const s = await setup("Apply");
  try {
    const db = s.study.db;
    concept(db, "cd", "k8", "cd-08", 55, "Ranges", "Understand");
    db.prepare("UPDATE plan_concepts SET status = 'shell' WHERE key = 'k8'").run();
    concept(db, "al", "reuse", "cd-08", 6, "Ranges", "Understand");
    db.prepare("UPDATE plan_concepts SET entry = ? WHERE key = 'a1'").run(JSON.stringify({ prerequisites: ["reuse"] }));
    markConceptStudied(db, "cd", "k1", true, () => NOW);
    const first = nextOfEachCourse(s.service.list().entries).find((e) => e.courseCode === "al");
    assert.equal(first?.id, "cd-08");
    assert.equal(first.neededFor?.id, "cd-05");
    assert.deepEqual(first.noteToWrite, { subject: "cd", key: "k8", status: "shell" });
  } finally {
    s.study.dispose();
  }
});

test("a future class topic leaves a taught course's lesson on Next", async () => {
  const s = await setup("Apply");
  try {
    const db = s.study.db;
    db.prepare("UPDATE subjects SET mode = 'course', in_class = 1 WHERE code = 'al'").run();
    setTimetable(db, "al", { state: "read", own: true });
    insertTopic(db, "al", { kind: "topic", title: "Ranges", date: "2026-12-24", concepts: ["a1"] });
    assert.deepEqual(startClassNotes(db, () => NOW), []);
    markConceptStudied(db, "cd", "k1", true, () => NOW);
    const list = s.service.list();
    const next = nextOfEachCourse(list.entries);
    assert.equal(next.find((e) => e.courseCode === "cd")?.id, "cd-05");
    assert.equal(next.find((e) => e.courseCode === "al"), undefined);
    const outline = learnOutline(db, s.store, list);
    assert.equal(outline.courses[1]?.chapters[0]?.sections[0]?.lessons[0]?.entry?.waitsForClass, "Ranges");
  } finally {
    s.study.dispose();
  }
});

test("a course that asks the same depth, or less, owes nothing", async () => {
  for (const depth of ["Understand", "Recognize"] as const) {
    const s = await setup(depth);
    try {
      finishBinarySearch(s.study.db);
      assert.equal(s.service.list().entries.find((e) => e.id === "cd-05"), undefined, depth);
    } finally {
      s.study.dispose();
    }
  }
});

test("a shared note's first lesson is written for the course that asks the most of it", async () => {
  const teacher = scriptedTeacher([goodLesson()]);
  const s = await setup("Apply", teacher);
  try {
    const entry = s.service.list().entries.find((e) => e.id === "cd-05");
    assert.equal(entry?.deeper, null);
    assert.equal(entry?.subject, "Coding", "a first lesson stands where the note was written");
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    assert.match(teacher.seen[0]?.prompt ?? "", /Course: Algorithms\. Depth in this course: Apply\./);
    assert.doesNotMatch(teacher.seen[0]?.prompt ?? "", /THIS LESSON GOES DEEPER/);
  } finally {
    s.study.dispose();
  }
});

test("a written lesson nobody has answered in is written again when a course planned since needs its note deeper", async () => {
  const teacher = scriptedTeacher([goodLesson(), goodLesson()]);
  const s = await setup(null, teacher);
  try {
    const db = s.study.db;
    assert.ok((await s.service.write("cd-05")).ok);
    assert.deepEqual({ ...(db.prepare("SELECT course, depth FROM lessons").get() as object) }, { course: "cd", depth: "Understand" });
    addAlgorithms(db, "Apply");
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    assert.equal(teacher.seen.length, 2, "the shallower lesson was written again");
    const states = db.prepare("SELECT state, depth FROM lessons ORDER BY id").all().map((r) => ({ ...r }));
    assert.deepEqual(states, [
      { state: "replaced", depth: "Understand" },
      { state: "written", depth: "Apply" },
    ]);
  } finally {
    s.study.dispose();
  }
});

test("a lesson under way at the lower depth is kept; the deeper one is offered once it is finished", async () => {
  const teacher = scriptedTeacher([goodLesson(), goodLesson()]);
  const s = await setup(null, teacher);
  try {
    const db = s.study.db;
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    const [one] = Object.entries(idk(opened.view.lesson));
    assert.ok(one !== undefined && s.service.saveAnswers(opened.view.lessonId, { [one[0]]: one[1] }));
    addAlgorithms(db, "Apply");
    const again = await s.service.open("cd-05");
    assert.ok(again.ok);
    assert.equal(again.view.lessonId, opened.view.lessonId, "the lesson under way reopens as it was");
    assert.equal(teacher.seen.length, 1);
    assert.ok(s.service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson)));
    assert.ok(s.service.finish(opened.view.lessonId).ok);
    assert.deepEqual(s.service.list().entries.find((e) => e.id === "cd-05")?.deeper, { from: "Understand", fromCourse: "Coding", to: "Apply" });
  } finally {
    s.study.dispose();
  }
});

test("the planners see each course's chapters and sections in order, with the notes each holds and their depth there", async () => {
  const s = await setup("Apply");
  try {
    const layout = libraryLayout(s.study.db);
    assert.equal(
      layout,
      ["Coding (cd):", '  Chapter "Arrays":', '    Section "Basics": cd-01 (Understand), cd-05 (Understand)', "Algorithms (al):", '  Section "Searching": cd-05 (Apply)'].join("\n"),
    );
    const lines = libraryLines([], layout);
    assert.equal(lines[1], "(The Library is empty.)");
    assert.match(lines[3] ?? "", /^How the learner's courses are laid out/);
    assert.deepEqual(libraryLines([], ""), [lines[0], lines[1]], "no layout while no course has a plan");
  } finally {
    s.study.dispose();
  }
});

const setDepth = (db: StudyDb, code: string, key: string, depth: Depth): void => void db.prepare("UPDATE plan_concepts SET depth = ? WHERE subject_code = ? AND key = ?").run(depth, code, key);

test("a prepared lesson nobody has opened is written again when its idea is lowered; an opened one stays", async () => {
  const teacher = scriptedTeacher([goodLesson(), goodLesson(), goodLesson()]);
  const s = await setup("Apply", teacher);
  try {
    const db = s.study.db;
    assert.ok((await s.service.write("cd-05")).ok);
    setDepth(db, "al", "a1", "Recognize");
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    assert.equal(teacher.seen.length, 2, "the deeper lesson was written again");
    assert.equal(opened.view.depth, "Understand");
    setDepth(db, "cd", "k5", "Recognize");
    const again = await s.service.open("cd-05");
    assert.ok(again.ok);
    assert.equal(again.view.lessonId, opened.view.lessonId, "a lesson the learner has seen is never made shallower");
    assert.equal(teacher.seen.length, 2);
  } finally {
    s.study.dispose();
  }
});

test("a deeper lesson under way stays in the list when its course no longer asks for it, and one never answered in leaves", async () => {
  const s = await setup("Apply", scriptedTeacher([goodLesson()]));
  try {
    const db = s.study.db;
    finishBinarySearch(db);
    const opened = await s.service.open("cd-05");
    assert.ok(opened.ok);
    setDepth(db, "al", "a1", "Understand");
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05"), undefined);
    setDepth(db, "al", "a1", "Apply");
    const [one] = Object.entries(idk(opened.view.lesson));
    assert.ok(one !== undefined && s.service.saveAnswers(opened.view.lessonId, { [one[0]]: one[1] }));
    setDepth(db, "al", "a1", "Understand");
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05")?.status, "in_progress");
    assert.ok(s.service.saveAnswers(opened.view.lessonId, idk(opened.view.lesson)));
    assert.ok(s.service.finish(opened.view.lessonId).ok);
    assert.equal(s.service.list().entries.find((e) => e.id === "cd-05"), undefined);
  } finally {
    s.study.dispose();
  }
});

// A file's uses for a course (milestone 5b, step 4): they are kept for each course and file, a file nobody has sorted is read as
// course material, and a reader is given only the files its uses allow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { migrate, openDbFile } from "../src/core/db.ts";
import { gapFileIds } from "../src/core/librarian/state.ts";
import { addUses, ensureMaterial, factsOnlyIds, forgetLoneRole, forgetMaterial, isUnsorted, materialRow, readableBy, setMaterial, setReplacedBy, settledRoles, usesInForce } from "../src/core/materials/uses.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { takeFile } from "../src/core/sources/files.ts";
import { ownPagesOf, splitFacts } from "../src/core/sources/own-pages.ts";
import { SourceStore } from "../src/core/sources/store.ts";
import { sourceTools } from "../src/core/sources/tools.ts";
import { BOOK_CHARS, isWholeBook, mayRead, roleOfUses } from "../src/shared/materials.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

const LECTURE = "# Lecture 3\n\nBinary search halves a sorted range at each step, so it needs the list to be sorted first.";
const KEY = "# Answer key\n\nQuestion 1: binary search needs a sorted list because it halves the range by comparing with the middle.";
const SYLLABUS = "# Syllabus\n\nWeek 1 covers binary search. Week 2 covers heaps. The final exam is on the last day of term.";

test("a file nobody has sorted is read as course material, and a sorted one by its own uses", () => {
  const study = tempStudy();
  try {
    assert.equal(materialRow(study.db, "cd", "yours-01"), null);
    assert.deepEqual(usesInForce(null), ["teach"]);
    assert.ok(isUnsorted(null));

    ensureMaterial(study.db, "cd", "yours-01");
    assert.deepEqual(materialRow(study.db, "cd", "yours-01")?.uses, ["teach"]);
    assert.ok(isUnsorted(materialRow(study.db, "cd", "yours-01")), "a row nobody sorted is still not sorted");

    // The uses come back in one fixed order, whatever order they were given in, and an unknown word is left out.
    setMaterial(study.db, "cd", "yours-01", { uses: ["solutions", "problems", "nonsense" as never, "problems"], sortedBy: "app", kind: "Past exam with answers" });
    const row = materialRow(study.db, "cd", "yours-01");
    assert.deepEqual(row?.uses, ["problems", "solutions"]);
    assert.equal(row?.kind, "Past exam with answers");
    assert.equal(row?.sortedBy, "app");

    // The user's correction keeps the words that say what the file is.
    setMaterial(study.db, "cd", "yours-01", { uses: [], sortedBy: "user" });
    assert.deepEqual(materialRow(study.db, "cd", "yours-01")?.uses, []);
    assert.equal(materialRow(study.db, "cd", "yours-01")?.kind, "Past exam with answers");

    // A file given again keeps what it has.
    ensureMaterial(study.db, "cd", "yours-01");
    assert.equal(materialRow(study.db, "cd", "yours-01")?.sortedBy, "user");

    // The same file may have other uses in another course.
    assert.equal(materialRow(study.db, "sd", "yours-01"), null);

    // A use is added to the ones in force: a file read as course material keeps that use.
    addUses(study.db, "cd", "yours-02", ["problems"], "app");
    assert.deepEqual(materialRow(study.db, "cd", "yours-02")?.uses, ["teach", "problems"]);

    // A file a newer version replaced is used for no new work, and keeps its row.
    setReplacedBy(study.db, "cd", "yours-02", "yours-05");
    assert.deepEqual(usesInForce(materialRow(study.db, "cd", "yours-02")), []);

    forgetMaterial(study.db, "cd", "yours-02");
    assert.equal(materialRow(study.db, "cd", "yours-02"), null);
  } finally {
    study.dispose();
  }
});

test("who may read a file follows from its uses", () => {
  assert.ok(mayRead(["teach"], "writer"));
  assert.ok(mayRead(["gaps"], "writer"));
  assert.ok(!mayRead(["problems", "solutions"], "writer"), "a writer of notes never reads a file of problems and their answers");
  assert.ok(!mayRead(["marking"], "writer"));
  assert.ok(!mayRead(["facts"], "writer"));
  assert.ok(!mayRead([], "writer"), "a file that is not used is read by nobody");
  assert.ok(mayRead(["facts"], "planner"), "a planner reads the course's facts");
  assert.ok(!mayRead(["solutions"], "planner"));
  assert.ok(mayRead(["teach", "solutions"], "writer"), "a lecture with its answers is still taught from");
  assert.ok(mayRead(["solutions"], "problems"));
  assert.ok(!mayRead(["teach"], "problems"));
  assert.ok(!mayRead([], "problems"));
});

test("the reading tools find and open only the files the reader may read", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const lecture = (await takeFile(store, "cd", "lecture.md", enc(LECTURE))).record.id;
    const key = (await takeFile(store, "cd", "key.md", enc(KEY))).record.id;
    const syllabus = (await takeFile(store, "cd", "syllabus.md", enc(SYLLABUS))).record.id;
    const other = (await takeFile(store, "sd", "other.md", enc("# Other course\n\nBinary search is also used in the other course, on sorted logs."))).record.id;
    setMaterial(study.db, "cd", key, { uses: ["solutions"], sortedBy: "app" });
    setMaterial(study.db, "cd", syllabus, { uses: ["facts"], sortedBy: "app" });

    const tool = (reader: "writer" | "planner", name: string) => sourceTools({ store, subject: "cd", db: study.db, reader }).find((t) => t.name === name)!;

    const found = (await tool("writer", "search_sources").run({ query: "binary search sorted" })).text;
    assert.match(found, new RegExp(`\\[${lecture} `));
    assert.doesNotMatch(found, new RegExp(`\\[${key} `), "the answer key is not found");
    assert.doesNotMatch(found, new RegExp(`\\[${other} `), "another course's file is not found");

    assert.ok((await tool("writer", "read_source").run({ source: lecture })).isError !== true);
    assert.equal((await tool("writer", "read_source").run({ source: key })).isError, true, "the answer key cannot be opened by its id");
    assert.equal((await tool("writer", "read_source").run({ source: syllabus })).isError, true);
    assert.equal((await tool("writer", "read_source").run({ source: other })).isError, true, "a file given to another course cannot be opened here");
    assert.ok((await tool("planner", "read_source").run({ source: syllabus })).isError !== true, "a planner reads the course's facts");

    // A model is told only about the files it may open.
    assert.deepEqual(ownPagesOf(store, "cd", new Set(), readableBy(study.db, "cd", "writer")).map((p) => p.id), [lecture]);
    assert.deepEqual(ownPagesOf(store, "cd", new Set(), readableBy(study.db, "cd", "planner")).map((p) => p.id), [lecture, syllabus]);

    // The user takes the lecture out of use: the next read refuses it.
    setMaterial(study.db, "cd", lecture, { uses: [], sortedBy: "user" });
    assert.equal((await tool("writer", "read_source").run({ source: lecture })).isError, true);
    assert.match((await tool("writer", "search_sources").run({ query: "binary search sorted" })).text, /No saved passage/);
  } finally {
    study.dispose();
  }
});

test("a file that only holds facts about the course is told apart for a planner; one that is also taught from is course material", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const take = async (name: string, text: string) => (await takeFile(store, "cd", name, enc(text))).record.id;
    const lecture = await take("lecture.md", LECTURE);
    const syllabus = await take("syllabus.md", SYLLABUS);
    const outline = await take("outline.md", `${SYLLABUS}\n\nA heap keeps its smallest item on top.`);
    setMaterial(study.db, "cd", lecture, { uses: ["teach"], sortedBy: "app" });
    setMaterial(study.db, "cd", syllabus, { uses: ["facts"], sortedBy: "app" });
    setMaterial(study.db, "cd", outline, { uses: ["teach", "facts"], sortedBy: "user" });
    assert.deepEqual([...factsOnlyIds(study.db, "cd")], [syllabus]);
    assert.deepEqual([...factsOnlyIds(study.db, "ml")], [], "another course's files are its own");

    const pages = ownPagesOf(store, "cd", new Set(), readableBy(study.db, "cd", "planner"), factsOnlyIds(study.db, "cd"));
    const { facts, rest } = splitFacts(pages);
    assert.deepEqual([facts.map((p) => p.id), rest.map((p) => p.id)], [[syllabus], [lecture, outline]]);
    // A file taken out of use is no file of facts either.
    setMaterial(study.db, "cd", syllabus, { uses: [], sortedBy: "user" });
    assert.deepEqual([...factsOnlyIds(study.db, "cd")], []);
  } finally {
    study.dispose();
  }
});

test("a page the app saved is read by writers and planners, and never for problems", () => {
  const study = tempStudy();
  try {
    const page = { id: "web-01", kind: "web" };
    assert.ok(readableBy(study.db, "cd", "writer")(page));
    assert.ok(readableBy(study.db, "cd", "planner")(page));
    assert.ok(!readableBy(study.db, "cd", "problems")(page));
    // The user may still take a saved page out of use.
    setMaterial(study.db, "cd", "web-01", { uses: [], sortedBy: "user" });
    assert.ok(!readableBy(study.db, "cd", "writer")(page));
  } finally {
    study.dispose();
  }
});

test("gap material from before uses existed becomes the use that fills gaps", () => {
  const { dir, remove } = tempStudyDir();
  try {
    const db = openDbFile(join(dir, "study.db"), MIGRATIONS.filter((m) => m.version < 41));
    db.exec("INSERT INTO subjects (code, name, mode, position, created_at) VALUES ('cd', 'Coding', 'taught', 0, 'now')");
    db.exec("INSERT INTO gap_files (subject_code, source_id) VALUES ('cd', 'yours-03')");
    migrate(db, MIGRATIONS);
    const row = materialRow(db, "cd", "yours-03");
    assert.deepEqual(row?.uses, ["gaps"]);
    assert.equal(row?.sortedBy, "user", "the user chose it by where they dropped the file");
    assert.match(row?.setAt ?? "", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.deepEqual([...gapFileIds(db, "cd")], ["yours-03"]);
    assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'gap_files'").get(), undefined);
    db.close();
  } finally {
    remove();
  }
});

test("a file's role is the learner's word on teach or gaps: kept with its row, and left as it is by a change of uses that does not name it", () => {
  const study = tempStudy();
  try {
    // Said before the course is planned: the file is used for that one use, and nobody has sorted it yet.
    setMaterial(study.db, "cd", "yours-01", { uses: ["gaps"], sortedBy: null, role: "gaps" });
    const said = materialRow(study.db, "cd", "yours-01");
    assert.deepEqual([said?.uses, said?.role, isUnsorted(said)], [["gaps"], "gaps", true]);
    assert.deepEqual([...gapFileIds(study.db, "cd")], ["yours-01"], "a book the learner called extra reading is gap material for the planner");

    // A sorting that writes the uses keeps the role.
    setMaterial(study.db, "cd", "yours-01", { uses: ["gaps", "problems"], sortedBy: "app", kind: "Textbook with exercises" });
    assert.equal(materialRow(study.db, "cd", "yours-01")?.role, "gaps");
    setMaterial(study.db, "cd", "yours-02", { uses: ["teach"], sortedBy: null, role: "teach" });
    ensureMaterial(study.db, "cd", "yours-03");
    assert.deepEqual([...settledRoles(study.db, "cd")], [["yours-01", "gaps"], ["yours-02", "teach"]]);
    assert.deepEqual([...settledRoles(study.db, "ml")], [], "another course's files are its own");

    // A change that names the role sets it, null too.
    setMaterial(study.db, "cd", "yours-01", { uses: ["problems"], sortedBy: "user", role: null });
    assert.equal(materialRow(study.db, "cd", "yours-01")?.role, null);
    // The database takes no other word.
    assert.throws(() => study.db.prepare("UPDATE materials SET role = 'facts' WHERE source_id = 'yours-02'").run(), /CHECK/);
  } finally {
    study.dispose();
  }
});

test("the role that a list of uses says, and what counts as a whole book", () => {
  assert.equal(roleOfUses(["teach", "problems"]), "teach");
  assert.equal(roleOfUses(["gaps", "solutions"]), "gaps");
  assert.equal(roleOfUses(["problems"]), null);
  assert.equal(roleOfUses([]), null);
  // Measured on 180 files of three real courses (2026-12-21): the smallest book had 610,446 characters, the longest other file 76,698.
  assert.ok(BOOK_CHARS > 76_698 && BOOK_CHARS < 610_446);
  assert.ok(isWholeBook({ textLength: 610_446 }));
  assert.ok(!isWholeBook({ textLength: 76_698 }));
});

test("a course left with one file forgets that file's role while nobody has sorted it: a book that is the only file is the course", async () => {
  const study = tempStudy();
  try {
    const store = new SourceStore(study.dir);
    const lecture = (await takeFile(store, "cd", "lecture.md", enc(LECTURE))).record.id;
    const book = (await takeFile(store, "cd", "book.md", enc(`${LECTURE}\n\nA heap keeps its smallest item on top.`))).record.id;
    setMaterial(study.db, "cd", book, { uses: ["gaps"], sortedBy: null, role: "gaps" });
    forgetLoneRole(study.db, store, "cd");
    assert.equal(materialRow(study.db, "cd", book)?.role, "gaps", "beside another file the answer stays");

    store.release(lecture, "cd");
    forgetLoneRole(study.db, store, "cd");
    assert.equal(materialRow(study.db, "cd", book), null);
    assert.deepEqual(usesInForce(materialRow(study.db, "cd", book)), ["teach"], "the lone book is read as course material again");

    // A file somebody has sorted keeps its row.
    setMaterial(study.db, "cd", book, { uses: ["gaps", "problems"], sortedBy: "app", role: "gaps" });
    forgetLoneRole(study.db, store, "cd");
    assert.deepEqual(materialRow(study.db, "cd", book)?.uses, ["gaps", "problems"]);
  } finally {
    study.dispose();
  }
});

test("a file's row from before roles existed has none", () => {
  const { dir, remove } = tempStudyDir();
  try {
    const db = openDbFile(join(dir, "study.db"), MIGRATIONS.filter((m) => m.version < 72));
    db.exec("INSERT INTO materials (subject_code, source_id, uses, sorted_by, set_at) VALUES ('cd', 'yours-03', '[\"gaps\"]', 'user', 'now')");
    migrate(db, MIGRATIONS);
    assert.deepEqual([materialRow(db, "cd", "yours-03")?.uses, materialRow(db, "cd", "yours-03")?.role], [["gaps"], null]);
    db.close();
  } finally {
    remove();
  }
});

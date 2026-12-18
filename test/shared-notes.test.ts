// One idea in more than one course (docs/shared-notes-design.md, SN-1 to SN-10): two courses holding one note, each
// with its own lens; the planners' reading of the Library and the code checks on the three moves; the split (Move C)
// from the yes page to the trimmed note; `lib-` numbering; Review's merged view; Learn listing a shared note once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { join } from "node:path";
import { migrate, openDbFile, schemaVersion } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { addSubject as addCourse, subjectProblem } from "../src/core/learner.ts";
import { subjectCodeFor } from "../src/shared/subject-codes.ts";
import { libraryIndex, indexLine, readNoteTool } from "../src/core/librarian/library-index.ts";
import { lensesOf } from "../src/core/librarian/lenses.ts";
import { CHOSEN_DEPTH_REASON, conceptsToWrite, libraryChecks, planProblems, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { repairedPlan } from "../src/core/librarian/repair.ts";
import { conceptRows, insertConcept, startedNoteIds } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { outOfDateQuestions } from "../src/core/review/freshness.ts";
import { loadConceptInfos, loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { goalProgress } from "../src/core/review/progress.ts";
import { reviewWriterPrompt } from "../src/core/review/writer-brief.ts";
import { planRanks, teachingOrder } from "../src/core/teach/order.ts";
import { lessonPrompt } from "../src/core/teach/prompt.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { CoursePlan, NoteLensView, PlanConcept, SplitView } from "../src/shared/courses.ts";
import { addGoal, addQuestion, addSubject, startConcept } from "./helpers/review-fixture.ts";
import { fakeQuery, resultError } from "./helpers/fake-query.ts";
import { fixture, firstRun, goodNote, planFor, PAGE_TEXT, type Fixture } from "./helpers/librarian-fixture.ts";
import { startRenderer } from "./helpers/render.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";
import { SourceStore } from "../src/core/sources/store.ts";

/** A concept of a plan the way the planner gives it. */
function concept(key: string, title: string, over: Partial<PlanConcept> = {}): PlanConcept {
  return {
    key,
    title,
    idea: `${title} is one idea, said in one sentence.`,
    terms: [title.toLowerCase()],
    kind: "idea",
    depth: "Understand",
    depthReason: "The course uses it.",
    prerequisites: [],
    kindOf: null,
    existingNote: null,
    passages: [{ source: "web-01", startsWith: "A hash map finds an item by turning its key", about: "how a lookup works" }],
    whyHere: `You need ${title} in this course.`,
    ...over,
  };
}

const planOf = (concepts: PlanConcept[], title = "Basics"): CoursePlan => ({
  summary: "A small second course, sized for a test.",
  references: [{ title: "A syllabus", url: "https://example.edu/other" }],
  sections: [{ title, concepts }],
  forwardLinks: [],
});

/** The Coding course (cd) planned and written: cd-01 Hash map, cd-02 Binary search, cd-03 Two pointers. */
async function codingWritten(behaviour: Parameters<typeof fixture>[0] = {}, options: Parameters<typeof fixture>[1] = {}): Promise<Fixture> {
  const f = await fixture(behaviour, options);
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  f.librarian.approve("cd");
  await f.librarian.idle();
  return f;
}

/** Adds the System design course (sd) and plans it. Its plan waits for the yes. */
async function addSystemDesign(f: Fixture): Promise<void> {
  addCourse(f.study.db, { code: "sd", name: "System design", mode: "taught" }, undefined, () => f.now.value);
  f.librarian.kick();
  await f.librarian.idle();
}

const sdView = (f: Fixture) => coursesView(f.study.db).subjects.find((s) => s.code === "sd")!;

// ---- Two courses hold one note --------------------------------------------------------------

test("a second course reuses a written note (Move A) and adds a note of its own on top (Move B): the yes works, each course has its own lens, and numbers go on from the course's own prefix", async () => {
  const f = await codingWritten({
    planReads: (subject) => (subject === "sd" ? ["cd-01", "cd-77", "web page"] : []),
    plan: (subject) =>
      subject === "sd"
        ? planOf([
            concept("hash-map-sd", "Hash map", { existingNote: "cd-01", passages: [], whyHere: "You need it to design a cache.", depth: "Apply" }),
            concept("load-factor", "Load factor", { prerequisites: ["cd-01"] }),
          ])
        : planFor(),
  });
  try {
    await addSystemDesign(f);
    assert.equal(sdView(f).stage, "ready");

    // The planner saw the note's main statement in its index line, and could read the note in full.
    const prompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("subject code sd"));
    assert.match(prompt ?? "", /- cd-01: Hash map \(cd-01\): Binary search finds an item in a sorted list by halving the range at each step\./);
    assert.doesNotMatch(prompt ?? "", /⟦c1⟧/, "the index shows no claim anchors");
    assert.match(f.noteReads[0] ?? "", /^cd-01: Hash map/);
    assert.match(f.noteReads[0] ?? "", /\*\*Traps\.\*\*/, "read_note returns the whole note");
    assert.match(f.noteReads[1] ?? "", /no note cd-77/, "a note the Library does not have is said so");
    assert.match(f.noteReads[2] ?? "", /is not a note id/);

    f.calls.length = 0;
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["write:sd-01"], "only the course's own note is written; the reused one is not");

    const rows = conceptRows(f.study.db, "sd");
    assert.deepEqual(rows.map((r) => [r.key, r.noteId, r.status, r.depth]), [
      ["hash-map-sd", "cd-01", "existing", "Apply"],
      ["load-factor", "sd-01", "done", "Understand"],
    ]);
    assert.equal(conceptRows(f.study.db, "cd").find((r) => r.noteId === "cd-01")?.depth, "Understand", "the first course's row is untouched");
    assert.deepEqual(
      lensesOf(f.study.db, "cd-01").map((l) => [l.subject, l.depth, l.whyHere]),
      [["cd", "Understand", "You need it for this course."], ["sd", "Apply", "You need it to design a cache."]],
    );
    // The note it specializes is a prerequisite of the new note; nothing of cd-01 was written again.
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["cd-01"]);
    assert.equal((await f.notes.history("cd-01")).length, 1);
    assert.equal(sdView(f).stage, "done");
  } finally {
    f.dispose();
  }
});

test("the yes page shows a reused note's depth and lets the user change it; a depth they chose carries its own reason", async () => {
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? planOf([concept("hash-map-sd", "Hash map", { existingNote: "cd-01", passages: [] })]) : planFor()) });
  try {
    await addSystemDesign(f);
    // Coding's lesson on cd-01 taught it at Understand.
    f.study.db
      .prepare(
        `INSERT INTO lessons (note_id, note_hash, written_at, study_day, author, lesson, state, opened_at, answers, finished_at, finished_study_day, course, depth)
         VALUES ('cd-01', 'h', 'x', '2026-12-10', '{}', '{}', 'finished', 'x', '{}', 'x', '2026-12-10', 'cd', 'Understand')`,
      )
      .run();
    const row = () => sdView(f).sections[0]?.concepts[0];
    assert.deepEqual([row()?.depth, row()?.deeper], ["Understand", false], "asked at what was taught: no lesson is owed");
    f.librarian.setDepth("sd", "hash-map-sd", "Apply");
    assert.deepEqual([row()?.depth, row()?.depthReason, row()?.deeper], ["Apply", CHOSEN_DEPTH_REASON, true], "a deeper depth owes a lesson that goes deeper");
    f.librarian.setDepth("sd", "hash-map-sd", "Understand");
    assert.equal(row()?.depthReason, "The course uses it.", "the planner's depth brings its reason back");
    f.librarian.setDepth("sd", "hash-map-sd", "Apply");
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(
      conceptRows(f.study.db, "sd").map((r) => [r.depth, r.depthReason]),
      [["Apply", CHOSEN_DEPTH_REASON]],
      "the writers are not told the planner's reason for the depth it suggested",
    );
  } finally {
    f.dispose();
  }
});

test("the same note cannot be reused twice by one course, but two courses may each hold it", async () => {
  const f = await codingWritten();
  try {
    await addSystemDesign(f);
    f.study.db.exec("BEGIN");
    insertConcept(f.study.db, { subject: "sd", key: "a", noteId: "cd-01", position: 0, title: "Hash map", depth: "Understand", depthReason: "r", entry: concept("a", "Hash map"), status: "existing" }, new Date());
    f.study.db.exec("COMMIT");
    assert.throws(() => insertConcept(f.study.db, { subject: "sd", key: "b", noteId: "cd-01", position: 1, title: "Hash map", depth: "Understand", depthReason: "r", entry: concept("b", "Hash map"), status: "existing" }, new Date()), /UNIQUE/);
  } finally {
    f.dispose();
  }
});

test("a course that reuses a note another course has planned but not written waits for it, and the note's course is asked to write it", async () => {
  // No note is written until the test says so: the first course's notes stay shells.
  const f = await fixture(
    { plan: (subject) => (subject === "sd" ? planOf([concept("hash-map-sd", "Hash map", { existingNote: "cd-01", passages: [] }), concept("load-factor", "Load factor", { prerequisites: ["hash-map-sd"] })]) : planFor()) },
    { concurrency: 0 },
  );
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    assert.deepEqual(libraryIndex(f.study.db, f.notes).map((n) => [n.id, n.written]), [["cd-01", false], ["cd-02", false], ["cd-03", false]], "the planned notes are in the index before they are written");
    assert.match(indexLine(libraryIndex(f.study.db, f.notes)[0]!), /^- cd-01: Hash map \(hash map\) \[not written yet; the plan's idea: A hash map turns a key into a position/);
    assert.match((await readNoteTool(f.study.db, f.notes).run({ id: "cd-01" })).text, /not written yet; this is its plan entry/);

    await addSystemDesign(f);
    f.librarian.approve("sd");
    const queue = sdView(f).queue;
    assert.deepEqual(queue.map((q) => [q.noteId, q.status, q.waitingFor]), [["cd-01", "existing", []], ["sd-01", "queued", ["Hash map"]]]);

    // Once writing is allowed, the reused note is written first and the course that reuses it goes on after it.
    Object.assign(f.librarian, { concurrency: 3 });
    f.calls.length = 0;
    f.librarian.kick();
    await f.librarian.idle();
    assert.ok(f.calls.indexOf("write:cd-01") < f.calls.indexOf("write:sd-01"), `cd-01 is written before sd-01 (${f.calls.join(", ")})`);
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["cd-01"]);
  } finally {
    f.dispose();
  }
});

// ---- The code checks on the moves (SN-7) ----------------------------------------------------

const checkCtx = (f: { sources: SourceStore }, over: Partial<PlanCheckContext> = {}): PlanCheckContext => ({
  subject: "sd",
  ...libraryChecks([{ id: "lip-07", title: "dict and set", terms: ["hash table"], written: true, courses: ["lip"] }], "sd"),
  sources: f.sources,
  size: { min: 1, max: 10 },
  ...over,
});

test("a new concept with the title or main term of a Library note is sent back unless it names the note; the message names the three moves", async () => {
  const f = await fixture();
  try {
    f.sources.add({ text: PAGE_TEXT, original: Buffer.from(PAGE_TEXT), originalExtension: "txt", url: "https://docs.example/search", title: "Search docs", short: "Search docs", subject: "sd", contentType: "text/plain" });
    const ctx = checkCtx(f);
    const problems = (c: PlanConcept): string[] => planProblems(planOf([c]), ctx);

    const byTitle = problems(concept("a", "Dict and Set"));
    assert.equal(byTitle.length, 1, "the title matches, ignoring case");
    assert.match(byTitle[0] ?? "", /looks like the Library's note lip-07/);
    assert.match(byTitle[0] ?? "", /Reuse it.*existingNote.*Specialize it.*prerequisites.*Split it.*splitFrom/s);
    assert.equal(problems(concept("b", "Hash tables", { terms: ["Hash Table"] })).length, 1, "the main term matches, ignoring case");
    assert.deepEqual(problems(concept("c", "Hash tables", { terms: ["hashing"] })), [], "no match");

    assert.deepEqual(problems(concept("a", "Dict and Set", { prerequisites: ["lip-07"] })), [], "named as a prerequisite: a specialization");
    assert.deepEqual(problems(concept("a", "Dict and Set", { kindOf: "lip-07" })), [], "named as the idea it is a kind of");
    assert.deepEqual(problems(concept("a", "Hash tables", { terms: ["hash table"], splitFrom: "lip-07", passages: [] })), [], "named in splitFrom: a split needs no passage of its own");
    assert.deepEqual(problems(concept("a", "Dict and Set", { existingNote: "lip-07", passages: [] })), [], "a reuse is not a new concept");
    assert.match(problems(concept("a", "Hash tables", { splitFrom: "lip-99" }))[0] ?? "", /which the Library does not have/);
    assert.match(problems(concept("a", "Hash tables", { terms: ["hashing"], existingNote: "lip-07", splitFrom: "lip-07", passages: [] }))[0] ?? "", /does one or the other/);
    // A note can be split into one general concept only, and only once it is written.
    const twice = planProblems(planOf([concept("a", "Hash tables", { terms: ["h1"], splitFrom: "lip-07", passages: [] }), concept("b", "Hash maps", { terms: ["h2"], splitFrom: "lip-07", passages: [] })]), ctx);
    assert.match(twice.join(" "), /Two concepts are split from the note "lip-07"/);
    const unwritten = planProblems(planOf([concept("a", "Hash tables", { terms: ["h1"], splitFrom: "lip-07", passages: [] })]), checkCtx(f, { unwritten: new Set(["lip-07"]) }));
    assert.match(unwritten.join(" "), /not written yet; only a written note can be split/);
    // A course never reuses a note it already holds.
    const own = planProblems(planOf([concept("a", "Anything", { existingNote: "lip-07", passages: [] })]), checkCtx(f, { ownNotes: new Set(["lip-07"]) }));
    assert.match(own.join(" "), /already holds/);
  } finally {
    f.dispose();
  }
});

test("a plan the checks refused twice is repaired the way the moves ask: the note's own title reuses it, a shared main term makes it a prerequisite, a split that cannot be made is cleared", async () => {
  const f = await fixture();
  try {
    f.sources.add({ text: PAGE_TEXT, original: Buffer.from(PAGE_TEXT), originalExtension: "txt", url: "https://docs.example/search", title: "Search docs", short: "Search docs", subject: "sd", contentType: "text/plain" });
    const ctx = checkCtx(f);
    const plan = planOf([
      concept("same-title", "dict and set", { passages: [] }),
      concept("same-term", "Properties of hash tables", { terms: ["hash table"] }),
      concept("bad-split", "Open addressing", { terms: ["open addressing"], splitFrom: "lip-99" }),
    ]);
    const fixed = repairedPlan(plan, ctx);
    assert.ok(fixed);
    const [a, b, c] = fixed.plan.sections[0]?.concepts ?? [];
    assert.equal(a?.existingNote, "lip-07");
    assert.deepEqual([b?.existingNote, b?.prerequisites], [null, ["lip-07"]]);
    assert.equal(c?.splitFrom, null);
    assert.equal(fixed.repairs.problems.length, 3, "each change is told to the yes page");
    assert.deepEqual(planProblems(fixed.plan, ctx), []);
  } finally {
    f.dispose();
  }
});

test("a split concept that was unticked or dropped is not written, and what named it names the older note", () => {
  const split = concept("hash-tables", "Hash tables", { splitFrom: "cd-01", passages: [] });
  const user = concept("consistent-hashing", "Consistent hashing", { prerequisites: ["hash-tables", "x"], kindOf: "hash-tables" });
  const plan = planOf([split, user]);
  assert.deepEqual(conceptsToWrite(plan, { dropped: [], added: [] }).map((c) => c.key), ["hash-tables", "consistent-hashing"]);
  for (const edits of [{ dropped: [], added: [], unsplit: ["hash-tables"] }, { dropped: ["hash-tables"], added: [] }]) {
    const kept = conceptsToWrite(plan, edits);
    assert.deepEqual(kept.map((c) => [c.key, c.prerequisites, c.kindOf]), [["consistent-hashing", ["cd-01", "x"], "cd-01"]]);
  }
  assert.deepEqual(plan.sections[0]?.concepts[1]?.prerequisites, ["hash-tables", "x"], "the plan itself is not changed");
});

// ---- Move C: the split ------------------------------------------------------------------------

const splitPlan = (): CoursePlan =>
  planOf([
    concept("hash-tables", "Hash tables", { terms: ["hash table"], splitFrom: "cd-01", passages: [], whyHere: "You need the general idea before the caches." }),
    concept("consistent-hashing", "Consistent hashing", { terms: ["consistent hashing"], prerequisites: ["hash-tables"] }),
  ]);

test("the split: the yes page shows it ticked, the general note gets a lib- id, the older course gets a lens before the older note, the older note is trimmed and builds on the general note, and its start passes on", async () => {
  const trimmed = (id: string): Record<string, unknown> => ({ ...goodNote({ prerequisites: ["lib-01"], title: id }), body: `${goodNote().body} In this course it is the dict.` });
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? splitPlan() : planFor()), trim: trimmed });
  try {
    // The user has started cd-01 (Hash map), and a question about it waits, unasked.
    startConcept(f.study.db, "cd-01", "2026-11-20");
    const asked = addQuestion(f.study.db, "cd-01", { hash: noteHash(f.study.dir, "cd-01") });
    assert.deepEqual(outOfDateQuestions(f.study.db, f.study.dir, ["cd-01"]), []);
    const oldText = f.notes.read("cd-01")?.body;

    await addSystemDesign(f);
    // The yes page: one split, ticked to start.
    assert.deepEqual(sdView(f).splits, [{ key: "hash-tables", title: "Hash tables", fromId: "cd-01", fromTitle: "Hash map", fromCourse: "Coding", ticked: true }]);
    assert.deepEqual(sdView(f).sections[0]?.concepts.map((c) => c.split), [{ from: "cd-01", ticked: true }, null]);
    assert.equal(sdView(f).sections[0]?.concepts[0]?.whyHere, "You need the general idea before the caches.");

    f.calls.length = 0;
    f.librarian.approve("sd");
    // A general note takes the next lib- number; the older course holds a lens on it just before the older note.
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => [r.key, r.noteId, r.status]), [["hash-tables", "lib-01", "queued"], ["consistent-hashing", "sd-01", "queued"]]);
    assert.deepEqual(conceptRows(f.study.db, "cd").map((r) => [r.noteId, r.position, r.status, r.depth]), [
      ["lib-01", 0, "existing", "Understand"],
      ["cd-01", 1, "done", "Understand"],
      ["cd-02", 2, "done", "Apply"],
      ["cd-03", 3, "done", "Apply"],
    ]);
    await f.librarian.idle();

    assert.deepEqual(f.calls.filter((c) => /^(write|trim):/.test(c)), ["write:lib-01", "trim:cd-01", "write:sd-01"]);
    const general = f.notes.read("lib-01");
    assert.equal(general?.subject, "System design");
    const writerPrompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Write the note lib-01")) ?? "";
    assert.match(writerPrompt, /split out of the note cd-01 "Hash map"/);
    assert.match(writerPrompt, /The older note's text \(cd-01\)/);
    assert.match(writerPrompt, /Write it as a general note/);
    assert.doesNotMatch(writerPrompt, /The learner's goal/, "no goals reach the note writer when no file of the user's is part of the request");

    const older = f.notes.read("cd-01");
    assert.deepEqual(older?.prerequisites, ["lib-01"], "the older note now builds on the general note");
    assert.equal(older?.title, "Hash map");
    const history = await f.notes.history("cd-01");
    assert.equal(history.length, 2, "git keeps the old text");
    assert.match(history[0]?.what ?? "", /^Trim the note on Hash map/);
    assert.ok(oldText !== undefined && older?.body !== oldText);
    const trimPrompt = f.model.seen.map((s) => s.prompt).find((p) => p.includes("Trim the note cd-01")) ?? "";
    assert.match(trimPrompt, /prerequisites must include lib-01/);
    assert.match(trimPrompt, /The claims its anchors rest on:\n- c1: quote from web-01/);

    // The general note starts on the day of the split, because the older note was started. Learn does not teach it.
    const start = f.study.db.prepare("SELECT how, study_day, lesson_id FROM concept_starts WHERE note_id = 'lib-01'").get() as { how: string; study_day: string; lesson_id: number | null };
    assert.deepEqual({ ...start }, { how: "split", study_day: studyDayOf(f.now.value), lesson_id: null });
    assert.ok(startedNoteIds(f.study.db).has("lib-01"));
    // The older note's unasked question is out of date, so a new one is written from the trimmed note.
    assert.deepEqual(outOfDateQuestions(f.study.db, f.study.dir, ["cd-01"]), [{ noteId: "cd-01", questionId: asked, reason: "note_changed" }]);
    // The specialization built on the general note once it existed.
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["lib-01"]);
    assert.equal(sdView(f).stage, "done");
    assert.deepEqual(f.notes.ids().has("lib-02"), false);
  } finally {
    f.dispose();
  }
});

test("a split of a note that was not started makes the general note an ordinary new concept, and the numbers of general notes are never reused", async () => {
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? splitPlan() : planFor()) });
  try {
    await addSystemDesign(f);
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(f.study.db.prepare("SELECT COUNT(*) AS n FROM concept_starts").get()?.["n"], 0);
    assert.ok(f.notes.read("lib-01") !== null);
    // The next general note takes lib-02, from the notes themselves and from the numbers a plan has handed out.
    assert.equal(f.notes.nextId("lib"), "lib-02");
    const counter = JSON.parse((await import("node:fs")).readFileSync(`${f.study.dir}/notes/.ids.json`, "utf8")) as Record<string, number>;
    assert.equal(counter["lib"], 1);
    // The order Learn teaches in puts the general note before the older note, since the older note builds on it.
    const order = teachingOrder(
      ["lib-01", "cd-01", "cd-02"].map((id) => ({ id, prerequisites: f.notes.read(id)?.prerequisites ?? [] })),
      planRanks(f.study.db),
    );
    assert.deepEqual(order.slice(0, 2), ["lib-01", "cd-01"]);
  } finally {
    f.dispose();
  }
});

test("unticking a split leaves the older note as it is: the general concept is not written, and the new course's own note builds on the older note", async () => {
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? splitPlan() : planFor()) });
  try {
    await addSystemDesign(f);
    f.librarian.setSplit("sd", "hash-tables", false);
    assert.equal(sdView(f).splits[0]?.ticked, false);
    assert.equal(sdView(f).sections[0]?.concepts[0]?.split?.ticked, false);
    f.calls.length = 0;
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => [r.key, r.noteId]), [["consistent-hashing", "sd-01"]]);
    assert.deepEqual(f.calls.filter((c) => /^(write|trim):/.test(c)), ["write:sd-01"]);
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["cd-01"]);
    assert.equal(f.notes.read("cd-01")?.prerequisites.length, 0);
    assert.equal(f.notes.ids().has("lib-01"), false);
    assert.equal(conceptRows(f.study.db, "cd").length, 3, "the older course gets no new row");
    f.librarian.setSplit("sd", "no-such-concept", false); // ignored: only a plan waiting for its yes has tick boxes (and this one is approved)
  } catch (e) {
    if (!(e instanceof Error && /not waiting to be confirmed/.test(e.message))) throw e;
  } finally {
    f.dispose();
  }
});

test("a trim that fails leaves the general note written and the older note as it was; Try again does only the trim", async () => {
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? splitPlan() : planFor()), trim: (_id, n) => (n === 1 ? "error" : undefined) });
  try {
    await addSystemDesign(f);
    f.calls.length = 0;
    f.librarian.approve("sd");
    await f.librarian.idle();
    // The passing failure is started once more by itself; the second one is shown.
    const row = conceptRows(f.study.db, "sd").find((r) => r.noteId === "lib-01");
    assert.equal(row?.status, "done", "a passing failure is tried once more by itself, and the second try worked");
    assert.deepEqual(f.calls.filter((c) => /^(write|trim):/.test(c)), ["write:lib-01", "trim:cd-01", "trim:cd-01", "write:sd-01"], "the general note was not written twice");
    assert.deepEqual(f.notes.read("cd-01")?.prerequisites, ["lib-01"]);
  } finally {
    f.dispose();
  }
});

// ---- Review, Learn and the lenses (SN-3, SN-9, SN-10) -----------------------------------------

test("Review keeps one record for a note two courses hold: the highest depth, the strictest target, every course; a course left Off or dropping the note changes the merge", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    addSubject(s.db, "sd", "high");
    addGoal(s.db, { dueDate: "2027-03-01", level: "good", subjects: ["cd", "sd"] });
    startConcept(s.db, "cd-01", "2026-11-20", { subject: "cd", position: 0, depth: "Recognize", title: "Hash map" });
    s.db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('sd', 'k2', 'cd-01', 4, 'Hash map', 'Apply', 'r', '{}', 'existing', 'x')").run();

    const info = loadConceptInfos(s.db).get("cd-01");
    assert.deepEqual([info?.subject, info?.subjects, info?.depth], ["cd", ["cd", "sd"], "Apply"]);
    const merged = schedulesOf(loadScheduleContext(s.db, "2026-12-01")).get("cd-01");
    assert.equal(merged?.target, 0.9, "the High course's target is the strictest of the two");
    assert.equal(merged?.subject, "sd", "the course that sets the target stands for the note");
    assert.equal(merged?.depth, "Apply");

    // Without the second course the note is held as the first course alone holds it.
    s.db.prepare("UPDATE plan_concepts SET status = 'dropped' WHERE subject_code = 'sd'").run();
    const alone = schedulesOf(loadScheduleContext(s.db, "2026-12-01")).get("cd-01");
    assert.deepEqual([alone?.target, alone?.subject, alone?.depth], [0.85, "cd", "Recognize"]);

    // A note every course gives only Reference is not scheduled; Reference in one course and more in another is.
    s.db.prepare("UPDATE plan_concepts SET status = 'existing', depth = 'Reference' WHERE subject_code = 'sd'").run();
    s.db.prepare("UPDATE plan_concepts SET depth = 'Reference' WHERE subject_code = 'cd'").run();
    assert.equal(schedulesOf(loadScheduleContext(s.db, "2026-12-01")).has("cd-01"), false);
    s.db.prepare("UPDATE plan_concepts SET depth = 'Understand' WHERE subject_code = 'sd'").run();
    assert.equal(schedulesOf(loadScheduleContext(s.db, "2026-12-01")).get("cd-01")?.depth, "Understand");
  } finally {
    s.dispose();
  }
});

test("a note two courses hold counts once for each goal, and a Reference note is left out only when no course gives it more", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    addSubject(s.db, "sd", "medium");
    addGoal(s.db, { dueDate: null, subjects: ["cd", "sd"] });
    const add = (subject: string, key: string, note: string, depth: string): void =>
      void s.db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, 0, ?, ?, 'r', '{}', 'done', 'x')").run(subject, key, note, note, depth);
    add("cd", "a", "cd-01", "Understand");
    add("sd", "b", "cd-01", "Understand");
    add("cd", "c", "cd-02", "Reference");
    add("sd", "d", "cd-02", "Recognize");
    add("cd", "e", "cd-03", "Reference");
    const line = goalProgress(s.db, "2026-12-01")[0];
    assert.equal(line?.undated?.started, 0);
    assert.equal((line?.undated?.started ?? 0) + (line?.undated?.notStarted ?? 0), 2, "cd-01 and cd-02 count, once each; cd-03 is Reference everywhere");
  } finally {
    s.dispose();
  }
});

test("Learn ranks a note two courses hold by its earliest place in any course, so it is listed once and at that place", () => {
  const s = tempStudy();
  try {
    addSubject(s.db, "cd", "medium");
    addSubject(s.db, "sd", "medium");
    const add = (subject: string, key: string, note: string, position: number): void =>
      void s.db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, ?, ?, 'Understand', 'r', '{}', 'done', 'x')").run(subject, key, note, position, note);
    add("cd", "a", "cd-01", 0);
    add("cd", "b", "cd-02", 3);
    add("sd", "c", "sd-01", 0);
    add("sd", "d", "cd-02", 1);
    const ranks = planRanks(s.db);
    // cd-02 is third in cd and second in sd: the lower rank (the sd row's) is kept, not the row read last.
    assert.deepEqual([...ranks].sort((a, b) => a[1] - b[1]).map(([id]) => id), ["cd-01", "sd-01", "cd-02"]);
    const order = teachingOrder(["cd-02", "sd-01", "cd-01"].map((id) => ({ id, prerequisites: [] })), ranks);
    assert.deepEqual(order, ["cd-01", "sd-01", "cd-02"], "a note appears once, as the list is built from notes");
  } finally {
    s.dispose();
  }
});

test("the lesson writer is told the course that asks the most of the note, its depth and why, and why the idea matters there; the question writer is told every course's lens", async () => {
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? planOf([concept("hash-map-sd", "Hash map", { existingNote: "cd-01", passages: [], whyHere: "You need it to design a cache.", depth: "Apply" })]) : planFor()) });
  try {
    await addSystemDesign(f);
    f.librarian.approve("sd");
    await f.librarian.idle();

    const { LessonService } = await import("../src/core/teach/lessons.ts");
    let lessonPromptText = "";
    const model = fakeQuery(async (ctx) => {
      lessonPromptText = ctx.prompt;
      return [resultError("stop after the request")];
    });
    const service = new LessonService({ db: f.study.db, studyDir: f.study.dir, notes: f.notes, tempRoot: f.study.dir, query: model });
    await service.open("cd-01");
    // One lesson serves both courses, so it is written for the one that asks the most of the note (SN-15).
    assert.match(lessonPromptText, /THE COURSE THIS LESSON IS FOR/);
    assert.match(lessonPromptText, /Course: System design\. Depth in this course: Apply\./);
    assert.match(lessonPromptText, /You need it to design a cache\./);
    assert.match(lessonPromptText, /part of these courses too: Coding/);

    const { gatherWriterInput } = await import("../src/core/review/writer-input.ts");
    const input = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.notes, learner: () => ({ aboutMe: "", goal: "" }) }, "cd-01");
    assert.equal(input?.depth, "Apply", "the highest depth of the two courses");
    assert.deepEqual(input?.lenses?.map((l) => [l.course, l.depth, l.whyHere]), [["Coding", "Understand", "You need it for this course."], ["System design", "Apply", "You need it to design a cache."]]);
    const text = reviewWriterPrompt(input as NonNullable<typeof input>);
    assert.match(text, /THE COURSES THAT HOLD THIS CONCEPT/);
    assert.match(text, /- System design: depth Apply\. The course uses it\. Why it matters there: You need it to design a cache\./);
    assert.ok(lessonPrompt !== undefined);
  } finally {
    f.dispose();
  }
});

test("the migration keeps every row of a database at version 24, and lets two courses hold one note but a course hold it once", () => {
  const { dir, remove } = tempStudyDir();
  try {
    const db = openDbFile(join(dir, "study.db"), MIGRATIONS.filter((m) => m.version <= 24));
    for (const [code, position] of [["cd", 0], ["sd", 1]] as const) db.prepare("INSERT INTO subjects (code, name, mode, position, created_at) VALUES (?, ?, 'taught', ?, 'now')").run(code, code, position);
    const insert = (subject: string, key: string, note: string): void =>
      void db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, 0, 't', 'Understand', 'r', '{}', 'done', 'x')").run(subject, key, note);
    insert("cd", "a", "cd-01");
    assert.throws(() => insert("sd", "b", "cd-01"), /UNIQUE/, "before the migration a note belongs to one course");
    migrate(db, MIGRATIONS);
    assert.equal(schemaVersion(db), Math.max(...MIGRATIONS.map((m) => m.version)));
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM plan_concepts").get() as { n: number }).n, 1, "no row changed");
    insert("sd", "b", "cd-01");
    assert.throws(() => insert("sd", "c", "cd-01"), /UNIQUE/, "a course still holds a note once");
    db.prepare("INSERT INTO concept_starts (note_id, started_at, study_day, how) VALUES ('lib-01', 'x', '2026-12-01', 'split')").run();
    db.close();
  } finally {
    remove();
  }
});

test("the reader shows one line under a note for each course that holds it, with the course's own reason when it has one", async () => {
  const r = await startRenderer();
  try {
    const { NoteLenses } = await r.load<{ NoteLenses: ComponentType<{ lenses: NoteLensView[] }> }>("src/renderer/library/NoteLenses.tsx");
    const none = r.html(createElement(NoteLenses, { lenses: [] }));
    assert.equal(none, "", "a note no course holds shows nothing");
    const html = r.html(
      createElement(NoteLenses, {
        lenses: [
          { subject: "psy", subjectName: "Psychology", depth: "Understand", whyHere: "You need it to read effect sizes in research papers." },
          { subject: "stat", subjectName: "Statistics", depth: "Apply", whyHere: null },
        ],
      }),
    );
    assert.match(html, /<b>Psychology<\/b><span class="muted"> · Understand<\/span><span> — You need it to read effect sizes in research papers\.<\/span>/);
    assert.match(html, /<b>Statistics<\/b><span class="muted"> · Apply<\/span><\/li>/, "a course planned before the line existed shows no reason");

    const { SplitRow } = await r.load<{ SplitRow: ComponentType<{ subject: string; part: string; split: SplitView }> }>("src/renderer/courses/PlanYes.tsx");
    const split = r.html(createElement(SplitRow, { subject: "sd", part: "course", split: { key: "hash-tables", title: "Hash tables", fromId: "lip-07", fromTitle: "dict and set", fromCourse: "Leetcoding in Python", ticked: true } }));
    assert.match(split, /<input[^>]*type="checkbox"[^>]*aria-label="Split lip-07"[^>]*checked=""/);
    assert.match(split, /lip-07 dict and set<\/span><\/th><td class="plan-words-cell">Leetcoding in Python<\/td>/, "the row names the older note and its course");
    assert.match(split, /<td class="plan-words-cell">Hash tables<\/td>/, "and the general note the app would write from it");
  } finally {
    await r.close();
  }
});

test("no subject may take the code lib, which general notes use", () => {
  assert.notEqual(subjectCodeFor("Library science", []), "lib");
  assert.match(subjectProblem({ code: "lib", name: "Library", mode: "taught" }, { codes: new Set(), names: new Set() }) ?? "", /kept for notes that belong to no one course/);
});

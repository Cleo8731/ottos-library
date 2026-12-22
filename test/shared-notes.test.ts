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
import { notePlacements } from "../src/core/librarian/placements.ts";
import { courseSections } from "../src/core/librarian/sections.ts";
import { studiedConceptKeys } from "../src/core/librarian/studied.ts";
import { CHOSEN_DEPTH_REASON, conceptsToWrite, libraryChecks, planProblems, type PlanCheckContext } from "../src/core/librarian/plan.ts";
import { repairedPlan } from "../src/core/librarian/repair.ts";
import { conceptRows, insertConcept, planRow, setConceptState, startedNoteIds } from "../src/core/librarian/state.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { PracticePlanner } from "../src/core/practice/planner.ts";
import { conversationsOfEntry, insertConversation } from "../src/core/practice/conversation-records.ts";
import { attemptsOf, insertItem, itemById } from "../src/core/practice/items.ts";
import { insertRegrade, regradesOfEntry } from "../src/core/practice/regrades.ts";
import { recordResult } from "../src/core/practice/rules.ts";
import { courseConcepts, entryById, entryByKey, fullLadder, holdSkill, insertEntry, linkProblem, patchEntry, replaceRungs, saveLadderProblem, startPlan, updatePlan as updatePracticePlan } from "../src/core/practice/store.ts";
import { insertWeak, weakById } from "../src/core/practice/weak.ts";
import { outOfDateQuestions } from "../src/core/review/freshness.ts";
import { loadConceptInfos, loadScheduleContext, schedulesOf } from "../src/core/review/schedule.ts";
import { goalProgress } from "../src/core/review/progress.ts";
import { coveredByPart, readScopes, writeScope } from "../src/core/review/scope.ts";
import { reviewWriterPrompt } from "../src/core/review/writer-brief.ts";
import { planRanks, teachingOrder } from "../src/core/teach/order.ts";
import { learnOutline } from "../src/core/teach/outline.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { lessonPrompt } from "../src/core/teach/prompt.ts";
import { noteHash } from "../src/core/teach/claims-io.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { CoursePlan, NoteLensView, PlanConcept } from "../src/shared/courses.ts";
import type { ItemSpec, Recipe } from "../src/shared/practice.ts";
import { addGoal, addQuestion, addSubject, ask, setPriority, startConcept } from "./helpers/review-fixture.ts";
import { fakeQuery, resultError, resultOk } from "./helpers/fake-query.ts";
import { fixture, firstRun, goodNote, planFor, PAGE_TEXT, type Fixture } from "./helpers/librarian-fixture.ts";
import { goodStep2, recipe } from "./helpers/practice-fixture.ts";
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
    needs: over.existingNote ? `Explain how ${title} works.` : null,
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
            concept("hash-map-sd", "Hash map", { existingNote: "cd-01", needs: "Find the position of a cached value by its key.", passages: [], whyHere: "You need it to design a cache.", depth: "Apply" }),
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
    assert.equal(rows[0]?.entry.needs, "Find the position of a cached value by its key.");
    assert.equal(lensesOf(f.study.db, "cd-01").find((l) => l.subject === "sd")?.needs, rows[0]?.entry.needs);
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
    startConcept(f.study.db, "cd-01", "2026-12-10");
    assert.equal(sdView(f).counts?.lessons, 0);
    f.librarian.setDepth("sd", "hash-map-sd", "Apply");
    assert.deepEqual([row()?.depth, row()?.depthReason, row()?.deeper], ["Apply", CHOSEN_DEPTH_REASON, true], "a deeper depth owes a lesson that goes deeper");
    assert.deepEqual(sdView(f).counts, { concepts: 1, newNotes: 0, lessons: 1, deeper: 1 });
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
  const reuse = concept("hash-map-sd", "Hash map", {
    existingNote: "cd-01", depth: "Apply", whyHere: "You use a map for the cache index.", needs: "Trace a lookup with two colliding keys.",
    passages: [{ source: "yours-01", startsWith: "The cache index stores the locations", about: "The index in the second book" }],
  });
  const f = await fixture(
    { plan: (subject) => (subject === "sd" ? planOf([reuse, concept("load-factor", "Load factor", { prerequisites: ["hash-map-sd"] })]) : planFor()) },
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

    f.sources.add({ text: "The cache index stores the locations of the records.", original: new Uint8Array(), originalExtension: "txt", url: "", kind: "yours", title: "Cache book", short: "Cache book", subject: "sd", contentType: "text/plain" });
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
    const prompt = f.model.seen.find((s) => s.prompt.startsWith("Write the note cd-01"))?.prompt ?? "";
    assert.match(prompt, /System design \(depth Apply\).*You use a map for the cache index\..*Trace a lookup with two colliding keys\./);
    assert.match(prompt, /requirements only, never sources/);
    assert.match(prompt, /only one course needs belong in that course's own concept/);
    assert.match(prompt, /web-01.*how a lookup works/);
    // The other holder's planned passage is material for the shared note, read with that course's permissions and named by it.
    assert.match(prompt, /--- yours-01 "Cache book", for: System design: The index in the second book\nThe cache index stores the locations/);
    assert.match(prompt, /plain words, formulas or pseudocode that belong to none of them/);
    // A concept another holder builds on this note keeps its own material.
    assert.match(prompt, /Concepts that build on this note, each in a note of its own[^\n]*\n- Load factor \(System design\)/);
    assert.match(f.model.seen.find((s) => s.prompt.startsWith("Write the note sd-01"))?.prompt ?? "", /yours-01 "Cache book"/);
    assert.deepEqual(conceptRows(f.study.db, "sd")[0]?.entry.passages, reuse.passages, "the second holder keeps its own passage");
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["cd-01"]);
  } finally {
    f.dispose();
  }
});

test("a course joining while a shared note is being written keeps its needs without restarting the writer", async () => {
  const reuse = concept("lookup", "Hash map", { existingNote: "cd-01", passages: [], needs: "Trace a lookup of a cached key." });
  const f = await fixture({
    plan: (subject) => subject === "sd" ? planOf([reuse]) : planFor(),
    note: (id, attempt) => {
      if (id === "cd-01" && attempt === 1) f.librarian.approve("sd");
      return undefined;
    },
  }, { concurrency: 0 });
  try {
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await addSystemDesign(f);
    Object.assign(f.librarian, { concurrency: 1 });
    f.librarian.kick();
    await f.librarian.idle();

    const requests = f.model.seen.filter((s) => s.prompt.startsWith("Write the note cd-01"));
    assert.equal(requests.length, 1);
    assert.doesNotMatch(requests[0]!.prompt, /Other courses holding this note|Trace a lookup of a cached key/);
    assert.equal(lensesOf(f.study.db, "cd-01").find((l) => l.subject === "sd")?.needs, reuse.needs);
    assert.equal((await f.notes.history("cd-01")).length, 1);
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
    assert.equal(problems(concept("c", "Hash tables", { terms: ["hashing"] })).length, 1, "the plural title matches a singular main term");
    assert.deepEqual(problems(concept("c", "Hash functions", { terms: ["hashing"] })), [], "no match");

    assert.deepEqual(problems(concept("a", "Dict and Set", { prerequisites: ["lip-07"] })), [], "named as a prerequisite: a specialization");
    assert.deepEqual(problems(concept("a", "Dict and Set", { kindOf: "lip-07" })), [], "named as the idea it is a kind of");
    assert.deepEqual(problems(concept("a", "Hash tables", { terms: ["hash table"], splitFrom: "lip-07", passages: [] })), [], "named in splitFrom: a split needs no passage of its own");
    assert.deepEqual(problems(concept("a", "Dict and Set", { existingNote: "lip-07", passages: [] })), [], "a reuse is not a new concept");
    assert.match(problems(concept("a", "Hash tables", { splitFrom: "lip-99" })).join(" "), /which the Library does not have/);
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

test("a refused plan keeps matching names off Repairs and still clears an invalid split", async () => {
  const f = await fixture();
  try {
    f.sources.add({ text: PAGE_TEXT, original: Buffer.from(PAGE_TEXT), originalExtension: "txt", url: "https://docs.example/search", title: "Search docs", short: "Search docs", subject: "sd", contentType: "text/plain" });
    const ctx = checkCtx(f);
    const plan = planOf([
      concept("same-title", "dict and set", { idea: "A dictionary and a set of type are tools for a printer." }),
      concept("same-term", "Properties of hash tables", { terms: ["hash table"] }),
      concept("bad-split", "Open addressing", { terms: ["open addressing"], splitFrom: "lip-99" }),
    ]);
    const fixed = repairedPlan(plan, ctx);
    assert.ok(fixed);
    const [a, b, c] = fixed.plan.sections[0]?.concepts ?? [];
    assert.equal(a?.existingNote, null);
    assert.deepEqual(a?.passages, plan.sections[0]?.concepts[0]?.passages);
    assert.deepEqual([b?.existingNote, b?.prerequisites], [null, []]);
    assert.equal(c?.splitFrom, null);
    assert.equal(fixed.repairs.problems.length, 1);
    assert.deepEqual(fixed.repairs.fixed, ["bad-split"]);
    assert.doesNotMatch(fixed.repairs.problems.join(" "), /shares a name/);
    assert.equal(planProblems(fixed.plan, ctx).length, 2);
  } finally {
    f.dispose();
  }
});

test("only dropping the general concept redirects its links to the older note", () => {
  const split = concept("hash-tables", "Hash tables", { splitFrom: "cd-01", passages: [] });
  const user = concept("consistent-hashing", "Consistent hashing", { prerequisites: ["hash-tables", "x"], kindOf: "hash-tables" });
  const plan = planOf([split, user]);
  assert.deepEqual(conceptsToWrite(plan, { dropped: [], added: [] }), [split, user]);
  assert.deepEqual(conceptsToWrite(plan, { dropped: ["hash-tables"], added: [] }), [{ ...user, prerequisites: ["cd-01", "x"], kindOf: "cd-01" }]);
  assert.deepEqual(plan.sections[0]?.concepts[1]?.prerequisites, ["hash-tables", "x"], "the plan itself is not changed");
});

// ---- Move C: the split ------------------------------------------------------------------------

const splitPlan = (): CoursePlan =>
  planOf([
    concept("hash-tables", "Hash tables", { terms: ["hash table"], splitFrom: "cd-01", passages: [], whyHere: "You need the general idea before the caches." }),
    concept("consistent-hashing", "Consistent hashing", { terms: ["consistent hashing"], prerequisites: ["hash-tables"] }),
  ]);

const applyMapPlan = () => planOf([concept("hash-map", "Hash map", { depth: "Apply" })]);
const trimWith = (skills: unknown[]) => ({ ...goodNote({ prerequisites: ["lib-01"] }), skills });
const lookup: ItemSpec = { origin: "written", bank: null, name: null, url: null, like: "Trace a lookup.", insight: "Follow the key.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };

function mapSkill(f: Fixture, subject: string, noteId: string, task: string): number {
  const { db } = f.study;
  const c = courseConcepts(db, subject).find((r) => r.noteId === noteId)!;
  const id = insertEntry(db, { ...c, kind: "skill", conceptKey: c.key, task, recipe: recipe() as unknown as Recipe }, () => f.now.value);
  replaceRungs(db, id, [1, 2, 3].map((number) => ({ number, kind: number === 1 ? "plain" : "harder", items: [lookup] })), null, () => f.now.value);
  patchEntry(db, id, { joinedNewDay: studyDayOf(f.now.value) });
  return id;
}

function lookupItem(f: Fixture, entryId: number): number {
  const { db } = f.study;
  return insertItem(db, {
    entryId, rung: entryById(db, entryId)!.rung, slot: 1, kind: "ladder", layer: "skill", spec: lookup, basis: "key_points", referenceBy: "app",
    content: { workspace: "text_box", checks: ["judge"], statement: "Trace the lookup.", name: null, url: null, minutes: 5, nudge: null, reference: null, keyPoints: [], costs: null, answerKey: null, code: null },
  }, () => f.now.value);
}

const passLookup = (f: Fixture, id: number) =>
  recordResult({ db: f.study.db, clock: () => f.now.value }, { itemId: lookupItem(f, id), outcome: "pass" }).attemptId;

test("a yes makes the general note without a split tick, places it before the older note, trims the older note and carries over its start", async () => {
  const trimmed = (id: string): Record<string, unknown> => ({ ...goodNote({ prerequisites: ["lib-01"], title: id }), body: `${goodNote().body} In this course it is the dict.` });
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? splitPlan() : planFor()), trim: trimmed });
  try {
    // The user has started cd-01 (Hash map), and a question about it waits, unasked.
    startConcept(f.study.db, "cd-01", "2026-11-20");
    const asked = addQuestion(f.study.db, "cd-01", { hash: noteHash(f.study.dir, "cd-01") });
    assert.deepEqual(outOfDateQuestions(f.study.db, f.study.dir, ["cd-01"]), []);
    const oldText = f.notes.read("cd-01")?.body;

    await addSystemDesign(f);
    assert.equal(sdView(f).counts?.newNotes, 2);
    assert.deepEqual(sdView(f).sections[0]?.concepts.map((c) => c.title), ["Hash tables", "Consistent hashing"]);
    assert.equal("splits" in sdView(f), false);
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
    // The trim kept the claims and the computed question used none of the material moved out.
    assert.deepEqual(outOfDateQuestions(f.study.db, f.study.dir, ["cd-01"]), []);
    assert.equal(f.study.db.prepare("SELECT note_hash FROM review_questions WHERE id = ?").get(asked)?.note_hash, noteHash(f.study.dir, "cd-01"));
    // The specialization built on the general note once it existed.
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["lib-01"]);
    assert.equal(sdView(f).stage, "done");
    assert.deepEqual(f.notes.ids().has("lib-02"), false);
  } finally {
    f.dispose();
  }
});

test("a split names and serves every older holder in its own section, including the goal, Studied before and Practice for Apply", async () => {
  const added: string[] = [];
  let kept: number;
  const reuse = concept("hash-tables", "Lookup by key", {
    existingNote: "cd-01", depth: "Apply", passages: [], whyHere: "You need it to index records.", needs: "Find a record after a collision.",
  });
  const f = await codingWritten(
    {
      plan: (code) => code === "sd" ? splitPlan() : code === "ix" ? planOf([reuse], "Indexes") : planFor(),
      trim: () => trimWith([{ id: kept, action: "stay" }]),
    },
    { onConceptsAdded: (code) => { added.push(code); practice.conceptsAdded(code); } },
  );
  const { db } = f.study;
  const practice = new PracticePlanner({ db, autoLadders: () => false, call: { query: f.model, tempRoot: f.study.dir } });
  try {
    addCourse(db, { code: "ix", name: "Record keeping", mode: "taught" }, undefined, () => f.now.value);
    f.librarian.kick();
    await f.librarian.idle();
    f.librarian.approve("ix");
    await f.librarian.idle();
    startPlan(db, "ix", {});
    updatePracticePlan(db, "ix", { status: "approved" });
    kept = mapSkill(f, "ix", "cd-01", "Write a lookup in Python");
    const waiting = lookupItem(f, kept);
    const original = entryByKey(db, "ix", "hash-tables")!;
    const goal = addGoal(db, { subjects: ["cd"], dueDate: null });
    writeScope(db, goal, "cd", { kind: "part", sections: ["Basics"], ticked: [], unticked: [] }, courseSections(db, "cd"));
    addSubject(db, "zz");
    insertConcept(db, { subject: "zz", key: reuse.key, title: reuse.title, noteId: "cd-01", depth: "Apply", depthReason: reuse.depthReason, entry: reuse, position: 0, status: "dropped" }, f.now.value);

    await addSystemDesign(f);
    f.librarian.approve("sd");
    assert.deepEqual(added, []);
    await f.librarian.idle();

    const sections = (subject: string) => courseSections(db, subject).map((s) => [s.title, s.concepts.map((c) => c.key)]);
    assert.deepEqual(sections("cd"), [["Basics", ["hash-tables", "hash-map", "binary-search"]], ["Patterns", ["two-pointers"]]]);
    assert.deepEqual(sections("ix"), [["Indexes", ["hash-tables-2", "hash-tables"]]], "a new key still inherits the right section");
    assert.deepEqual(notePlacements(db)["lib-01"]?.map((p) => [p.course, p.section]), [["cd", "Basics"], ["ix", "Indexes"], ["sd", "Basics"]]);
    assert.equal(conceptRows(db, "zz").length, 1, "a course that dropped the note gains no lens");
    const outline = learnOutline(db, f.notes, { entries: [], studiedBefore: [], startedCount: 0 });
    const section = outline.courses.find((s) => s.code === "ix")?.chapters[0]?.sections[0];
    assert.deepEqual([section?.title, section?.lessons.map((l) => l.id)], ["Indexes", ["lib-01", "cd-01"]]);
    assert.ok(coveredByPart(db, readScopes(db).get(goal)!).get("cd")?.has("hash-tables"));
    assert.deepEqual(added.sort(), ["cd", "ix", "sd"], "every holder hears once, including the writing course");
    const skill = entryByKey(db, "ix", "hash-tables-2");
    assert.deepEqual([skill?.kind, skill?.noteId, skill?.section], ["skill", "lib-01", "Indexes"]);
    assert.deepEqual(entryByKey(db, "ix", "hash-tables"), original);
    assert.equal(itemById(db, waiting)?.state, "withdrawn");
    assert.deepEqual(JSON.parse(String(db.prepare("SELECT data FROM events WHERE kind = 'note_split_trimmed'").get()?.data)).stayed, [kept]);
    const general = conceptRows(db, "ix")[0]!;
    assert.deepEqual([general.depth, general.entry.depth, general.entry.needs], ["Apply", "Apply", general.entry.idea]);

    const trim = f.model.seen.find((s) => s.prompt.startsWith("Trim the note cd-01"))!;
    assert.match(trim.prompt, /Coding \(depth Understand\).*You need it for this course/);
    assert.match(trim.prompt, /Record keeping \(depth Apply\).*You need it to index records.*Find a record after a collision/);
    assert.ok(trim.prompt.includes(`${kept}: Write a lookup in Python — Record keeping`));
    assert.doesNotMatch(trim.prompt, /ZZ|System design/);
    assert.match(String(trim.options.systemPrompt), /Check every course holding the older note/);
    f.librarian.setStudiedBefore("ix", "Indexes", true);
    assert.ok(studiedConceptKeys(db, "ix").has("hash-tables-2"));
    await f.librarian.idle();
  } finally {
    practice.stop();
    f.dispose();
  }
});

test("a split carries a shared ladder to both general concepts and plans only the vacated concept in an approved Practice plan", async () => {
  const added: string[] = [];
  let id: number;
  const f = await codingWritten({
    plan: (code) => code === "sd" ? splitPlan() : applyMapPlan(),
    trim: () => trimWith([{ id, action: "move" }]),
  }, { onConceptsAdded: (code) => {
    added.push(code);
    practice.conceptsAdded(code);
  } });
  const { db } = f.study;
  const ladders = fakeQuery(async (ctx) => {
    await ctx.callTool(goodStep2(["hash-map"], { "hash-map": {
      recipe: recipe(), task: "Write a lookup in Python", start: { rung: 1, reason: "Tracing a lookup leaves writing the code to learn." },
    } }));
    return [resultOk()];
  });
  const practice = new PracticePlanner({ db, notes: f.notes, call: { query: ladders, tempRoot: f.study.dir } });
  try {
    startConcept(db, "cd-01", "2026-11-20");
    startPlan(db, "cd", {});
    updatePracticePlan(db, "cd", { status: "approved" });
    id = mapSkill(f, "cd", "cd-01", "Trace a lookup by hand");
    const attempt = passLookup(f, id);
    const waiting = lookupItem(f, id);
    const ladder = fullLadder(db, id);
    await addSystemDesign(f);
    addSubject(db, "ix");
    const reuse = concept("hash-tables", "Lookup", { existingNote: "cd-01", depth: "Apply" });
    insertConcept(db, { ...reuse, subject: "ix", noteId: "cd-01", section: "Indexes", position: 4, status: "existing", entry: reuse }, f.now.value);
    holdSkill(db, id, courseConcepts(db, "ix")[0]!, 2);
    addSubject(db, "zz");
    insertConcept(db, { ...reuse, subject: "zz", noteId: "cd-01", section: "Keys", position: 5, status: "dropped", entry: reuse }, f.now.value);
    holdSkill(db, id, { subject: "zz", key: reuse.key, section: "Keys", position: 5 }, 1);

    f.librarian.approve("sd");
    assert.deepEqual(added, []);
    assert.equal(entryByKey(db, "cd", "hash-tables"), null);
    await f.librarian.idle();
    await practice.idle();

    assert.deepEqual(added.sort(), ["cd", "ix", "sd"]);
    const trim = f.model.seen.find((s) => s.prompt.startsWith("Trim the note cd-01"))!;
    assert.ok(trim.prompt.includes(`${id}: Trace a lookup by hand — Coding, IX`));
    const moved = entryByKey(db, "cd", "hash-tables")!;
    assert.deepEqual([moved.id, moved.noteId, moved.section, moved.position, moved.target, moved.phase, moved.rung], [id, "lib-01", "Basics", 0, 3, "climbing", 2]);
    const other = entryByKey(db, "ix", "hash-tables-2")!;
    assert.deepEqual([other.id, other.section, other.position, other.target], [id, "Indexes", 4, 2]);
    assert.equal(entryByKey(db, "ix", "hash-tables"), null);
    const dropped = entryByKey(db, "zz", reuse.key)!;
    assert.deepEqual([dropped.id, dropped.section, dropped.position, dropped.target, dropped.active], [id, "Keys", 5, 1, false]);
    assert.deepEqual(fullLadder(db, id), ladder);
    assert.deepEqual(attemptsOf(db, id).map((a) => a.id), [attempt]);
    assert.equal(itemById(db, waiting)?.state, "withdrawn");
    const fresh = entryByKey(db, "cd", "hash-map")!;
    assert.notEqual(fresh.id, id);
    assert.deepEqual([fresh.noteId, fresh.position, fresh.task, fullLadder(db, fresh.id).length], ["cd-01", 1, "Write a lookup in Python", 2]);
    assert.equal(ladders.seen.length, 1);
    const events = db.prepare("SELECT data FROM events WHERE kind = 'note_split_trimmed'").all();
    assert.deepEqual(events.map((e) => JSON.parse(String(e.data)).moved), [[id]]);
  } finally {
    practice.stop();
    f.dispose();
  }
});

test("a second split in the same section gets its ladder even if the first ladder call is running", async () => {
  const f = await codingWritten({ plan: applyMapPlan });
  const { db } = f.study;
  const calls: string[] = [];
  const query = fakeQuery(async (ctx) => {
    const key = calls.length === 0 ? "hash-map" : "buckets";
    calls.push(key);
    if (key === "hash-map") {
      setConceptState(db, "sd", "buckets", { status: "done" }, f.now.value);
      practice.conceptsAdded("cd");
    }
    await ctx.callTool(goodStep2([key], { [key]: { recipe: recipe(), task: `Trace ${key}` } }));
    return [resultOk()];
  });
  const practice = new PracticePlanner({ db, call: { query, tempRoot: f.study.dir } });
  try {
    startPlan(db, "cd", {});
    updatePracticePlan(db, "cd", { status: "approved" });
    addSubject(db, "sd");
    const split = concept("buckets", "Buckets", { splitFrom: "cd-01", depth: "Apply" });
    const row = { ...split, noteId: "lib-01", position: 1, section: "Basics" };
    insertConcept(db, { ...row, subject: "sd", entry: split, status: "writing" }, f.now.value);
    insertConcept(db, { ...row, subject: "cd", entry: { ...split, splitFrom: null, existingNote: "lib-01" }, status: "existing" }, f.now.value);
    practice.conceptsAdded("cd");
    await practice.idle();
    assert.deepEqual(calls, ["hash-map", "buckets"]);
    for (const key of calls) assert.equal(fullLadder(db, entryByKey(db, "cd", key)!.id).length, 2);
  } finally {
    practice.stop();
    f.dispose();
  }
});

for (const sameTask of [true, false]) {
  test(`a split joins ${sameTask ? "matching tasks on a move" : "two names for the same work"} and keeps the skill with more attempts`, async () => {
    let older: number;
    let general: number;
    const plan = splitPlan();
    plan.sections[0]!.concepts[0]!.depth = "Apply";
    const f = await codingWritten({
      plan: (code) => code === "sd" ? plan : applyMapPlan(),
      trim: () => trimWith([sameTask ? { id: older, action: "move" } : { id: older, action: "join", generalId: general }]),
    });
    const { db } = f.study;
    try {
      older = mapSkill(f, "cd", "cd-01", "Trace a lookup");
      const first = passLookup(f, older);
      await addSystemDesign(f);
      f.librarian.approve("sd");
      const task = sameTask ? "Trace a LOOKUP" : "Follow a key by hand";
      general = mapSkill(f, "sd", "lib-01", task);
      holdSkill(db, general, courseConcepts(db, "sd")[0]!, 2);
      if (sameTask) {
        // Both concepts can already have a target for the same work in this course.
        const [shared, local] = courseConcepts(db, "cd");
        holdSkill(db, older, local!, 2);
        holdSkill(db, general, shared!, 3);
      }
      const second = passLookup(f, general);
      const [keep, lose, attemptId] = sameTask ? [older, general, second] as const : [general, older, first] as const;
      const third = passLookup(f, keep);
      const before = entryById(db, keep)!;
      const waiting = lookupItem(f, older);
      const findingId = insertWeak(db, { entryId: lose, attemptId, rung: 1, why: "Check the key." });
      const conversation = insertConversation(db, { entryId: lose, attemptId, findingId, label: "find" });
      const regrade = insertRegrade(db, { attemptId, outcome: "kept", argument: "Check the order.", reason: "The order holds." });
      saveLadderProblem(db, "cd", "Trace a key", "https://maps.example/lookup");
      const problem = Number(db.prepare("SELECT id FROM practice_bank").get()!.id);
      linkProblem(db, problem, "cd", { needs: ["hash-map"] }, null);
      linkProblem(db, problem, "sd", { needs: [], practises: ["hash-tables"], otherWays: [], beyond: null }, null);
      const topics = [{ entry: older, good: 1, strong: 2, amazing: 3 }, { entry: general, good: 2, strong: 2, amazing: 2 }];
      db.prepare("INSERT INTO practice_schedules (goal_id, state, plan, made_at) VALUES (1, 'ready', ?, 'x')").run(JSON.stringify({ topics }));

      await f.librarian.idle();
      const prompt = f.model.seen.find((s) => s.prompt.startsWith("Trim the note cd-01"))!.prompt;
      assert.ok(prompt.includes(`${general}: ${task}`));
      const survivor = entryById(db, keep)!;
      assert.equal(entryById(db, lose), null);
      assert.deepEqual([survivor.noteId, survivor.task, survivor.rung, survivor.memory], ["lib-01", before.task, before.rung, before.memory]);
      const cd = entryByKey(db, "cd", "hash-tables")!;
      const sd = entryByKey(db, "sd", "hash-tables")!;
      assert.deepEqual([cd.id, cd.target, sd.id, sd.target], [keep, 3, keep, 2]);
      assert.deepEqual(attemptsOf(db, keep).map((a) => a.id), [first, second, third]);
      assert.equal(itemById(db, waiting)?.state, "withdrawn");
      assert.equal(weakById(db, findingId)?.entryId, keep);
      assert.deepEqual(conversationsOfEntry(db, keep).map((c) => c.id), [conversation.id]);
      assert.deepEqual(regradesOfEntry(db, keep).map((r) => r.id), [regrade]);
      assert.deepEqual(db.prepare("SELECT entry_id FROM practice_problem_skills").all().map((r) => r.entry_id), [keep]);
      assert.deepEqual(db.prepare("SELECT * FROM practice_problem_notes").all().map((n) => [n.note_id, n.needed, n.practised, n.other_way]),
        [["lib-01", 1, 1, 0]]);
      assert.deepEqual(JSON.parse(String(db.prepare("SELECT plan FROM practice_schedules").get()?.plan)).topics,
        [{ entry: keep, good: 2, strong: 2, amazing: 3, lessonMinutes: null }]);
      assert.deepEqual(JSON.parse(String(db.prepare("SELECT data FROM events WHERE kind = 'note_split_trimmed'").get()?.data)).joined, [{ from: lose, to: keep }]);
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    } finally {
      f.dispose();
    }
  });
}

test("a trim refuses missing, repeated and foreign skill ids in the call and Practice hears only after a successful retry", async () => {
  let answer: unknown[] = [];
  const added: string[] = [];
  const f = await codingWritten({
    plan: (code) => code === "sd" ? splitPlan() : applyMapPlan(),
    trim: () => trimWith(answer),
  }, { onConceptsAdded: (code) => added.push(code) });
  const { db } = f.study;
  const practice = new PracticePlanner({ db, autoLadders: () => false, call: { query: f.model, tempRoot: f.study.dir } });
  try {
    startPlan(db, "cd", {});
    updatePracticePlan(db, "cd", { status: "approved" });
    const id = mapSkill(f, "cd", "cd-01", "Trace a lookup");
    const move = { id, action: "move" };
    await addSystemDesign(f);
    f.librarian.approve("sd");
    for (const [problem, next] of [
      [/Give a decision for skill/, [move, move]],
      [/repeated/, [move, { id: 123, action: "stay" }]],
      [/Skill 123 .*not on the older note/, [{ id, action: "join", generalId: id }]],
      [/only join a skill on the general note/, [move]],
    ] as const) {
      await f.librarian.idle();
      const call = db.prepare("SELECT outcome, attempts, error FROM model_calls WHERE job = 'note_writer' ORDER BY id DESC").get()!;
      assert.deepEqual([call.outcome, call.attempts], ["refused_shape", 2]);
      assert.match(String(call.error), problem);
      assert.deepEqual(added, []);
      assert.deepEqual(f.notes.read("cd-01")?.prerequisites, []);
      assert.equal(entryByKey(db, "cd", "hash-map")?.noteId, "cd-01");
      // A different addition can also make Practice scan the course while this split waits.
      practice.conceptsAdded("cd");
      assert.equal(entryByKey(db, "cd", "hash-tables"), null);
      answer = [...next];
      f.librarian.retryNote("sd", "hash-tables");
    }
    await f.librarian.idle();
    assert.deepEqual(added.sort(), ["cd", "sd"]);
    assert.equal(entryByKey(db, "cd", "hash-tables")?.id, id);
    assert.equal(f.calls.filter((c) => c === "write:lib-01").length, 1);
  } finally {
    practice.stop();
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
    const lessons = new LessonService({ db: f.study.db, studyDir: f.study.dir, notes: f.notes, tempRoot: f.study.dir, query: f.model });
    assert.ok(lessons.list().entries.some((e) => e.id === "lib-01"), "the finished split is ready to learn");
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

test("a saved plan ignores a split untick and keeps the learner's depth and links", async () => {
  const f = await codingWritten({ plan: (subject) => (subject === "sd" ? splitPlan() : planFor()) });
  try {
    await addSystemDesign(f);
    const edits = { depth: { "hash-tables": "Apply" }, unsplit: ["hash-tables"] };
    f.study.db.prepare("UPDATE course_plans SET edits = ? WHERE subject_code = 'sd'").run(JSON.stringify(edits));
    assert.equal(sdView(f).counts?.newNotes, 2);
    assert.equal(sdView(f).sections[0]?.concepts[0]?.depth, "Apply");
    f.calls.length = 0;
    f.librarian.approve("sd");
    await f.librarian.idle();
    const general = conceptRows(f.study.db, "sd")[0]!;
    assert.deepEqual([general.noteId, general.entry.splitFrom, general.depth], ["lib-01", "cd-01", "Apply"]);
    assert.deepEqual(f.calls.filter((c) => /^(write|trim):/.test(c)), ["write:lib-01", "trim:cd-01", "write:sd-01"]);
    assert.deepEqual(f.notes.read("sd-01")?.prerequisites, ["lib-01"]);
  } finally {
    f.dispose();
  }
});

test("a failed trim leaves the general note written but unstarted until Try again completes the trim", async () => {
  const starts: string[] = [];
  const f = await codingWritten(
    { plan: (subject) => (subject === "sd" ? splitPlan() : planFor()), trim: (_id, n) => (n <= 2 ? "error" : undefined) },
    { onConceptsStarted: (ids) => starts.push(...ids) },
  );
  try {
    startConcept(f.study.db, "cd-01", "2026-11-20");
    await addSystemDesign(f);
    f.calls.length = 0;
    f.librarian.approve("sd");
    await f.librarian.idle();
    const status = () => conceptRows(f.study.db, "sd").find((r) => r.noteId === "lib-01")?.status;
    assert.equal(status(), "failed");
    assert.ok(f.notes.read("lib-01"));
    assert.deepEqual(f.notes.read("cd-01")?.prerequisites, []);
    assert.equal(startedNoteIds(f.study.db).has("lib-01"), false);
    assert.deepEqual(starts, []);
    const lessons = new LessonService({ db: f.study.db, studyDir: f.study.dir, notes: f.notes, tempRoot: f.study.dir, query: f.model });
    // Learn offers no lesson while the trim is unfinished: the note shows only as the next lesson's prerequisite, with Try again.
    const general = lessons.list().entries.filter((e) => e.id === "lib-01");
    assert.deepEqual(general.map((e) => e.noteToWrite), [{ subject: "sd", key: "hash-tables", status: "failed" }]);
    f.now.value = new Date("2026-11-26T20:00:00.000Z");
    f.librarian.retryNote("sd", "hash-tables");
    await f.librarian.idle();
    assert.equal(status(), "done");
    assert.deepEqual(f.calls.filter((c) => /^(write|trim):/.test(c)), ["write:lib-01", "trim:cd-01", "trim:cd-01", "trim:cd-01", "write:sd-01"]);
    assert.deepEqual(f.notes.read("cd-01")?.prerequisites, ["lib-01"]);
    assert.deepEqual(starts, ["lib-01"]);
    assert.equal(f.study.db.prepare("SELECT study_day FROM concept_starts WHERE note_id = 'lib-01'").get()?.["study_day"], studyDayOf(f.now.value));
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

    setPriority(s.db, "sd", "off");
    const active = schedulesOf(loadScheduleContext(s.db, "2026-12-01")).get("cd-01");
    assert.deepEqual([active?.target, active?.subject, active?.depth], [0.85, "cd", "Recognize"]);
    setPriority(s.db, "cd", "off");
    assert.equal(schedulesOf(loadScheduleContext(s.db, "2026-12-01")).size, 0);
    setPriority(s.db, "cd", "medium");
    setPriority(s.db, "sd", "high");

    s.db.prepare("UPDATE plan_concepts SET status = 'dropped' WHERE subject_code = 'sd'").run();
    const alone = schedulesOf(loadScheduleContext(s.db, "2026-12-01")).get("cd-01");
    assert.deepEqual([alone?.target, alone?.subject, alone?.depth], [0.85, "cd", "Recognize"]);

    // A note every course gives only Reference is not scheduled; Reference in one course and more in another is.
    s.db.prepare("UPDATE plan_concepts SET status = 'existing', depth = 'Reference' WHERE subject_code = 'sd'").run();
    s.db.prepare("UPDATE plan_concepts SET depth = 'Reference' WHERE subject_code = 'cd'").run();
    assert.equal(schedulesOf(loadScheduleContext(s.db, "2026-12-01")).has("cd-01"), false);
    s.db.prepare("UPDATE plan_concepts SET depth = 'Understand' WHERE subject_code = 'sd'").run();
    assert.equal(schedulesOf(loadScheduleContext(s.db, "2026-12-01")).get("cd-01")?.depth, "Understand");
    setPriority(s.db, "sd", "off");
    assert.equal(schedulesOf(loadScheduleContext(s.db, "2026-12-01")).size, 0);
    assert.deepEqual(goalProgress(s.db, "2026-12-01"), []);
  } finally {
    s.dispose();
  }
});

test("dropping a note in every course leaves its history and never schedules it through its prefix", () => {
  const s = tempStudy();
  try {
    const db = s.db;
    addSubject(db, "cd");
    addSubject(db, "sd");
    startConcept(db, "cd-01", "2026-11-20", { subject: "cd", position: 0 });
    ask(db, "cd-01", "2026-11-23", "pass");
    db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES ('sd', 'sky', 'cd-01', 1, 'Sky', 'Apply', 'r', '{}', 'existing', 'x')").run();
    startConcept(db, "cd-02", "2026-11-20");
    const before = loadScheduleContext(db, "2026-12-01");
    assert.equal(schedulesOf(before).has("cd-01"), true);
    db.prepare("UPDATE plan_concepts SET status = 'dropped' WHERE note_id = 'cd-01'").run();
    const after = loadScheduleContext(db, "2026-12-01");
    assert.deepEqual([...schedulesOf(after).keys()], ["cd-02"], "only a note without plan rows uses the fallback");
    assert.equal(after.histories.get("cd-01")?.answers.length, 1);
    assert.deepEqual(loadConceptInfos(db, "cd-01").get("cd-01")?.subjects, []);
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
    setPriority(f.study.db, "sd", "off");
    const active = gatherWriterInput({ db: f.study.db, studyDir: f.study.dir, notes: f.notes, learner: () => ({ aboutMe: "", goal: "" }) }, "cd-01");
    assert.equal(active?.depth, "Understand");
    assert.deepEqual(active?.lenses?.map((l) => l.subject), ["cd"]);
    assert.deepEqual(input?.lenses?.map((l) => [l.course, l.depth, l.whyHere]), [["Coding", "Understand", "You need it for this course."], ["System design", "Apply", "You need it to design a cache."]]);
    const text = reviewWriterPrompt(input as NonNullable<typeof input>);
    assert.match(text, /THE COURSES THAT HOLD THIS CONCEPT/);
    assert.match(text, /- System design: depth Apply\. The course uses it\. Why it matters there: You need it to design a cache\./);
    assert.ok(lessonPrompt !== undefined);
  } finally {
    f.dispose();
  }
});

test("an older split inherits each holder's section from the first plan or later material, and plans and lenses without needs still load", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version <= 59));
  try {
    for (const code of ["cd", "ix", "sd"]) addSubject(db, code);
    const base = concept("maps", "Hash map");
    const reused = concept("lookup", "Lookup", { existingNote: "cd-01", passages: [] });
    const split = concept("tables", "Hash tables", { splitFrom: "cd-01", passages: [] });
    const lens = concept("tables-2", "Hash tables", { existingNote: "lib-01", passages: [], whyHere: undefined });
    for (const c of [base, reused, split, lens]) delete c.needs;
    const plan = db.prepare("INSERT INTO course_plans (subject_code, status, plan) VALUES (?, 'approved', ?)");
    plan.run("cd", JSON.stringify(planOf([base], "Collections")));
    plan.run("ix", JSON.stringify(planOf([concept("record", "A record")], "Records")));
    plan.run("sd", JSON.stringify(planOf([split], "Caching")));
    db.prepare("INSERT INTO course_more (subject_code, status, pages, plan) VALUES ('ix', 'approved', '[]', ?)").run(JSON.stringify(planOf([reused], "Indexes")));
    const add = (subject: string, entry: PlanConcept, note: string, position: number) =>
      db.prepare("INSERT INTO plan_concepts (subject_code, key, note_id, position, title, depth, depth_reason, entry, status, updated_at) VALUES (?, ?, ?, ?, ?, 'Understand', 'r', ?, ?, 'x')")
        .run(subject, entry.key, note, position, entry.title, JSON.stringify(entry), entry.existingNote === null ? "done" : "existing");
    add("cd", base, "cd-01", 1);
    add("ix", reused, "cd-01", 1);
    add("sd", split, "lib-01", 0);
    add("cd", lens, "lib-01", 0);
    add("ix", lens, "lib-01", 0);
    migrate(db, MIGRATIONS);
    assert.equal(planRow(db, "cd")?.plan?.sections[0]?.concepts[0]?.idea, base.idea);
    assert.deepEqual(lensesOf(db, "lib-01").map((l) => [l.subject, l.needs]), [["cd", null], ["ix", null], ["sd", null]]);
    assert.deepEqual(conceptRows(db, "ix").map((r) => [r.key, r.section]), [["tables-2", "Indexes"], ["lookup", "Indexes"]]);
    assert.deepEqual(notePlacements(db)["lib-01"]?.map((p) => [p.course, p.section]), [["cd", "Collections"], ["ix", "Indexes"], ["sd", "Caching"]]);
  } finally {
    db.close();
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

  } finally {
    await r.close();
  }
});

test("no subject may take the code lib, which general notes use", () => {
  assert.notEqual(subjectCodeFor("Library science", []), "lib");
  assert.match(subjectProblem({ code: "lib", name: "Library", mode: "taught" }, { codes: new Set(), names: new Set() }) ?? "", /kept for notes that belong to no one course/);
});

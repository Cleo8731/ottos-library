// Confirmation compares the proposal with the Library the call actually saw, even when two planners overlap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDbFile, migrate } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { addSubject } from "../src/core/learner.ts";
import { libraryChange } from "../src/core/librarian/compare.ts";
import { libraryIndex } from "../src/core/librarian/library-index.ts";
import { planProblems, proposalProblems } from "../src/core/librarian/plan.ts";
import { conceptRows, insertMore, openMore, planRow, startedNoteIds, updateMore, updatePlan } from "../src/core/librarian/state.ts";
import { studiedConceptKeys } from "../src/core/librarian/studied.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import type { CoursePlan, PlanConcept } from "../src/shared/courses.ts";
import { firstRun, fixture, planFor, type Fixture } from "./helpers/librarian-fixture.ts";
import { addSubject as insertSubject, startConcept } from "./helpers/review-fixture.ts";

const options = { planSize: { min: 1, max: 100 }, concurrency: 0 };

function idea(key: string, title: string, extra: Partial<PlanConcept> = {}): PlanConcept {
  return { ...planFor().sections[0]!.concepts[0]!, key, title, terms: [title], ...extra };
}

function plan(...concepts: PlanConcept[]): CoursePlan {
  return { ...planFor(), sections: [{ title: "Basics", concepts }], forwardLinks: [] };
}

const reuse = (key: string, title: string, id: string) => idea(key, title, { existingNote: id, needs: `What ${title} needs from the note.`, passages: [] });
const view = (f: Fixture, code = "sd") => coursesView(f.study.db, f.sources, f.notes).subjects.find((c) => c.code === code)!;
const addCourse = (f: Fixture) => addSubject(f.study.db, { code: "sd", name: "Garden paths", mode: "taught" }, undefined, () => f.now.value);
function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { open, wait };
}

test("both planners can run together and an unrelated new course leaves confirmation open", async () => {
  const entered = [gate(), gate()];
  const release = gate();
  const f = await fixture({
    beforePlan: (subject) => {
      entered[subject === "cd" ? 0 : 1]!.open();
      return release.wait;
    },
    plan: (subject) => subject === "cd" ? plan(idea("wind", "Air currents")) : plan(idea("sun", "Solar heat")),
  }, options);
  try {
    firstRun(f);
    f.librarian.start();
    await Promise.all(entered.map((g) => g.wait));
    for (const subject of ["cd", "sd"]) assert.deepEqual(planRow(f.study.db, subject)?.libraryIds, []);
    release.open();
    await f.librarian.idle();
    f.librarian.approve("cd");
    assert.deepEqual(view(f).libraryChange, { courses: ["Coding"], matches: [] });
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db).map((c) => c.noteId), ["cd-01", "sd-01"]);
  } finally {
    release.open();
    f.dispose();
  }
});

test("a yes while the second call is in flight holds the matching plan, then comparing carries edits by key into a reuse-only course", async () => {
  const entered = gate();
  const release = gate();
  const ready = gate();
  const extra = idea("extra", "Sorting records");
  const proposed = plan(idea("fast", "Mergesort"), idea("first", "Heap"), extra);
  let instruction = "";
  let fail = true;
  const f = await fixture({
    beforePlan: async (subject) => {
      if (subject !== "sd") return;
      entered.open();
      await release.wait;
    },
    plan: (s) => s === "cd" ? plan(idea("merge", "Merge sort"), idea("tree", "Trees", { terms: ["Tree", "Heaps"] })) : proposed,
    refine: (_s, _n, prompt) => {
      instruction = prompt;
      if (fail) return "error";
      return {
        summary: "The shared concepts retain both placements.",
        sections: [{ title: "Renamed", concepts: [reuse("fast", "Merge sort", "cd-01"), reuse("first", "Heap", "cd-02"), extra] }],
        forwardLinks: [], putBack: ["extra"], newReferences: [], whatChanged: "Both shared notes are now in the course.",
      };
    },
  }, { ...options, onPlanReady: (s) => { if (s === "cd") ready.open(); } });
  try {
    firstRun(f);
    f.librarian.start();
    await Promise.all([entered.wait, ready.wait]);
    f.librarian.approve("cd");
    release.open();
    await f.librarian.idle();
    assert.deepEqual(view(f).libraryChange?.matches.map((m) => [m.concept, m.note, m.course]), [["Mergesort", "Merge sort", "Coding"], ["Heap", "Trees", "Coding"]]);
    f.librarian.setDepth("sd", "fast", "Apply");
    f.librarian.setDropped("sd", "extra", true);
    f.librarian.setStudiedTicked("sd", "Basics", true);
    f.librarian.setConceptStudiedTicked("sd", "first", false);
    const before = planRow(f.study.db, "sd");
    assert.throws(() => f.librarian.approve("sd"), /compare again.*Mergesort.*Merge sort.*Coding.*Heap.*Trees/);
    assert.deepEqual(planRow(f.study.db, "sd"), before);
    assert.deepEqual(f.librarian.comparePlan("sd", "course"), { ok: true });
    await f.librarian.idle();
    assert.equal(view(f).refine.stage, "failed");
    assert.deepEqual(planRow(f.study.db, "sd"), before);
    fail = false;
    f.librarian.retryRefine("sd", "course");
    await f.librarian.idle();
    assert.match(instruction, /Reuse the note, specialise it, or split it.*different idea.*same name/);
    assert.match(instruction, /Mergesort.*cd-01.*Merge sort.*Coding/);
    const after = view(f);
    assert.equal(after.libraryChange, null);
    assert.deepEqual(planRow(f.study.db, "sd")?.libraryIds, ["cd-01", "cd-02"]);
    assert.deepEqual(after.sections[0]?.concepts.map((c) => [c.key, c.kept, c.depth, c.studied]), [
      ["fast", true, "Apply", true], ["first", true, "Understand", false], ["extra", false, "Understand", true],
    ]);
    assert.deepEqual(after.counts, { concepts: 2, newNotes: 0, lessons: 1, deeper: 0 });
    assert.deepEqual(after.atYes, { total: 0, studied: 0 });
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => [r.noteId, r.status]), [["cd-01", "existing"], ["cd-02", "existing"]]);
    assert.deepEqual([...studiedConceptKeys(f.study.db, "sd")], ["fast"]);
    assert.equal(startedNoteIds(f.study.db).size, 0, "a tick on an unwritten reuse waits for its writer");
  } finally {
    release.open();
    f.dispose();
  }
});

test("the planner checks two keys for one note, reuse alongside a split, matching names and every kind of dependency together", async () => {
  const f = await fixture();
  try {
    const ctx = { subject: "sd", sources: f.sources, size: options.planSize, existing: new Map([["cd-01", "Queues"]]) };
    const a = reuse("a", "Joining", "cd-01");
    const b = reuse("b", "Leaving", "cd-01");
    const problems = (...concepts: PlanConcept[]) => planProblems(plan(...concepts), ctx, true).join(" ");
    assert.match(problems(a, b), /Joining.*Leaving.*reuse.*cd-01/);
    assert.equal(problems(a, idea("waiting", "Queues", { prerequisites: ["a"] })), "", "a local key can name a reused note");
    assert.match(problems(idea("split", "Order", { splitFrom: "cd-01" }), b), /Leaving.*reuses.*Order.*splits/);
    const x = idea("join", "Merge-sort");
    const y = idea("sort", "Two lists", { terms: ["Merge sorts"] });
    assert.match(problems(x, y), /Merge-sort.*Two lists.*main term/);
    assert.equal(problems(x, { ...y, kindOf: x.key }), "");
    assert.equal(problems({ ...x, prerequisites: [y.key] }, y), "");
    const trees = idea("trees", "Trees", { prerequisites: ["heaps"] });
    const heaps = idea("heaps", "Heaps", { kindOf: "trees" });
    assert.match(problems(trees, heaps), /Trees → Heaps → Trees/);
    const linked = plan(trees, { ...heaps, kindOf: null });
    linked.forwardLinks = [{ earlier: "trees", later: "heaps", detail: "Use the same diagram." }];
    assert.match(planProblems(linked, ctx, true).join(" "), /Trees → Heaps → Trees/);
    assert.match(proposalProblems([{ ...a, kindOf: "trees" }, { ...trees, prerequisites: ["cd-01"] }], []).join(" "), /loop/);
  } finally {
    f.dispose();
  }
});

test("unknown snapshots compare every term on both sides, including the general note in a split", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 60));
  try {
    insertSubject(db, "sd");
    db.prepare("INSERT INTO course_plans (subject_code, status) VALUES ('sd', 'ready')").run();
    const id = insertMore(db, "sd", []);
    migrate(db, MIGRATIONS);
    assert.equal(planRow(db, "sd")?.libraryIds, null);
    assert.equal(openMore(db, "sd")?.libraryIds, null);
    updateMore(db, id, { libraryIds: ["cd-01"] });
    assert.deepEqual(openMore(db, "sd")?.libraryIds, ["cd-01"]);
    const matches = libraryChange(db, [{ id: "cd-01", title: "Crystals", terms: ["system", "Star shapes"] }], null, [
      reuse("known", "Crystals", "cd-01"),
      idea("new", "Symmetry", { terms: ["Symmetry", "STAR-shape!"] }),
      idea("general", "Crystal", { splitFrom: "cd-02" }),
    ]);
    assert.deepEqual(matches?.matches.map((m) => m.key), ["new", "general"]);
  } finally {
    db.close();
  }
});

test("Plan again takes a fresh index and a failed transaction leaves the whole proposal editable", async () => {
  const f = await fixture({
    plan: (s, n) => s === "cd" || n === 1 ? plan(idea("mist", "Mist")) : plan(reuse("mist", "Mist", "cd-01"), idea("fog", "Fog")),
  }, options);
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.equal(view(f).libraryChange?.matches.length, 1);
    f.librarian.planAgain("sd");
    await f.librarian.idle();
    assert.deepEqual(planRow(f.study.db, "sd")?.libraryIds, ["cd-01"]);
    assert.equal(view(f).libraryChange, null);
    f.librarian.setDepth("sd", "fog", "Apply");
    f.librarian.setStudiedTicked("sd", "Basics", true);
    const db = f.study.db;
    const before = planRow(db, "sd");
    db.exec("CREATE TEMP TRIGGER refuse_mark BEFORE INSERT ON studied_sections BEGIN SELECT RAISE(ABORT, 'This mark cannot be saved.'); END");
    assert.throws(() => f.librarian.approve("sd"), /This mark cannot be saved/);
    assert.deepEqual(planRow(db, "sd"), before);
    assert.deepEqual(conceptRows(db, "sd"), []);
    db.exec("DROP TRIGGER refuse_mark");
    f.librarian.setSectionDropped("sd", "Basics", true);
    assert.equal(view(f).counts?.concepts, 0, "the section drop includes reused concepts");
    f.librarian.setSectionDropped("sd", "Basics", false);
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(conceptRows(db, "sd").length, 2);
  } finally {
    f.dispose();
  }
});

test("the yes checks only the effective plan and refuses an invalid proposal with its names and edits intact", async () => {
  const f = await fixture({}, options);
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    const db = f.study.db;
    const shared = reuse("same", "Maps", "cd-01");
    const other = reuse("again", "Lookup", "cd-01");
    const split = idea("general", "General maps", { splitFrom: "cd-01" });
    const addition = { ...idea("add", "Hash-map"), reason: "A missing prerequisite." };
    updatePlan(db, "sd", { plan: { ...plan(shared, other, split), additions: [addition] } });
    f.librarian.setSplit("sd", "general", false);
    assert.equal(view(f).libraryChange?.matches.length, 0);
    const before = planRow(db, "sd");
    assert.throws(() => f.librarian.approve("sd"), /Maps.*Lookup/);
    assert.deepEqual(planRow(db, "sd"), before);
    assert.deepEqual(conceptRows(db, "sd"), []);
    f.librarian.setDropped("sd", "again", true);
    f.librarian.setSplit("sd", "general", true);
    assert.throws(() => f.librarian.approve("sd"), /Maps.*General maps/);
    // Unticked, the split reuses the older note, which "Maps" already reuses.
    f.librarian.setSplit("sd", "general", false);
    assert.throws(() => f.librarian.approve("sd"), /Maps.*General maps.*same note/);
    f.librarian.setDropped("sd", "general", true);
    f.librarian.setAdded("sd", "add", true);
    assert.deepEqual(view(f).libraryChange?.matches.map((m) => m.key), ["add"]);
    assert.throws(() => f.librarian.approve("sd"), /Hash-map.*Hash map/);
    f.librarian.setAdded("sd", "add", false);
    assert.deepEqual(view(f).counts, { concepts: 1, newNotes: 0, lessons: 1, deeper: 0 });
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(conceptRows(db, "sd").length, 1);
  } finally {
    f.dispose();
  }
});

test("a later reuse-only plan compares again after another approval and applies only its own study choices", async () => {
  const later = { summary: "More ideas for the same chapter.", sections: [{ title: "Basics", concepts: [idea("cloud", "Storm clouds")] }] };
  const f = await fixture({
    plan: (s) => s === "cd" ? plan(idea("water", "Water"), idea("rain", "Rain")) : plan(idea("skies", "Storm cloud"), idea("ice", "Ice")),
    more: () => later,
    refine: () => ({
      summary: later.summary, whatChanged: "The two topics use the notes already in your Library.", putBack: [], newReferences: [], forwardLinks: [],
      sections: [{ title: "Basics", concepts: [reuse("cloud", "Storm clouds", "sd-01"), reuse("frost", "Frost", "sd-02")] }],
    }),
  });
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    const db = f.study.db;
    f.librarian.setStudiedTicked("cd", "Basics", true);
    f.librarian.setConceptStudiedTicked("cd", "rain", false);
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.librarian.refine("cd", "course", "Extend the first section.");
    await f.librarian.idle();
    assert.deepEqual(openMore(db, "cd")?.libraryIds, ["cd-01", "cd-02"]);
    f.librarian.setStudiedTicked("cd", "Basics", false, "more");
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(view(f, "cd").more?.libraryChange?.matches[0]?.note, "Storm cloud");
    assert.throws(() => f.librarian.approve("cd", "more"), /Storm clouds.*Storm cloud/);
    assert.deepEqual(f.librarian.comparePlan("cd", "more"), { ok: true });
    await f.librarian.idle();
    assert.deepEqual(openMore(db, "cd")?.libraryIds, ["cd-01", "cd-02", "sd-01", "sd-02"]);
    f.librarian.setConceptStudiedTicked("cd", "frost", true, "more");
    const more = view(f, "cd").more!;
    assert.deepEqual(more.sections[0]?.concepts.map((c) => c.studied), [false, true]);
    assert.deepEqual(more.counts, { concepts: 2, newNotes: 0, lessons: 1, deeper: 0 });
    assert.deepEqual(more.atYes, { total: 0, studied: 0 });
    f.calls.length = 0;
    f.librarian.approve("cd", "more");
    await f.librarian.idle();
    assert.deepEqual(f.calls, []);
    assert.deepEqual([...studiedConceptKeys(db, "cd")], ["water", "frost"]);
    assert.deepEqual([...startedNoteIds(db)].sort(), ["cd-01", "sd-02"]);
  } finally {
    f.dispose();
  }
});

test("the writer releases a distant reuse and a named dependency only when the course reaches them, and a tick immediately", async () => {
  const many = (count: number, topic: string) => Array.from({ length: count }, (_, i) => idea(`c${i + 1}`, `${topic} ${i + 1}`));
  const f = await fixture({
    plan: (s) => s === "cd" ? plan(...many(14, "Flower")) : plan(
      ...many(10, "Garden"), reuse("shared", "Planting", "cd-12"),
      idea("sow", "Sowing", { kindOf: "cd-13" }), reuse("early", "Known", "cd-14"),
    ),
  }, options);
  try {
    const db = f.study.db;
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    addCourse(f);
    f.librarian.kick();
    await f.librarian.idle();
    assert.equal(view(f).sections[0]!.concepts[10]?.unwritten, true);
    f.librarian.setConceptStudiedTicked("sd", "early", true);
    const predicted = view(f);
    assert.deepEqual(predicted.counts, { concepts: 13, newNotes: 11, lessons: 12, deeper: 0 });
    assert.deepEqual(predicted.atYes, { total: 11, studied: 1 });
    const queued = () => conceptRows(db).filter((r) => r.status === "queued").length;
    const before = queued();
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(queued() - before, predicted.atYes?.total);
    assert.equal(conceptRows(db, "sd").length, predicted.counts?.concepts);
    const last = () => conceptRows(db, "cd").slice(10).map((r) => r.status);
    assert.deepEqual(last(), ["shell", "shell", "shell", "queued"]);
    startConcept(db, "sd-01", "2026-01-02");
    f.librarian.kick();
    await f.librarian.idle();
    assert.deepEqual(last(), ["shell", "queued", "shell", "queued"]);
    startConcept(db, "sd-02", "2026-01-03");
    f.librarian.kick();
    await f.librarian.idle();
    assert.deepEqual(last(), ["shell", "queued", "queued", "queued"]);
  } finally {
    f.dispose();
  }
});

test("dropping the failed shared writer transfers the material, preserves the other course's depth and allows a real retry", async () => {
  const original = idea("cloud", "Rain clouds", { terms: ["Cloud", "Droplets"] });
  const f = await fixture({
    plan: (s) => s === "cd" ? plan(original) : plan(reuse("mist", "Cloud cover", "cd-01")),
    note: (_id, n) => n === 1 ? "declined" : undefined,
  });
  try {
    const db = f.study.db;
    firstRun(f, { cd: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    addCourse(f);
    f.librarian.kick();
    await f.librarian.idle();
    f.librarian.setDepth("sd", "mist", "Apply");
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(view(f).queue[0]?.sharedStatus, "failed");
    assert.equal(view(f).queue[0]?.problem, view(f, "cd").queue[0]?.problem);
    f.librarian.dropNote("cd", "cloud");
    await f.librarian.idle();
    const writer = conceptRows(db, "sd")[0]!;
    assert.equal(conceptRows(db, "cd")[0]?.status, "dropped");
    assert.deepEqual([writer.status, writer.key, writer.depth, writer.entry.existingNote], ["failed", "mist", "Apply", null]);
    assert.equal(writer.entry.idea, original.idea);
    assert.deepEqual(writer.entry.passages, original.passages);
    assert.ok(writer.entry.terms.includes("Droplets"));
    assert.equal(libraryIndex(db, f.notes)[0]?.written, false);
    f.librarian.setConceptStudiedBefore("sd", "mist", true);
    assert.equal(startedNoteIds(db).size, 0);
    f.librarian.retryNote("sd", "mist");
    await f.librarian.idle();
    assert.equal(conceptRows(db, "sd")[0]?.status, "done");
    assert.ok(f.notes.read("cd-01"));
    assert.deepEqual([...startedNoteIds(db)], ["cd-01"]);
  } finally {
    f.dispose();
  }
});

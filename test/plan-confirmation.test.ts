// Confirmation compares the proposal with the Library the call actually saw, even when two planners overlap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDbFile, migrate } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { addSubject } from "../src/core/learner.ts";
import { libraryChange } from "../src/core/librarian/compare.ts";
import { libraryIndex } from "../src/core/librarian/library-index.ts";
import { Librarian } from "../src/core/librarian/librarian.ts";
import { planProblems, proposalProblems } from "../src/core/librarian/plan.ts";
import { conceptRows, insertMore, moreRows, openMore, planRow, refineFiles, refineRows, startedNoteIds, updateMore, updatePlan } from "../src/core/librarian/state.ts";
import { studiedConceptKeys } from "../src/core/librarian/studied.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { takeFile } from "../src/core/sources/files.ts";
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
    plan: (subject) => subject === "cd"
      ? plan(idea("stable", "Stable sort", { terms: ["Stability", "Sorting"] }))
      : plan(idea("heap", "Heapsort", { terms: ["Heap sort", "Sorting"] })),
  }, options);
  try {
    firstRun(f);
    f.librarian.start();
    await Promise.all(entered.map((g) => g.wait));
    for (const subject of ["cd", "sd"]) assert.deepEqual(planRow(f.study.db, subject)?.libraryIds, []);
    release.open();
    await f.librarian.idle();
    f.librarian.approve("cd");
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(f.study.db).map((c) => c.noteId), ["cd-01", "sd-01"]);
    assert.deepEqual(refineRows(f.study.db), []);
  } finally {
    release.open();
    f.dispose();
  }
});

test("a yes starts the comparison, keeps edits after a failure and confirms a successful retry without a second yes", async () => {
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
    plan: (s) => s === "cd" ? plan(idea("merge", "Merge sort"), idea("tree", "Trees", { terms: ["Heaps", "Tree"] })) : proposed,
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
    f.librarian.setDepth("sd", "fast", "Apply");
    f.librarian.setDropped("sd", "extra", true);
    f.librarian.setStudiedTicked("sd", "Basics", true);
    f.librarian.setConceptStudiedTicked("sd", "first", false);
    const before = planRow(f.study.db, "sd");
    f.librarian.approve("sd");
    assert.equal(view(f).refine.stage, "confirming");
    assert.throws(() => f.librarian.approve("sd"), /being confirmed/);
    await f.librarian.idle();
    assert.equal(view(f).stage, "ready");
    assert.equal(view(f).refine.stage, "confirmation_failed");
    assert.match(view(f).refine.note ?? "", /something odd/);
    assert.deepEqual(planRow(f.study.db, "sd"), before);
    assert.deepEqual(conceptRows(f.study.db, "sd"), []);
    fail = false;
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.match(instruction, /Reuse the note, specialise it, or split it.*different idea.*same name/);
    assert.match(instruction, /Mergesort.*cd-01.*Merge sort.*Coding/);
    assert.match(instruction, /Heap.*cd-02.*Trees.*Coding/);
    const after = planRow(f.study.db, "sd")!;
    assert.equal(after.status, "approved");
    assert.deepEqual(after.libraryIds, ["cd-01", "cd-02"]);
    assert.deepEqual(after.edits.dropped, ["extra"]);
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => [r.key, r.depth]), [["fast", "Apply"], ["first", "Understand"]]);
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => [r.noteId, r.status]), [["cd-01", "existing"], ["cd-02", "existing"]]);
    assert.deepEqual([...studiedConceptKeys(f.study.db, "sd")], ["fast"]);
    assert.equal(startedNoteIds(f.study.db).size, 0, "a tick on an unwritten reuse waits for its writer");
  } finally {
    release.open();
    f.dispose();
  }
});

const compared = (...concepts: PlanConcept[]) => ({
  summary: "A course on garden paths.", sections: plan(...concepts).sections, forwardLinks: [], putBack: [], newReferences: [], whatChanged: "Updated the plan.",
});

test("confirmation keeps addition and passage ticks and leaves files picked for a manual refine alone", async () => {
  const light = idea("light", "Sunlight", { passages: [{ source: "yours-01", startsWith: "Sunlight reaches", about: "Light and shade." }] });
  const imported = {
    summary: "Your pages cover light in gardens.", sections: plan(light).sections, forwardLinks: [], padding: [],
    additions: [{ ...idea("shade", "Shade"), reason: "You need this to choose a site." }],
    unsure: [{ key: "story", source: "yours-01", startsWith: "In one garden", summary: "An example of shade.", teach: false, reason: "This may help you.", concept: "light" }],
  };
  const f = await fixture({
    plan: () => plan(idea("sun", "Sunlight")),
    imported: () => imported,
    refine: () => ({ ...imported, ...compared(reuse("light", "Sunlight", "cd-01")), unsure: [] }),
  }, options);
  try {
    await takeFile(f.sources, "sd", "light.md", Buffer.from("# Light\n\nSunlight reaches the path in the morning. In one garden a tree casts a shadow over the path."));
    firstRun(f, { cd: "taught", sd: "course" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.librarian.setAdded("sd", "shade", true);
    f.librarian.setUnsureTicked("sd", "story", true);
    const { record } = await takeFile(f.sources, "sd", "soil.md", Buffer.from("# Soils\n\nThe texture of the soil affects how quickly water drains through it."));
    f.librarian.pickForRefine("sd", [record.id]);
    f.librarian.approve("sd");
    await f.librarian.idle();
    const after = planRow(f.study.db, "sd")!;
    assert.equal(after.status, "approved");
    assert.deepEqual(after.edits.added, ["shade"]);
    assert.deepEqual(after.edits.taught, ["story"]);
    assert.deepEqual(conceptRows(f.study.db, "sd").map((r) => [r.key, r.noteId]), [["light", "cd-01"], ["shade", "sd-01"]]);
    assert.deepEqual(refineFiles(f.study.db, "sd"), [record.id]);
  } finally {
    f.dispose();
  }
});

test("a comparison that leaves nothing to add keeps the edited plan ready and gives the reason", async () => {
  const dropped = idea("wall", "Stone walls");
  const f = await fixture({
    plan: (s) => s === "cd" ? plan(idea("sun", "Sunlight")) : plan(idea("light", "Sunlight"), dropped),
    refine: () => compared(dropped),
  }, options);
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    f.librarian.setDropped("sd", "wall", true);
    f.librarian.approve("sd");
    await f.librarian.idle();
    const after = view(f);
    assert.equal(after.stage, "ready");
    assert.equal(after.refine.stage, "confirmation_failed");
    assert.equal(after.refine.note, "There are no concepts to add.");
    assert.deepEqual(after.sections[0]?.concepts.map((c) => [c.key, c.dropped]), [["wall", true]]);
    assert.equal(after.refined, null);
    assert.deepEqual(conceptRows(f.study.db, "sd"), []);
    f.librarian.setDropped("sd", "wall", false);
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(planRow(f.study.db, "sd")?.status, "approved");
    assert.equal(view(f).refine.stage, "idle");
  } finally {
    f.dispose();
  }
});

test("another matching note arriving during confirmation leaves the plan ready without a second comparison", async () => {
  const rain = idea("rain", "Rain");
  const mist = idea("mist", "Mist");
  const f = await fixture({
    plan: (s) => s === "cd" ? plan(rain) : s === "sk" ? plan(mist) : plan(rain, mist),
    refine: () => {
      f.librarian.approve("sk");
      return compared(reuse("rain", "Rain", "cd-01"), mist);
    },
  }, options);
  try {
    firstRun(f, { cd: "taught", sd: "taught", sk: "taught" });
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(view(f).stage, "ready");
    assert.match(view(f).refine.note ?? "", /Library changed again/);
    assert.deepEqual(planRow(f.study.db, "sd")?.libraryIds, ["cd-01"]);
    assert.deepEqual(conceptRows(f.study.db, "sd"), []);
    assert.deepEqual(f.calls.filter((c) => c.startsWith("refine:")), ["refine:sd"]);
  } finally {
    f.dispose();
  }
});

test("a comparison a yes started that was running when the app closed is not started again by itself: the plan waits for the yes", async () => {
  const f = await fixture({
    plan: () => plan(idea("rain", "Rain")),
    refine: () => compared(reuse("rain", "Rain", "cd-01")),
  }, options);
  const db = f.study.db;
  const restarted = new Librarian({ ...options, db, notes: f.notes, sources: f.sources, call: { query: f.model, tempRoot: f.study.dir }, clock: () => f.now.value });
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    await f.librarian.idle();
    f.librarian.approve("sd");
    f.librarian.stop();
    await f.librarian.idle();
    const pending = refineRows(db, "sd")[0]!;
    assert.equal(pending.status, "queued");
    assert.equal(pending.confirmOnSuccess, true);
    db.prepare("UPDATE course_refines SET status = 'running' WHERE id = ?").run(pending.id);
    const refinesBefore = f.calls.filter((c) => c.startsWith("refine:")).length;
    restarted.start();
    await restarted.idle();
    assert.equal(planRow(db, "sd")?.status, "ready");
    assert.equal(f.calls.filter((c) => c.startsWith("refine:")).length, refinesBefore, "no comparison started by itself");
    const stopped = refineRows(db, "sd")[0]!;
    assert.equal(stopped.status, "failed");
    assert.match(stopped.note ?? "", /Please confirm the plan again/);
    restarted.approve("sd");
    await restarted.idle();
    assert.equal(planRow(db, "sd")?.status, "approved");
    assert.deepEqual(conceptRows(db, "sd").map((r) => r.noteId), ["cd-01"]);
    assert.deepEqual(refineRows(db, "sd").map((r) => r.status), ["dismissed", "done"]);
  } finally {
    restarted.stop();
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

test("unknown snapshots compare only titles and main terms, including the general note in a split", () => {
  const db = openDbFile(":memory:", MIGRATIONS.filter((m) => m.version < 60));
  try {
    insertSubject(db, "sd");
    db.prepare("INSERT INTO course_plans (subject_code, status) VALUES ('sd', 'ready')").run();
    db.prepare("INSERT INTO course_refines (subject_code, target, text, sources, status, requested_at) VALUES ('sd', 'plan', '', '[]', 'queued', 'x')").run();
    const id = insertMore(db, "sd", []);
    migrate(db, MIGRATIONS);
    assert.equal(refineRows(db, "sd")[0]?.confirmOnSuccess, false, "a comparison without a yes cannot approve a course");
    assert.equal(planRow(db, "sd")?.libraryIds, null);
    assert.equal(openMore(db, "sd")?.libraryIds, null);
    updateMore(db, id, { libraryIds: ["cd-01"] });
    assert.deepEqual(openMore(db, "sd")?.libraryIds, ["cd-01"]);
    const matches = libraryChange(db, [{ id: "cd-01", title: "Stable sort", terms: ["Stability", "Sorting"] }], null, [
      reuse("known", "Stable sort", "cd-01"),
      idea("heap", "Heapsort", { terms: ["Heap sort", "Sorting"] }),
      idea("later", "Sorting"),
      idea("secondary", "Other", { terms: ["Other", "Stability"] }),
      idea("main", "Merge order", { terms: ["Stability"] }),
      idea("general", "Stable sorts", { splitFrom: "cd-02" }),
    ]);
    assert.deepEqual(matches.map((m) => m.key), ["main", "general"]);
  } finally {
    db.close();
  }
});

test("a plan saved with its repair lines alone shows only those that change what is taught, and no name comparison", async () => {
  const f = await fixture({}, options);
  try {
    firstRun(f, { sd: "taught" });
    const warnings = [
      '"Rain" shares a name with "Rain" (cd-01) in your Library. It remains a new concept.',
      '"Rain" (rain) and "Rainfall" (rainfall) have a matching title or main term. If they are different ideas, give each a distinct title and main term.',
    ];
    updatePlan(f.study.db, "sd", {
      status: "ready", plan: plan(idea("rain", "Rain"), idea("rainfall", "Rainfall")),
      repairs: { problems: warnings, fixed: ["rain", "rainfall"] },
    });
    assert.equal(view(f).repairs, null);
    assert.equal(view(f).sections[0]?.concepts.some((c) => c.fixed), false);
    const repair = '"Rain" listed "cloud" under Study first, but nothing in the plan or your Library has that name. The app removed it.';
    const own = '"Rainfall" listed itself under Study first. The app removed that.';
    updatePlan(f.study.db, "sd", { repairs: { problems: [repair, own, ...warnings], fixed: ["rain", "rainfall"] } });
    assert.deepEqual(view(f).repairs, [repair]);
    assert.deepEqual(view(f).sections[0]?.concepts.map((c) => c.fixed), [true, false]);
  } finally {
    f.dispose();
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
    assert.deepEqual(planRow(f.study.db, "sd")?.libraryIds, []);
    f.librarian.planAgain("sd");
    await f.librarian.idle();
    assert.deepEqual(planRow(f.study.db, "sd")?.libraryIds, ["cd-01"]);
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
    const before = planRow(db, "sd");
    assert.throws(() => f.librarian.approve("sd"), /Maps.*Lookup/);
    assert.deepEqual(planRow(db, "sd"), before);
    assert.deepEqual(conceptRows(db, "sd"), []);
    f.librarian.setDropped("sd", "again", true);
    assert.throws(() => f.librarian.approve("sd"), /Maps.*General maps/);
    f.librarian.setDropped("sd", "general", true);
    f.librarian.setAdded("sd", "add", true);
    assert.equal(view(f).counts?.newNotes, 1);
    f.librarian.setAdded("sd", "add", false);
    assert.deepEqual(view(f).counts, { concepts: 1, newNotes: 0, lessons: 1, deeper: 0 });
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.equal(conceptRows(db, "sd").length, 1);
  } finally {
    f.dispose();
  }
});

test("a ticked addition stands in its section, and is new to the user even where that section was studied before", async () => {
  const f = await fixture();
  try {
    firstRun(f);
    f.librarian.start();
    await f.librarian.idle();
    f.librarian.approve("cd");
    const db = f.study.db;
    const own = plan(idea("water", "Water"));
    const addition = { ...idea("dew", "Dew"), reason: "Only your textbook explains it.", section: "Basics" };
    updatePlan(db, "sd", { plan: { ...own, sections: [{ ...own.sections[0]!, studiedBefore: "You took this class." }], additions: [addition] } });
    assert.equal(view(f).additions[0]?.section, "Basics");
    f.librarian.setAdded("sd", "dew", true);
    f.librarian.approve("sd");
    await f.librarian.idle();
    assert.deepEqual(conceptRows(db, "sd").map((c) => [c.key, c.section]), [["water", "Basics"], ["dew", "Basics"]]);
    assert.deepEqual([...studiedConceptKeys(db, "sd")], ["water"], "their class never taught the addition, so it gets a lesson");
  } finally {
    f.dispose();
  }
});

test("a later reuse-only plan compares again after another approval and applies only its own study choices", async () => {
  const later = { summary: "More ideas for the same chapter.", sections: [{ title: "Basics", concepts: [idea("cloud", "Storm clouds"), idea("frost", "Frost")] }] };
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
    f.librarian.setConceptStudiedTicked("cd", "frost", true, "more");
    const more = view(f, "cd").more!;
    assert.deepEqual(more.sections[0]?.concepts.map((c) => c.studied), [false, true]);
    f.calls.length = 0;
    f.librarian.approve("cd", "more");
    assert.equal(view(f, "cd").more?.refine.stage, "confirming");
    await f.librarian.idle();
    assert.deepEqual(f.calls, ["refine:cd"]);
    assert.equal(openMore(db, "cd"), null);
    assert.deepEqual(moreRows(db, "cd")[0]?.libraryIds, ["cd-01", "cd-02", "sd-01", "sd-02"]);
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

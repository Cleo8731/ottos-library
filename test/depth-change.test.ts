// How deep a course's ideas go can change after its yes: the planner goes over the depths from the user's new words, the user takes the ones
// they want, and what follows a depth (Practice, lessons) follows the new one. What was done stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { changeDepths, depthReview } from "../src/core/librarian/depths.ts";
import { CHOSEN_DEPTH_REASON } from "../src/core/librarian/plan.ts";
import { conceptRow, conceptRows } from "../src/core/librarian/state.ts";
import { setPurpose } from "../src/core/learner.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import { insertAttempt, insertItem } from "../src/core/practice/items.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { allEntries, entriesOf, entryByKey, fullLadder, patchEntry } from "../src/core/practice/store.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import type { StudyDb } from "../src/core/db.ts";
import type { Depth } from "../src/shared/courses.ts";
import type { ItemSpec } from "../src/shared/practice.ts";
import { firstRun, fixture, type Behaviour, type Fixture } from "./helpers/librarian-fixture.ts";
import { capstone, goodStep1, goodStep2, practiceRig, recipe, startConcept, type PracticeRig } from "./helpers/practice-fixture.ts";

const to = (db: StudyDb, key: string, depth: Depth): string[] => changeDepths(db, "cd", new Map([[key, { depth, reason: "You want this." }]]));
const depthsOf = (db: StudyDb): Record<string, Depth> => Object.fromEntries(conceptRows(db, "cd").map((c) => [c.key, c.depth]));
const answer = (depths: Record<string, Depth>) => ({
  reading: "You now want to follow the ideas and to solve problems with hash maps only.",
  depths: Object.entries(depths).map(([key, depth]) => ({ key, depth, reason: `A reason for ${key}.` })),
});
const course = (f: Fixture) => coursesView(f.study.db, f.sources, f.notes).subjects.find((c) => c.code === "cd")!;

async function written(behaviour: Behaviour, changed: string[][] = []): Promise<Fixture> {
  const f = await fixture(behaviour, { onDepthsChanged: (_s, keys) => void changed.push(keys) });
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  f.librarian.approve("cd");
  await f.librarian.idle();
  return f;
}

test("the depths gone over again are a list: nothing changes until the user takes some, and those alone change", async () => {
  const changed: string[][] = [];
  let prompt = "";
  const f = await written(
    {
      depths: (n, p) => {
        prompt = p;
        // The first answer leaves a concept out, which is refused.
        return n === 1 ? answer({ "hash-map": "Apply" }) : answer({ "hash-map": "Apply", "binary-search": "Understand", "two-pointers": "Understand" });
      },
    },
    changed,
  );
  try {
    const { db } = f.study;
    const before = depthsOf(db);
    assert.deepEqual(before, { "hash-map": "Understand", "binary-search": "Apply", "two-pointers": "Apply" });
    assert.equal(course(f).depths, null);
    assert.ok(setPurpose(db, "cd", "I want to solve problems with hash maps, and only follow the rest.").ok);
    assert.deepEqual(f.librarian.goOverDepths("cd"), { ok: true });
    await f.librarian.idle();
    assert.match(prompt, /only follow the rest/);
    assert.match(prompt, /- binary-search \(Apply\): Binary search/);

    const list = course(f).depths!;
    assert.equal(list.stage, "ready");
    assert.deepEqual(list.sections.flatMap((s) => s.changes.map((c) => [c.key, c.from, c.to])), [["hash-map", "Understand", "Apply"], ["binary-search", "Apply", "Understand"], ["two-pointers", "Apply", "Understand"]]);
    assert.deepEqual(depthsOf(db), before, "a list changes nothing");

    f.librarian.takeDepths("cd", ["hash-map", "binary-search"]);
    assert.deepEqual(depthsOf(db), { "hash-map": "Apply", "binary-search": "Understand", "two-pointers": "Apply" });
    assert.deepEqual(changed, [["hash-map", "binary-search"]]);
    const taken = conceptRow(db, "cd", "hash-map")!;
    assert.deepEqual([taken.depthReason, taken.entry.depth, taken.entry.depthReason], ["A reason for hash-map.", "Apply", "A reason for hash-map."], "the plan's entry says the same as the row");
    assert.equal(conceptRow(db, "cd", "two-pointers")!.depthReason, CHOSEN_DEPTH_REASON, "one left as it is, while others are taken, is the user's own choice");
    assert.equal(course(f).depths, null, "the list is settled");

    // The next time, the planner is told which depth is the user's own.
    f.librarian.goOverDepths("cd");
    await f.librarian.idle();
    assert.match(prompt, /- two-pointers \(Apply, the learner's own choice\)/);
    // Keeping everything leaves the course exactly as it is.
    const rows = conceptRows(db, "cd");
    f.librarian.takeDepths("cd", []);
    assert.deepEqual(conceptRows(db, "cd"), rows);
    assert.equal(depthReview(db, "cd"), null);
    assert.equal(changed.length, 1);
  } finally {
    f.dispose();
  }
});

test("a list with nothing to change says so; one that failed keeps the depths and can be asked for again", async () => {
  let says: Record<string, unknown> | "error" = "error";
  const f = await written({ depths: () => says });
  try {
    const { db } = f.study;
    f.librarian.goOverDepths("cd");
    await f.librarian.idle();
    assert.equal(course(f).depths?.stage, "failed");
    assert.match(course(f).depths?.note ?? "", /The depths are as they were\.$/);
    says = answer(depthsOf(db));
    assert.deepEqual(f.librarian.goOverDepths("cd"), { ok: true });
    await f.librarian.idle();
    assert.equal(course(f).depths?.stage, "nothing");
    f.librarian.dismissDepths("cd");
    assert.equal(course(f).depths, null);
    // The app was closed while a list was being made: it is shown as stopped.
    f.librarian.goOverDepths("cd");
    await f.librarian.idle();
    db.prepare("UPDATE depth_reviews SET status = 'running'").run();
    f.librarian.start();
    await f.librarian.idle();
    assert.equal(course(f).depths?.stage, "failed");
    assert.match(course(f).depths?.note ?? "", /app was closed/);
  } finally {
    f.dispose();
  }
});

const SPEC: ItemSpec = { origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };

/** A problem done on a skill, as the rules leave it: the skill climbs. */
function practise(rig: PracticeRig, key: string): void {
  const { db } = rig.f.study;
  const id = entryByKey(db, "cd", key)!.id;
  const itemId = insertItem(db, { entryId: id, rung: 1, slot: 1, kind: "ladder", layer: "skill", spec: SPEC, content: { workspace: "text_box", checks: ["judge"], name: null, url: null, statement: "A problem.", minutes: 5, nudge: null, reference: null, keyPoints: [], costs: null, answerKey: null, code: null }, basis: "key_points", referenceBy: "app" });
  db.prepare("UPDATE practice_items SET state = 'finished' WHERE id = ?").run(itemId);
  insertAttempt(db, { itemId, entryId: id, studyDay: studyDayOf(rig.f.now.value), phase: "climbing", rung: 1, recallBefore: null, score: null, verdict: null, countedAs: "pass", movedFsrs: false, rating: null, memoryBefore: null, rungAfter: 2, phaseAfter: "climbing" });
  patchEntry(db, id, { phase: "climbing", rung: 2 });
}

const page = (rig: PracticeRig) => practicePage({ db: rig.f.study.db, clock: () => rig.f.now.value }, { sort: "best", subjects: null });
const listed = (rig: PracticeRig): string[] => {
  const p = page(rig);
  return [p.fresh, p.inProgress].flatMap((l) => [...l.tier1.flatMap((g) => g.rows), ...l.tier2]).map((r) => r.title).sort();
};

test("a skill whose idea is lowered from Apply rests with its ladder and what was done on it, and is back as it was when it is raised", async () => {
  const rig = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) });
  try {
    const { db } = rig.f.study;
    rig.planner.setUp("cd");
    await rig.planner.idle();
    assert.deepEqual(rig.planner.approve("cd"), { ok: true });
    startConcept(rig, "cd-02");
    startConcept(rig, "cd-03");
    rig.planner.conceptStarted("cd-02");
    await rig.planner.idle();
    page(rig);
    practise(rig, "two-pointers");
    assert.deepEqual(listed(rig), ["Binary search", "Two pointers"]);
    const was = entryByKey(db, "cd", "two-pointers")!;
    assert.ok(fullLadder(db, was.id).length > 0);

    assert.deepEqual(to(db, "two-pointers", "Understand"), ["two-pointers"]);
    rig.planner.depthsChanged("cd", ["two-pointers"]);
    await rig.planner.idle();
    assert.deepEqual(listed(rig), ["Binary search"]);
    assert.equal(entryByKey(db, "cd", "two-pointers")!.active, false);
    assert.equal(practiceView(db).subjects.find((s) => s.subject === "cd")?.stage, "approved");
    // The big problem still stands: it waits for the skill that is practised, and the other idea has been learned.
    const big = page(rig).waiting.flatMap((s) => s.rows).find((r) => r.title === "Whole searches");
    assert.deepEqual(big?.needs, ["Binary search"]);
    patchEntry(db, entryByKey(db, "cd", "binary-search")!.id, { phase: "mastered", rung: fullLadder(db, entryByKey(db, "cd", "binary-search")!.id).length });
    assert.ok(listed(rig).includes("Whole searches"));

    // With none of its skills practised any more it rests too.
    to(db, "binary-search", "Recognize");
    assert.deepEqual(allEntries(db), []);
    assert.deepEqual(listed(rig), []);

    to(db, "two-pointers", "Apply");
    rig.planner.depthsChanged("cd", ["two-pointers"]);
    await rig.planner.idle();
    assert.deepEqual(entryByKey(db, "cd", "two-pointers"), was, "its rung, its phase and its ladder are the ones it had");
    assert.ok(listed(rig).includes("Two pointers"));
  } finally {
    rig.dispose();
  }
});

test("an idea raised to Apply gets a skill and its ladder, also when the Practice plan was still waiting for its yes", async () => {
  // A skill the plan did not know gets its way of practising with its ladder.
  const rig = await practiceRig({ step2: (_section, _n, prompt) => goodStep2([...prompt.matchAll(/^- ([a-z-]+): .* \(a skill\)$/gm)].map((m) => m[1]!), prompt.includes("not set yet") ? { "hash-map": { recipe: recipe(), task: "Hash map" } } : {}) });
  try {
    const { db } = rig.f.study;
    rig.planner.setUp("cd");
    await rig.planner.idle();
    to(db, "hash-map", "Apply");
    rig.planner.depthsChanged("cd", ["hash-map"]);
    assert.deepEqual(entriesOf(db, "cd"), [], "the plan has no yes yet");
    assert.deepEqual(rig.planner.approve("cd"), { ok: true });
    await rig.planner.idle();
    assert.deepEqual(entriesOf(db, "cd").map((e) => e.key), ["hash-map", "binary-search", "two-pointers"]);
    assert.ok(fullLadder(db, entryByKey(db, "cd", "hash-map")!.id).length > 0);

    // One that never got a ladder before it was lowered is planned when it comes back.
    to(db, "hash-map", "Understand");
    db.prepare("DELETE FROM practice_rungs WHERE entry_id = ?").run(entryByKey(db, "cd", "hash-map")!.id);
    rig.planner.depthsChanged("cd", ["hash-map"]);
    await rig.planner.idle();
    assert.equal(fullLadder(db, entryByKey(db, "cd", "hash-map")!.id).length, 0, "a skill at rest is not planned");
    to(db, "hash-map", "Apply");
    rig.planner.depthsChanged("cd", ["hash-map"]);
    await rig.planner.idle();
    assert.ok(fullLadder(db, entryByKey(db, "cd", "hash-map")!.id).length > 0);
  } finally {
    rig.dispose();
  }
});

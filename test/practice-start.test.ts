// Where a Practice skill starts on its ladder: the ladder planner suggests a rung from About me and the studied-before marks, the
// skill starts there, and the user can change it until they first touch the skill (start.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { replayEntry } from "../src/core/practice/replay.ts";
import { markConceptStudied } from "../src/core/librarian/studied.ts";
import { step2Problems, type Step2Context } from "../src/core/practice/shapes.ts";
import { entryByKey, replaceRungs, rungsOf } from "../src/core/practice/store.ts";
import { practiceView } from "../src/core/practice/view.ts";
import { goodStep2, recipe, writtenRig, type PracticeRig } from "./helpers/practice-fixture.ts";

type Answer = Parameters<typeof step2Problems>[0];
const REASON = "You have used two pointers in your own projects, so the plain problem is skipped.";

/** The entries a section call names, read from its prompt as the fake model reads them. */
const entriesIn = (prompt: string): string[] => [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);

const ctx = (studied: boolean): Step2Context => ({
  entries: [{ key: "two-pointers", recipe: recipe() as never, studied }],
  bank: new Map(),
  brokenUrls: new Set<string>(),
  allowed: { outsideSites: true, codeBox: false, paper: true, microphone: false, languages: [] },
  sourceUrls: new Set<string>(),
});

/** A two-rung ladder for Two pointers that starts where it is told. */
const ladder = (rung: number, reason: string): Answer => goodStep2(["two-pointers"], { "two-pointers": { start: { rung, reason } } }) as Answer;

test("the planner's start is a rung of the ladder, has a reason above rung 1, and is at least the middle rung for a concept studied before", () => {
  assert.deepEqual(step2Problems(ladder(1, ""), ctx(false)), []);
  assert.deepEqual(step2Problems(ladder(2, REASON), ctx(false)), []);
  assert.match(step2Problems(ladder(3, REASON), ctx(false)).join(" | "), /start rung 3 is not on its ladder of 2 rungs/);
  assert.match(step2Problems(ladder(2, ""), ctx(false)).join(" | "), /needs its reason/);
  // The middle rung of a two-rung ladder is rung 1, so a studied concept may start on either.
  assert.deepEqual(step2Problems(ladder(1, ""), ctx(true)), []);
  const four = goodStep2(["two-pointers"]) as { entries: { rungs: unknown[]; start: unknown }[] };
  const entry = four.entries[0];
  assert.ok(entry !== undefined);
  entry.rungs = [...entry.rungs, ...entry.rungs];
  assert.match(step2Problems(four as unknown as Answer, ctx(true)).join(" | "), /marked studied before, so it starts at least on its middle rung, rung 2/);
});

/** A rig whose ladder planner starts Two pointers (cd-03) on rung 2, with its first item written there. */
async function startRig(): Promise<PracticeRig> {
  return writtenRig({ step2: (_section, _n, prompt) => goodStep2(entriesIn(prompt), { "two-pointers": { start: { rung: 2, reason: REASON } } }) });
}

test("the Practice view follows changes to Studied before on an untouched ladder", async () => {
  const rig = await writtenRig();
  try {
    const db = rig.f.study.db;
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const rungs = rungsOf(db, entry.id);
    replaceRungs(db, entry.id, [...rungs, { ...rungs[1]!, number: 3 }], null);
    const suggested = () => practiceView(db).subjects.find((s) => s.subject === "cd")!.sections.flatMap((s) => s.entries).find((e) => e.key === entry.key)?.start?.suggested;
    assert.equal(suggested(), 1);
    markConceptStudied(db, "cd", entry.key, true);
    assert.equal(suggested(), 2);
    markConceptStudied(db, "cd", entry.key, false);
    assert.equal(suggested(), 1);
  } finally {
    rig.dispose();
  }
});

test("the Practice view follows the active target and a learner starting an item", async () => {
  const rig = await startRig();
  try {
    const db = rig.f.study.db;
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const shown = () => practiceView(db).subjects.find((s) => s.subject === "cd")!.sections.flatMap((s) => s.entries).find((e) => e.key === entry.key)!;
    assert.equal(shown().start?.rung, 2);
    db.prepare("UPDATE practice_holds SET target = 1 WHERE entry_id = ?").run(entry.id);
    assert.deepEqual(shown().rungs?.map((r) => r.number), [1]);
    assert.equal(shown().start, null);
    db.prepare("UPDATE practice_holds SET target = 2 WHERE entry_id = ?").run(entry.id);
    assert.equal(shown().start?.rung, 2);
    db.prepare("UPDATE practice_items SET state = 'started' WHERE entry_id = ?").run(entry.id);
    assert.equal(shown().start, null);
  } finally {
    rig.dispose();
  }
});

test("a skill starts on the rung the planner suggests, and the user can change it until they begin it", async () => {
  const rig = await startRig();
  try {
    const db = rig.f.study.db;
    const entry = () => entryByKey(db, "cd", "two-pointers") ?? assert.fail("Two pointers has no entry");
    const items = () => db.prepare("SELECT rung, state FROM practice_items WHERE entry_id = ? ORDER BY id").all(entry().id) as { rung: number; state: string }[];
    // The planner's start: New, on rung 2, with its reason kept and its first item written for rung 2.
    assert.deepEqual([entry().phase, entry().rung, entry().startPlanned, entry().startReason, entry().startChosen], ["new", 2, 2, REASON, null]);
    assert.deepEqual(items().map((i) => [i.rung, i.state]), [[2, "written"]]);
    // A skill the planner gave no start above rung 1 starts on rung 1, as before.
    assert.deepEqual([entryByKey(db, "cd", "binary-search")?.rung, entryByKey(db, "cd", "binary-search")?.startPlanned], [1, 1]);

    // The user moves it to rung 1: the item written for rung 2 is withdrawn, and working the record out again keeps the choice.
    assert.equal(rig.planner.setEntryStart("cd", "two-pointers", 1), entry().id);
    assert.deepEqual([entry().phase, entry().rung, entry().startChosen], ["new", 1, 1]);
    assert.deepEqual(items().map((i) => [i.rung, i.state]), [[2, "withdrawn"]]);
    assert.equal(replayEntry(db, entry().id)?.rung, 1);
    // Default goes back to the planner's rung, and choosing the planner's rung is the same as Default.
    assert.equal(rig.planner.setEntryStart("cd", "two-pointers", null), entry().id);
    assert.deepEqual([entry().rung, entry().startChosen], [2, null]);
    rig.planner.setEntryStart("cd", "two-pointers", 2);
    assert.equal(entry().startChosen, null);
    // A rung off the ladder is refused.
    assert.equal(rig.planner.setEntryStart("cd", "two-pointers", 3), null);
    assert.equal(entry().rung, 2);

    // Once the user has begun an item, the start is theirs no more: the ladder's results decide the rung.
    db.prepare("UPDATE practice_items SET state = 'started' WHERE entry_id = ?").run(entry().id);
    assert.equal(rig.planner.setEntryStart("cd", "two-pointers", 1), null);
    assert.equal(entry().rung, 2);
  } finally {
    rig.dispose();
  }
});

test("planning the ladder again moves an untried skill to the new suggestion and clears the user's choice", async () => {
  let start = { rung: 2, reason: REASON };
  const rig = await writtenRig({ step2: (_section, _n, prompt) => goodStep2(entriesIn(prompt), { "two-pointers": { start } }) });
  try {
    const db = rig.f.study.db;
    const entry = () => entryByKey(db, "cd", "two-pointers") ?? assert.fail("Two pointers has no entry");
    rig.planner.setEntryStart("cd", "two-pointers", 1);
    start = { rung: 1, reason: "" };
    rig.planner.planSection("cd", entry().section ?? assert.fail("no section"), "all");
    await rig.planner.idle();
    await rig.writer.idle();
    assert.deepEqual([entry().rung, entry().startPlanned, entry().startChosen], [1, 1, null]);
  } finally {
    rig.dispose();
  }
});

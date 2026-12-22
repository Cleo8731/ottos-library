// Practice, milestone 3 slice 1 step 1b (PD-17 to PD-19, PD-33, PD-44): the item writer (its triggers, its checks, its basis, its failures and
// the usage stop), and the fix to the planner (Plan it now plans only what has no ladder; a ladder planned again keeps the entry's place).
// Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlanUsage } from "../src/core/calls/plan-usage.ts";
import { CodeRuns } from "../src/core/containers/code-tool.ts";
import { itemsOfEntry, waitingItem, writeFailures } from "../src/core/practice/items.ts";
import { allowedBases, checkItemOutput, itemOutputSchema, PRACTICE_WRITER_BRIEF, practiceWriterPrompt, readabilityOf, statedDecimalPlaces, type ItemCheckContext, type ItemOutput, type PracticeWriterInput } from "../src/core/practice/item-writer.ts";
import { NO_FIGURES } from "../src/core/figures/asks.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { recordResult, tooEasy } from "../src/core/practice/rules.ts";
import { entriesOf, entryByKey, patchEntry, rungsOf, sectionRun } from "../src/core/practice/store.ts";
import { itemScreen } from "../src/core/practice/item-screen.ts";
import { openDbFile } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { tempStudyDir } from "./helpers/temp.ts";
import type { Figures } from "../src/core/figures/figures.ts";
import { itemFigures } from "../src/shared/figures.ts";
import { model, picture, rig } from "./helpers/figures-rig.ts";
import { answersWithCode } from "../src/shared/practice-lists.ts";
import { LIST, capstone, goodItem, goodStep1, goodStep2, practiceRig, recipe, startConcept, writtenRig, approvePlan, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";

const deps = (r: PracticeRig) => ({ db: r.f.study.db, clock: () => r.f.now.value });
const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const itemCalls = (r: PracticeRig): string[] => r.calls.filter((c) => c.startsWith("item:"));

// ---- When items are written ------------------------------------------------------------------------------------------

test("a started skill's first item is written when its ladder lands, with its writer, basis, spec and what the writer was given; an unstarted skill gets none", async () => {
  const r = await practiceRig({}, { writer: true });
  try {
    await approvePlan(r);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    assert.deepEqual(r.calls, ["step1", "step2:Patterns", "item:Two pointers:1"], "only the started skill's section is planned, and only its item written");
    assert.equal(itemsOfEntry(db(r), entry(r, "binary-search").id).length, 0, "an entry that has not joined New has no item");
    const [item] = itemsOfEntry(db(r), entry(r, "two-pointers").id);
    assert.deepEqual([item?.state, item?.rung, item?.slot, item?.kind, item?.layer, item?.basis, item?.referenceBy, item?.spare], ["written", 1, 1, "ladder", "skill", "key_points", "app", false]);
    assert.deepEqual([item?.author?.model, item?.author?.effort], ["claude-opus-5-5", "high"], "its writer (R14)");
    assert.equal(item?.spec.insight, "Notice that the input is sorted.", "it keeps the spec the rung gave");
    assert.deepEqual(item?.content.keyPoints.length, 3);
    assert.equal(item?.content.minutes, 10);
    const input = item?.input as { entry: { title: string; rungCount: number }; concept: { id: string }; spec: { origin: string } };
    assert.deepEqual([input.entry.title, input.entry.rungCount, input.concept.id, input.spec.origin], ["Two pointers", 2, "cd-03", "written"]);
    assert.equal((db(r).prepare("SELECT COUNT(*) AS n FROM model_calls WHERE job = 'practice_writer'").get() as { n: number }).n, 1);
    // The second skill is started later: its ladder and its first item follow.
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id)?.rung, 1);
    assert.equal(itemCalls(r).length, 1, "Binary search's first item is an outside problem the app cannot read: no call");
  } finally {
    r.dispose();
  }
});

test("an outside problem the app cannot read is its name and link, with no call: the user pastes the statement", async () => {
  const r = await writtenRig();
  try {
    const item = waitingItem(db(r), entry(r, "binary-search").id)!;
    assert.deepEqual([item.content.name, item.content.url, item.content.statement, item.content.minutes, item.basis, item.author, item.callId], ["Plain binary-search", "https://leetcode.example/problems/binary-search", null, null, "none", null, null]);
    assert.equal(itemCalls(r).includes("item:Binary search:1"), false);
    assert.equal(readabilityOf(db(r), entry(r, "binary-search"), { spec: item.spec, kind: "ladder" }).kind, "unreadable");
    assert.equal(readabilityOf(db(r), entry(r, "two-pointers"), { spec: waitingItem(db(r), entry(r, "two-pointers").id)!.spec, kind: "ladder" }).kind, "written");
  } finally {
    r.dispose();
  }
});

test("a finished item's successor is written when the user leaves the result screen; Too easy writes the next rung's at once; a miss writes a variant", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    recordResult(deps(r), { itemId: waitingItem(db(r), entry(r, key).id)!.id, outcome: "pass" });
    assert.equal(waitingItem(db(r), entry(r, key).id), null, "nothing is written before the result screen is left");
    r.writer.afterResult(entry(r, key).id);
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, key).id)?.rung, 2);
    assert.deepEqual(itemCalls(r), ["item:Two pointers:1", "item:Two pointers:2"]);
    tooEasy(deps(r), entry(r, "binary-search").id);
    r.writer.enqueue([entry(r, "binary-search").id]);
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id)?.rung, 2);
    assert.equal(itemCalls(r).includes("item:Binary search:2"), true);
  } finally {
    r.dispose();
  }
});

test("the next item of a mastered entry is written too, so every entry on a list is ready", async () => {
  const r = await writtenRig();
  try {
    const key = "two-pointers";
    tooEasy(deps(r), entry(r, key).id);
    tooEasy(deps(r), entry(r, key).id);
    assert.equal(entry(r, key).phase, "mastered");
    r.writer.rescan();
    await r.writer.idle();
    const next = waitingItem(db(r), entry(r, key).id)!;
    assert.equal(next.rung, 2, "an upkeep item is on the top rung");
    // Rung 1's item was kept as a spare; rung 2's was never written, so the upkeep item is that rung's own first item.
    assert.deepEqual(itemsOfEntry(db(r), entry(r, key).id).map((i) => [i.rung, i.spare, i.kind]), [[1, true, "ladder"], [2, false, "ladder"]]);
  } finally {
    r.dispose();
  }
});

test("a capstone is written when it opens: its item is given the notes of the skills it needs", async () => {
  const r = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) }, { writer: true });
  try {
    await approvePlan(r);
    for (const note of ["cd-02", "cd-03"]) {
      startConcept(r, note);
      r.planner.conceptStarted(note);
    }
    await r.planner.idle();
    await r.writer.idle();
    assert.equal(itemCalls(r).includes("item:Whole searches:1"), false, "a capstone ahead of its skills is not written");
    tooEasy(deps(r), entry(r, "binary-search").id);
    tooEasy(deps(r), entry(r, "binary-search").id);
    tooEasy(deps(r), entry(r, "two-pointers").id);
    tooEasy(deps(r), entry(r, "two-pointers").id);
    r.writer.rescan();
    await r.writer.idle();
    assert.equal(itemCalls(r).includes("item:Whole searches:1"), true);
    const item = waitingItem(db(r), entry(r, "whole-searches").id)!;
    assert.equal(item.layer, "capstone");
    const prompt = r.model.seen.find((s) => s.prompt.includes('the capstone "Whole searches"'))!.prompt;
    assert.match(prompt, /A SKILL THE CAPSTONE NEEDS: .*\[note cd-02\]/);
    assert.match(prompt, /A SKILL THE CAPSTONE NEEDS: .*\[note cd-03\]/);
  } finally {
    r.dispose();
  }
});

// ---- The writer's answer and its checks ----------------------------------------------------------------------------------

test("a bad answer goes back to the writer once inside the same call; one refused twice fails and shows on the row, and the user's press writes it", async () => {
  let mode: "bad" | "good" = "bad";
  const r = await writtenRig({ item: (_t, _n) => (mode === "bad" ? goodItem({ keyPoints: ["only one point"] }) : goodItem()) });
  try {
    // writtenRig started the concepts with the writer's bad answers: both tries were refused.
    const key = "two-pointers";
    assert.equal(waitingItem(db(r), entry(r, key).id), null);
    assert.equal((db(r).prepare("SELECT attempts FROM model_calls WHERE job = 'practice_writer'").get() as { attempts: number }).attempts, 2, "asked again once, inside the call");
    assert.deepEqual([...writeFailures(db(r)).values()].map((f) => [f.outcome, f.message.includes("at least two key points")]), [["refused_shape", true]]);
    const row = practicePage(deps(r), { sort: "best", subjects: null }).fresh.tier2.find((x) => x.key === key)!;
    assert.equal(row.state, "write_failed");
    // The same day the queue does not try again by itself; the user's press does, and clears the failure.
    r.writer.rescan();
    await r.writer.idle();
    assert.equal(itemCalls(r).length, 1, "the queue does not start the same entry again by itself the same day");
    mode = "good";
    const opened = await r.writer.openItem(entry(r, key).id);
    assert.equal(opened.ok, true);
    assert.equal(writeFailures(db(r)).size, 0);
    assert.equal(waitingItem(db(r), entry(r, key).id)?.state, "served", "opening an item serves it");
  } finally {
    r.dispose();
  }
});

test("retrying failed Practice items writes them without opening or serving them", async () => {
  let fail = true;
  const r = await writtenRig({ item: () => fail ? goodItem({ keyPoints: [] }) : goodItem() });
  try {
    const ids = [...writeFailures(db(r)).keys()];
    assert.ok(ids.length > 0);
    fail = false;
    await r.writer.retryFailed([...ids, ...ids]);
    assert.equal(writeFailures(db(r)).size, 0);
    assert.ok(ids.every((id) => waitingItem(db(r), id)?.state === "written"));
    const calls = itemCalls(r).length;
    await r.writer.retryFailed(ids);
    assert.equal(itemCalls(r).length, calls);
  } finally {
    r.dispose();
  }
});

test("an answer refused once and then fixed is kept, and a usage limit stops the queue and says why", async () => {
  const r = await writtenRig({ item: (_t, n) => (n === 1 ? goodItem({ answerKey: ["4"] }) : goodItem()) });
  try {
    const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(item.content.answerKey, null, "the answer key of a check the item does not have was refused, and the second answer kept");
    assert.equal((db(r).prepare("SELECT attempts FROM model_calls WHERE job = 'practice_writer'").get() as { attempts: number }).attempts, 2);
  } finally {
    r.dispose();
  }
  const limited = await writtenRig({ item: () => "limit" });
  try {
    const failure = [...writeFailures(db(limited)).values()][0];
    assert.ok(failure !== undefined, "a failure is recorded");
    assert.equal(waitingItem(db(limited), entry(limited, "two-pointers").id), null);
  } finally {
    limited.dispose();
  }
});

const ctx = (over: Partial<ItemCheckContext> = {}): ItemCheckContext => ({
  spec: { origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] },
  readFrom: null,
  hasSourceSolution: false,
  codeLanguage: null,
  reads: new PageReads(),
  runs: undefined,
  ...over,
});
const out = (over: Answer = {}): ItemOutput => goodItem(over) as unknown as ItemOutput;
const problemsOf = (o: ItemOutput, c: ItemCheckContext): string => checkItemOutput(o, c).join(" | ");

test("the item's checks: its key rests on what its checks allow, a clean run backs a worked-out value, and an outside page is read in the call", () => {
  assert.equal(problemsOf(out(), ctx()), "");
  // An answer-key check needs a key and a basis for it; the writer's own answer is allowed and is shown as not checked.
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  assert.match(problemsOf(out(), keyed), /answerKey: the item's checks include answer_key/);
  assert.match(problemsOf(out({ answerKey: ["4"] }), keyed), /basis: "key_points" does not fit/);
  assert.equal(problemsOf(out({ answerKey: ["4"], basis: "writer_answer" }), keyed), "");
  // A worked-out value needs a clean run in this call.
  assert.match(problemsOf(out({ answerKey: ["4"], basis: "code_run" }), keyed), /you did not run any code in this call/);
  const runs = new CodeRuns();
  runs.attempted = 2;
  assert.match(problemsOf(out({ answerKey: ["4"], basis: "code_run" }), { ...keyed, runs }), /none of the code you ran/);
  runs.succeeded = 1;
  runs.lastLines.push("4");
  assert.equal(problemsOf(out({ answerKey: ["4"], basis: "code_run" }), { ...keyed, runs }), "");
  // The source's own solution only when the problem came with one.
  assert.match(problemsOf(out({ basis: "source_solution" }), ctx()), /does not fit/);
  assert.equal(problemsOf(out({ basis: "source_solution" }), ctx({ hasSourceSolution: true })), "");
  assert.deepEqual(allowedBases(["tests"], false), ["tests_passed"]);
  assert.deepEqual(allowedBases(["outside_verdict", "judge"], false), ["outside_site"]);
  // A judged item has two key points at least, with no two the same.
  assert.match(problemsOf(out({ keyPoints: ["One."] }), ctx()), /at least two key points/);
  assert.match(problemsOf(out({ keyPoints: ["One.", "one."] }), ctx()), /two key points are the same/);
  assert.match(problemsOf(out({ statement: "Too short." }), ctx()), /too short/);
  // The code box needs its parts and costs; no other item has any.
  const boxed = ctx({ spec: { ...ctx().spec, workspace: "code_box", checks: ["tests"] }, codeLanguage: "python" });
  assert.match(problemsOf(out({ basis: "tests_passed" }), boxed), /give its code parts/);
  const parts = { language: "python", testProgram: "print('PASS one')", exampleTests: ["one"], hiddenTests: [], dataFiles: [] };
  assert.match(problemsOf(out({ basis: "tests_passed", code: parts, costs: { time: "O(n)", space: "O(1)" } }), boxed), /no code run|did not run any code/);
  assert.match(problemsOf(out({ code: parts }), ctx()), /code must be null/);
  // An outside problem's own page must have been read in this call: another page of the same site is not enough.
  const outside = ctx({ readFrom: "https://docs.example/list/p1" });
  assert.match(problemsOf(out(), outside), /Read that page with read_page/);
  const elsewhere = new PageReads();
  elsewhere.note("https://docs.example/list/p2", true);
  elsewhere.note("https://docs.example/list/p1", false);
  assert.match(problemsOf(out(), { ...outside, reads: elsewhere }), /the problem is at https:\/\/docs\.example\/list\/p1/, "another page, and a failed read of this one, do not count");
  const reads = new PageReads();
  reads.note("http://www.docs.example/list/p1/?lang=en#top", true);
  assert.equal(problemsOf(out(), { ...outside, reads }), "", "the same page in another form counts");
});

test("a bank problem the app can read is written from its page; with no solution of its own the reference is the app's, marked so (P-9)", async () => {
  const bankProblem = { key: "list-1", source: LIST, title: "Search a list", url: `${LIST}/p1`, summary: "Find a number in a sorted list.", needs: ["binary-search"], practises: ["binary-search"], otherWays: [], beyond: null, difficulty: 2, needsFigure: false };
  const bankItem = { origin: "bank", bank: "list-1", name: null, url: null, like: null, insight: "Notice that the list is sorted.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
  const behaviour = {
    step1: () => goodStep1({ bank: [bankProblem] }),
    step2: (_s: string, _n: number, prompt: string) => {
      const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
      return goodStep2(entries, { "binary-search": { rungs: [{ kind: "plain", items: [bankItem] }, { kind: "varied", items: [{ ...bankItem, origin: "written", alsoUses: [], bank: null, like: "The same idea on names.", varies: "1.1", modelledOn: "list-1" }] }] } });
    },
  };
  // The writer never reads the page: its answer is refused (code checks that the page was read), and the item is not written.
  const lazy = await practiceRig({ ...behaviour, itemReads: [] }, { writer: true });
  try {
    await approvePlan(lazy);
    startConcept(lazy, "cd-02");
    lazy.planner.conceptStarted("cd-02");
    await lazy.planner.idle();
    await lazy.writer.idle();
    assert.equal(waitingItem(db(lazy), entry(lazy, "binary-search").id), null);
    assert.match([...writeFailures(db(lazy)).values()][0]?.message ?? "", /read_page|never write an outside problem from memory/);
  } finally {
    lazy.dispose();
  }
  const r = await practiceRig({ ...behaviour, itemReads: [`${LIST}/p1`] }, { writer: true });
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    const item = waitingItem(db(r), entry(r, "binary-search").id)!;
    assert.deepEqual([item.spec.origin, item.referenceBy, item.basis, item.content.url, item.callId !== null], ["bank", "app", "key_points", `${LIST}/p1`, true]);
    assert.match(r.model.seen.at(-1)!.prompt, /Its source gives no solution: write the reference yourself/);
    assert.match(r.model.seen.at(-1)!.prompt, /Read the problem's page with read_page/);
  } finally {
    r.dispose();
  }
  // With the source's own solution, the item's reference is the source's.
  const solved = await practiceRig({ ...behaviour, itemReads: [`${LIST}/p1`], item: () => goodItem({ basis: "source_solution" }) }, { writer: true });
  try {
    await approvePlan(solved);
    db(solved).prepare("UPDATE practice_bank SET solution = 'Halve the range each step.', solution_by = 'source' WHERE key = 'list-1'").run();
    startConcept(solved, "cd-02");
    solved.planner.conceptStarted("cd-02");
    await solved.planner.idle();
    await solved.writer.idle();
    const item = waitingItem(db(solved), entry(solved, "binary-search").id)!;
    assert.deepEqual([item.basis, item.referenceBy], ["source_solution", "source"]);
  } finally {
    solved.dispose();
  }
});

test("a bank problem two skills' ladders both name is given as itself once: the second skill gets a new problem modelled on it", async () => {
  const bankProblem = { key: "list-1", source: LIST, title: "Search a list", url: `${LIST}/p1`, summary: "Find a number in a sorted list.", needs: ["binary-search", "two-pointers"], practises: ["binary-search", "two-pointers"], otherWays: [], beyond: null, difficulty: 2, needsFigure: false };
  const bankItem = { origin: "bank", bank: "list-1", name: null, url: null, like: null, insight: "Notice that the list is sorted.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] };
  const ladder = { rungs: [{ kind: "plain", items: [bankItem] }, { kind: "varied", items: [{ ...bankItem, origin: "written", alsoUses: [], bank: null, like: "The same idea on names.", varies: "1.1", modelledOn: "list-1" }] }] };
  const r = await practiceRig(
    {
      step1: () => goodStep1({ bank: [bankProblem] }),
      step2: (_s: string, _n: number, prompt: string) => goodStep2([...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string), { "binary-search": ladder, "two-pointers": ladder }),
      itemReads: [`${LIST}/p1`],
    },
    { writer: true },
  );
  try {
    await approvePlan(r);
    // Both concepts are started first, since the problem uses both (partners.ts); only Binary search's section is planned now.
    startConcept(r, "cd-03");
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    const first = waitingItem(db(r), entry(r, "binary-search").id)!;
    assert.deepEqual([first.spec.origin, first.spec.bank, first.content.url], ["bank", "list-1", `${LIST}/p1`], "the first skill written gets the problem as itself");
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    const second = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual([second.spec.origin, second.spec.bank, second.spec.modelledOn, second.spec.workspace, second.spec.checks, second.content.url], ["written", null, "list-1", "text_box", ["judge"], null]);
    const prompt = r.model.seen.at(-1)!.prompt;
    assert.match(prompt, /It is modelled on the bank problem list-1/);
    assert.doesNotMatch(prompt, /served as itself/);
  } finally {
    r.dispose();
  }
});

test("migration 37 takes back a bank problem written as itself for a second skill and not begun; the one the user began stays", () => {
  const folder = tempStudyDir();
  try {
    const path = `${folder.dir}/old.db`;
    const old = openDbFile(path, MIGRATIONS.filter((m) => m.version <= 36));
    const at = "2026-12-01T00:00:00Z";
    for (const [id, subject, key] of [
      [1, "bf", "tvm-timeline"],
      [2, "bf", "multiple-cash-flows"],
      [3, "la", "vectors"],
    ] as const) {
      old.prepare("INSERT INTO practice_entries (id, kind, subject_code, key, title, created_at) VALUES (?, 'skill', ?, ?, ?, ?)").run(id, subject, key, key, at);
    }
    const spec = (bank: string) => JSON.stringify({ origin: "bank", bank });
    const add = (id: number, entryId: number, bank: string, state: string) =>
      old.prepare("INSERT INTO practice_items (id, entry_id, rung, slot, spec, content, basis, state, written_at, study_day) VALUES (?, ?, 1, 1, ?, '{}', 'key_points', ?, ?, '2026-12-01')").run(id, entryId, spec(bank), state, at);
    add(1, 1, "susan", "served"); // the first one written keeps it
    add(2, 2, "susan", "written"); // the repeat, not begun: taken back
    add(3, 3, "susan", "written"); // another subject's bank: a different problem
    add(4, 1, "thomas", "written"); // not begun, while the other skill's copy is begun: taken back
    add(5, 2, "thomas", "started");
    old.close();
    const db = openDbFile(path, MIGRATIONS);
    const states = (db.prepare("SELECT id, state FROM practice_items ORDER BY id").all() as { id: number; state: string }[]).map((r) => [r.id, r.state]);
    assert.deepEqual(states, [
      [1, "served"],
      [2, "withdrawn"],
      [3, "written"],
      [4, "withdrawn"],
      [5, "started"],
    ]);
    db.close();
  } finally {
    folder.remove();
  }
});

// ---- Whether an outside item's answer is code ----------------------------------------------------------------------------------

test("an item done on an outside site says whether its answer is code; any other item says nothing", () => {
  const outside = ctx({ spec: { ...ctx().spec, workspace: "outside_site", checks: ["outside_verdict", "judge"], origin: "outside", url: "https://docs.example/list/p1", name: "P1" } });
  assert.match(problemsOf(out({ basis: "outside_site" }), outside), /codeAnswer: this item is done on an outside site/);
  assert.equal(problemsOf(out({ basis: "outside_site", codeAnswer: true }), outside), "");
  assert.equal(problemsOf(out({ basis: "outside_site", codeAnswer: false }), outside), "");
  assert.match(problemsOf(out({ codeAnswer: true }), ctx()), /codeAnswer must be null/);
});

/** A rig whose Binary search items are outside problems on the docs list, which the app can read; the writer gives `answer`. */
async function readableOutsideRig(answer: Answer, planned: Answer = {}) {
  const outsideItem = { origin: "outside", alsoUses: [], bank: null, name: "Search a list", url: `${LIST}/p1`, like: null, insight: "Notice that the list is sorted.", varies: null, modelledOn: null, workspace: "outside_site", checks: ["outside_verdict", "judge"], ...planned };
  const r = await practiceRig(
    {
      step1: () => goodStep1({ recipes: [{ concept: "binary-search", recipe: recipe({ workspaces: ["outside_site"], checks: ["outside_verdict", "judge"], sources: [LIST] }) }, { concept: "two-pointers", recipe: recipe() }] }),
      step2: (_s, _n, prompt) => {
        const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
        return goodStep2(entries, { "binary-search": { rungs: [{ kind: "plain", items: [outsideItem] }, { kind: "varied", items: [{ ...outsideItem, varies: "1.1" }] }] } });
      },
      itemReads: [`${LIST}/p1`],
      item: () => goodItem({ basis: "outside_site", ...answer }),
    },
    { writer: true },
  );
  await approvePlan(r);
  startConcept(r, "cd-02");
  r.planner.conceptStarted("cd-02");
  await r.planner.idle();
  await r.writer.idle();
  return r;
}

test("the writer decides for each outside item whether its answer is code, and the item and its screen keep it; a writer that does not say is sent back", async () => {
  const words = await readableOutsideRig({ codeAnswer: false });
  try {
    const item = waitingItem(db(words), entry(words, "binary-search").id)!;
    assert.deepEqual([item.content.workspace, item.content.codeAnswer, answersWithCode(item.content)], ["outside_site", false, false]);
    assert.equal(itemScreen(db(words), entry(words, "binary-search"), item).codeAnswer, false);
  } finally {
    words.dispose();
  }
  const code = await readableOutsideRig({ codeAnswer: true });
  try {
    const item = waitingItem(db(code), entry(code, "binary-search").id)!;
    assert.deepEqual([item.content.codeAnswer, itemScreen(db(code), entry(code, "binary-search"), item).codeAnswer], [true, true]);
  } finally {
    code.dispose();
  }
  const silent = await readableOutsideRig({ codeAnswer: null });
  try {
    assert.equal(waitingItem(db(silent), entry(silent, "binary-search").id), null);
    assert.match([...writeFailures(db(silent)).values()][0]?.message ?? "", /codeAnswer/);
  } finally {
    silent.dispose();
  }
});

test("an outside problem the app cannot read keeps the planner's word on whether its answer is code; an item that does not say counts as code", async () => {
  const said = await writtenRig({
    step2: (_s, _n, prompt) => {
      const entries = [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);
      const first = (goodStep2(entries) as { entries: { entry: string; rungs: { items: Answer[] }[] }[] }).entries.find((e) => e.entry === "binary-search");
      return goodStep2(entries, first === undefined ? {} : { "binary-search": { rungs: [{ kind: "plain", items: [{ ...first.rungs[0]!.items[0]!, codeAnswer: false }] }, first.rungs[1]!] } });
    },
  });
  try {
    const item = waitingItem(db(said), entry(said, "binary-search").id)!;
    assert.deepEqual([item.content.statement, item.content.codeAnswer], [null, false]);
    assert.equal(itemScreen(db(said), entry(said, "binary-search"), item).codeAnswer, false);
  } finally {
    said.dispose();
  }
  const silent = await writtenRig();
  try {
    const item = waitingItem(db(silent), entry(silent, "binary-search").id)!;
    assert.equal(item.content.codeAnswer, undefined);
    assert.equal(answersWithCode(item.content), true, "an item saved before the field asks for code, as it always did");
    assert.equal(itemScreen(db(silent), entry(silent, "binary-search"), item).codeAnswer, true);
  } finally {
    silent.dispose();
  }
});

// ---- The usage stop ----------------------------------------------------------------------------------------------------------

test("the usage stop holds the background writing; opening a row runs past it, and the writing goes on by itself when the window resets", async () => {
  const state = { five: 95 };
  let wakes = 0;
  const r = await practiceRig(
    {},
    {
      writer: true,
      usage: (f) =>
        new PlanUsage({
          db: f.study.db,
          clock: () => f.now.value,
          reader: async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: state.five, resets_at: "2026-11-25T00:30:00.000Z" }, seven_day: { utilization: 10, resets_at: "2099-11-29T08:00:00.000Z" } } }),
        }),
      schedule: () => {
        wakes += 1;
        return { cancel: () => undefined };
      },
    },
  );
  try {
    // Set up and the section's ladders follow the user's presses, so they run past the stop; the items are background work.
    r.planner.setUp("cd");
    await r.planner.idle();
    r.planner.approve("cd");
    for (const note of ["cd-02", "cd-03"]) startConcept(r, note);
    r.planner.planSection("cd", "Basics", "missing");
    r.planner.planSection("cd", "Patterns", "missing");
    await r.planner.idle();
    await r.writer.idle();
    assert.deepEqual(itemCalls(r), [], "no item is written at 95%");
    assert.equal(r.writer.status().held?.until, "2026-11-25T00:30:00.000Z");
    assert.match(r.writer.status().held?.text ?? "", /Your Claude usage is at 95%/);
    assert.ok(wakes >= 1, "a wake is set for the reset time");
    const rows = practicePage({ ...deps(r), writer: r.writer }, { sort: "best", subjects: null });
    assert.equal(rows.held?.items, rows.fresh.tier2.length, "the notice counts every row the stop holds");
    assert.equal(rows.fresh.tier2.every((x) => x.state === "paused"), true, "an item the stop holds shows as paused, not as being written");
    // Opening an entry asks for its item at once, past the stop (the page opens only written rows; this is the writer's own path).
    const opened = await r.writer.openItem(entry(r, "two-pointers").id);
    assert.equal(opened.ok, true);
    assert.deepEqual(itemCalls(r), ["item:Two pointers:1"]);
    // The window resets: the held entry (an outside problem with no call to make) is written by the queue by itself.
    state.five = 20;
    r.f.now.value = new Date("2026-11-25T01:00:00.000Z");
    r.writer.usageSettingsChanged();
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "binary-search").id) !== null, true);
    assert.equal(r.writer.status().held, null);
  } finally {
    r.dispose();
  }
});

// ---- The planner: Plan it now and Plan this section again ------------------------------------------------------------------

/** The entries a section call was asked for, read from its prompt. */
const askedFor = (prompt: string): string[] => [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);

test("Plan it now plans only the section's entries that have no ladder; Plan this section again plans every entry of the section again", async () => {
  const r = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) }, { writer: true });
  try {
    await approvePlan(r);
    for (const note of ["cd-02", "cd-03"]) {
      startConcept(r, note);
      r.planner.conceptStarted(note);
    }
    await r.planner.idle();
    const calls = (): string[][] => r.model.seen.filter((s) => s.prompt.includes('the section "Patterns"')).map((s) => askedFor(s.prompt));
    assert.deepEqual(calls(), [["two-pointers", "whole-searches"]]);
    // One entry loses its ladder; Plan it now asks only for it.
    db(r).prepare("DELETE FROM practice_rungs WHERE entry_id = ?").run(entry(r, "whole-searches").id);
    r.planner.planSection("cd", "Patterns", "missing");
    await r.planner.idle();
    assert.deepEqual(calls().at(-1), ["whole-searches"]);
    assert.equal(rungsOf(db(r), entry(r, "two-pointers").id).length, 2, "the other entry's ladder is left as it was");
    const before = rungsOf(db(r), entry(r, "two-pointers").id)[0]!.callId;
    // Plan this section again asks for both.
    r.planner.planSection("cd", "Patterns", "all");
    await r.planner.idle();
    assert.deepEqual(calls().at(-1), ["two-pointers", "whole-searches"]);
    assert.notEqual(rungsOf(db(r), entry(r, "two-pointers").id)[0]!.callId, before);
    assert.equal(sectionRun(db(r), "cd", "Patterns")?.status, "planned");
    await r.writer.idle();
  } finally {
    r.dispose();
  }
});

test("a ladder planned again keeps the entry's phase and rung number (inside the new ladder) and writes its waiting item again from the new rung", async () => {
  let rungsGiven = 2;
  const r = await practiceRig(
    {
      step2: (_s, _n, prompt) => {
        const entries = askedFor(prompt);
        const base = goodStep2(entries) as { entries: { rungs: unknown[] }[] };
        for (const e of base.entries) e.rungs = e.rungs.slice(0, rungsGiven);
        return base as unknown as Answer;
      },
    },
    { writer: true },
  );
  try {
    rungsGiven = 2;
    await approvePlan(r);
    for (const note of ["cd-02", "cd-03"]) {
      startConcept(r, note);
      r.planner.conceptStarted(note);
    }
    await r.planner.idle();
    await r.writer.idle();
    // Two pointers climbs to rung 2 and has its next item waiting (not started). Binary search is mastered.
    recordResult(deps(r), { itemId: waitingItem(db(r), entry(r, "two-pointers").id)!.id, outcome: "pass" });
    r.writer.afterResult(entry(r, "two-pointers").id);
    await r.writer.idle();
    const old = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.equal(old.rung, 2);
    tooEasy(deps(r), entry(r, "binary-search").id);
    tooEasy(deps(r), entry(r, "binary-search").id);
    assert.equal(entry(r, "binary-search").phase, "mastered");
    // The section's ladders are planned again, now with one rung each.
    rungsGiven = 1;
    r.planner.planSection("cd", "Patterns", "all");
    r.planner.planSection("cd", "Basics", "all");
    await r.planner.idle();
    await r.writer.idle();
    const two = entry(r, "two-pointers");
    assert.deepEqual([two.phase, two.rung], ["climbing", 1], "its phase is kept, its rung number clamped to the new ladder's length");
    assert.equal(itemsOfEntry(db(r), two.id).find((i) => i.id === old.id)?.state, "withdrawn", "the waiting item that was not started is withdrawn");
    const fresh = waitingItem(db(r), two.id)!;
    assert.notEqual(fresh.id, old.id);
    assert.equal(fresh.rung, 1, "and written again from the new rung");
    const bs = entry(r, "binary-search");
    assert.deepEqual([bs.phase, bs.rung], ["mastered", 1]);
    // A started item stays the entry's next item (PD-24).
    db(r).prepare("UPDATE practice_items SET state = 'started' WHERE id = ?").run(fresh.id);
    r.planner.planSection("cd", "Patterns", "all");
    await r.planner.idle();
    await r.writer.idle();
    assert.equal(waitingItem(db(r), two.id)?.id, fresh.id);
    void patchEntry;
    void entriesOf;
  } finally {
    r.dispose();
  }
});

// ---- Figures ---------------------------------------------------------------------------------------------------------

const GIVEN = "![A sorted row of twelve numbered boxes](figure:f1)";
const WORKED = "![The same row with each halving marked under it](figure:f2)";
const itemWithFigures = (): Answer =>
  goodItem({
    statement: `Given the sorted list below, say how many steps a halving search needs at most, and why.\n\n${GIVEN}`,
    reference: `Each step halves the range, so at most 4 steps are needed for 12 items: 12 to 6 to 3 to 2 to 1.\n\n${WORKED}`,
    figures: [
      { id: "f1", notice: "The twelve boxes are in order from left to right.", details: "12 boxes", hidden: "How many halvings there are." },
      { id: "f2", notice: "Each row under the list is half of the row above it.", details: "12, 6, 3, 2, 1", hidden: "" },
    ],
  });

test("a problem the app writes may have a figure in its statement and one in its solution, drawn before the item is kept", async () => {
  const m = model((figure) => picture(figure));
  let figures: Figures | undefined;
  const r = await practiceRig({ item: () => itemWithFigures() }, { writer: true, figures: (f) => (figures = rig(f.study, f.notes, m).figures) });
  try {
    await approvePlan(r);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    const [item] = itemsOfEntry(db(r), entry(r, "two-pointers").id);
    assert.ok(item !== undefined && item.content.statement?.endsWith(GIVEN) && item.content.reference?.endsWith(WORKED));
    assert.deepEqual(figures?.figuresOf(itemFigures(item.id)).map((f) => [f.id, f.state]), [["f1", "drawn"], ["f2", "drawn"]]);
    const asked = r.model.seen.find((q) => q.prompt.includes('"Two pointers"'))?.prompt ?? "";
    assert.match(asked, /FIGURES\nA new figure can be drawn for this item\./);

    // The figure writer reads the problem and its solution, knows which is seen when, and draws the solution's figure with the problem's in view.
    const drawing = (figure: string): string => m.query.seen.find((q) => q.prompt.includes(`(figure:${figure}) of the text`) && !q.prompt.startsWith("You drew"))?.prompt ?? "";
    assert.match(drawing("f1"), /This text is a Practice problem/);
    assert.match(drawing("f1"), /Shown after the learner hands in their work:\n\nEach step halves the range/);
    assert.match(drawing("f1"), /- What must stay hidden: How many halvings there are\./);
    assert.ok(drawing("f2").includes(picture("f1")));

    // A figure's line in the nudge is refused.
    const can = { canDraw: true, offers: [] };
    assert.equal(problemsOf(out(itemWithFigures()), ctx({ figures: can })), "");
    assert.match(problemsOf(out({ ...itemWithFigures(), nudge: `Look at this.\n\n${GIVEN}` }), ctx({ figures: can })), /A figure's line cannot stand in the nudge, a key point, the answer key or the code/);
    assert.match(problemsOf(out(itemWithFigures()), ctx()), /No new figure can be drawn now/);
  } finally {
    await figures?.stop();
    r.dispose();
  }
});

test("a problem whose figure cannot be drawn is written once more without one", async () => {
  let figures: Figures | undefined;
  const r = await practiceRig(
    { item: (_title, n) => (n === 1 ? itemWithFigures() : goodItem()) },
    { writer: true, figures: (f) => (figures = rig(f.study, f.notes, model(() => picture("BAD"))).figures) },
  );
  try {
    await approvePlan(r);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    assert.deepEqual(itemCalls(r), ["item:Two pointers:1", "item:Two pointers:1"]);
    const [item] = itemsOfEntry(db(r), entry(r, "two-pointers").id);
    assert.match(item?.content.statement ?? "", /^Given a sorted list of \d+ numbers/, "the item kept is the one written without a figure");
    assert.deepEqual(figures?.figuresOf(itemFigures(item?.id ?? 0)), []);
    const prompts = r.model.seen.filter((q) => q.prompt.includes('"Two pointers"')).map((q) => q.prompt);
    assert.match(prompts[1] ?? "", /FIGURES\nNo figure can be drawn now\. Write this item without one\./);
  } finally {
    await figures?.stop();
    r.dispose();
  }
});

// ---- What a key must be: printed by its code, typed on one line, matched by the app, to the precision asked ---------------------

test("a code_run key is the last line some clean run of the call printed; order and spaces around commas do not matter, digits do", () => {
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  const ran = (...lines: string[]): CodeRuns => {
    const runs = new CodeRuns();
    runs.attempted = lines.length;
    runs.succeeded = lines.length;
    runs.lastLines.push(...lines);
    return runs;
  };
  const withKey = (answerKey: string[]) => out({ answerKey, basis: "code_run" });
  assert.equal(problemsOf(withKey(["1157.63"]), { ...keyed, runs: ran("1157.63") }), "");
  assert.equal(problemsOf(withKey(["1157.63"]), { ...keyed, runs: ran("1157.63", "True") }), "", "a later run that only checks the answer does not undo it");
  assert.equal(problemsOf({ ...withKey(["-2", "2"]), answerKind: { kind: "values_any_order", several: false, form: null }, answerExample: "5, 8" }, { ...keyed, runs: ran("2,-2") }), "");
  assert.equal(problemsOf(withKey(["(2, 3)"]), { ...keyed, runs: ran("(2,3)") }), "");
  assert.match(problemsOf(withKey(["12.30"]), { ...keyed, runs: ran("12.3") }), /no run in this call that finished cleanly printed the key "12\.30" as its last line \(the last lines of your clean runs: "12\.3"\)/);
  assert.match(problemsOf(withKey(["1157.63"]), { ...keyed, runs: ran("") }), /\(nothing\)/);
});

test("a key the app cannot match as written is sent back; a key of several lines is kept, since a final answer may have lines", () => {
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  const mine = (answerKey: string[]) => out({ answerKey, basis: "writer_answer" });
  assert.equal(problemsOf({ ...mine(["x = 1\ny = 2"]), answerExample: "a = 5\nb = 6" }, keyed), "");
  assert.equal(problemsOf(mine(["$\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}$"]), keyed), "", "a matrix in LaTeX is one entry");
  assert.match(problemsOf(mine(["2,3", "4"]), keyed), /the app cannot match your own key, typed as "2,3, 4"/);
  assert.equal(problemsOf(mine(["(2,3)"]), keyed), "", "an ordered answer is one entry");
  assert.equal(problemsOf(mine(["salt and pepper"]), keyed), "", "one entry may hold any words");
});

test("how to answer is kept apart from the problem, never gives a key's value away, and the work to show is named exactly when it is marked", () => {
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  const marked = ctx({ spec: { ...ctx().spec, checks: ["answer_key", "judge"] } });
  const item = (over: Record<string, unknown>) => out({ answerKey: ["12"], basis: "writer_answer", ...over });
  assert.equal(problemsOf(item({ handIn: "Enter a matrix with Formula or Table." }), keyed), "");
  assert.match(problemsOf(item({ handIn: "Type 12 in the box." }), keyed), /handIn: it shows the key's value "12"/);
  // A number of one digit is how an answer is asked for as often as it is an answer: it is left alone.
  assert.equal(problemsOf(out({ answerKey: ["2"], basis: "writer_answer", handIn: "Give the count as a whole number, to 2 significant figures at most." }), keyed), "");
  // Any item done in the app may say how to answer; an item done elsewhere may not.
  assert.equal(problemsOf(out({ handIn: "Answer in three to five sentences." }), ctx()), "");
  assert.match(problemsOf(out({ handIn: "Type it in." }), ctx({ spec: { ...ctx().spec, workspace: "outside_site", checks: ["outside_verdict"] } })), /handIn: this item is not done in the app/);
  assert.match(problemsOf(item({}), marked), /showWork: this item marks the method as well as the final answer/);
  assert.equal(problemsOf(item({ showWork: "how the halving gives the count" }), marked), "");
  assert.match(problemsOf(item({ showWork: "the steps" }), keyed), /showWork: this item does not mark the method/);
});

test("the empty box gets an example only where the answer has a form to show", () => {
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  const item = (kind: string, answerKey: string[], answerExample: string | null) =>
    out({ statement: "Find the result for this problem.", basis: "writer_answer", answerKind: { kind, several: false, form: null }, answerKey, answerExample, answerEditor: { kind: "text" } });
  for (const [kind, key, example] of [
    ["quantity", ["24 km/h"], "7 m/s"],
    ["values_in_order", ["(2, 3)"], "(-1, 4)"],
    ["values_any_order", ["alder", "ash"], "birch, oak"],
    ["expression", ["y = 4x"], "b = 7a"],
    ["matrix", ["$\\begin{bmatrix}2 & 3\\end{bmatrix}$"], "$\\begin{bmatrix}7 & 9\\end{bmatrix}$"],
    ["table", ["```table\n| ash | 3 |\n```"], "```table\n| oak | 7 |\n```"],
    ["text", ["red\nblue"], "green\norange"],
  ] as [string, string[], string][]) {
    assert.match(problemsOf(item(kind, key, null), keyed), /answerExample: give a different problem/, kind);
    assert.equal(problemsOf(item(kind, key, example), keyed), "", kind);
  }
  for (const kind of ["number", "text", "meaning"]) {
    const key = [kind === "number" ? "42" : kind === "text" ? "silver" : "The cart slows down."];
    assert.equal(problemsOf(item(kind, key, null), keyed), "");
    assert.match(problemsOf(item(kind, key, "7"), keyed), /needs no example/);
  }
  assert.match(problemsOf(out({ answerExample: "3 m" }), ctx()), /answerExample: this item asks for no final answer/);
  assert.equal(itemOutputSchema.safeParse(goodItem({ answerExample: "   " })).success, false);
  assert.match(PRACTICE_WRITER_BRIEF, /answerExample appears in grey inside the empty final answer box/);
  assert.match(PRACTICE_WRITER_BRIEF, /handIn .*only for a detail the box and answerExample cannot show/);
});

test("an example cannot give away a coordinate, a key entry or an answer word, and may keep what the question gives", () => {
  const keyed = ctx({ spec: { ...ctx().spec, workspace: "paper", checks: ["answer_key"] } });
  const point = out({ statement: "Find the point where x + y = 10 and x - y = 14.", answerKey: ["(12, -2)"], basis: "writer_answer", answerKind: { kind: "values_in_order", several: false, form: null } });
  for (const answerExample of ["(12.0, 7)", "(5, −2)", "(-2, 8)", "(12,345)"]) assert.match(problemsOf({ ...point, answerExample }, keyed), /answerExample: it shows a value from the answer key/);
  assert.equal(problemsOf({ ...point, answerExample: "(112, 24)" }, keyed), "", "whole numbers, not substrings");
  assert.equal(problemsOf({ ...point, answerExample: "(10, 8)" }, keyed), "", "a number of the problem's own is not the answer");
  const speed = out({ statement: "A train covers 90 km in 5 hours. Give its average speed in km/h.", answerKey: ["18 km/h"], basis: "writer_answer", answerKind: { kind: "quantity", several: false, form: null } });
  assert.equal(problemsOf({ ...speed, answerExample: "45 km/h" }, keyed), "", "the unit the question asks for");
  assert.match(problemsOf({ ...speed, answerKey: ["18 knots"], answerExample: "45 knots" }, keyed), /answer word "knots"/);
  assert.match(problemsOf({ ...point, answerExample: "(5, 8)", handIn: "Start with 12." }, keyed), /handIn: it shows the key's value "12"/);
  assert.equal(problemsOf({ ...point, answerKey: ["x = 12\ny = -2"], answerExample: "x = 3\ny = -8" }, keyed), "", "given labels can be the same");
  assert.match(problemsOf({ ...point, answerKey: ["x = 12\ny = -2"], answerExample: "x = 3, y = -8" }, keyed), /same line breaks/);
  assert.match(problemsOf({ ...point, answerKey: ["café noir", "thé vert"], answerKind: { kind: "values_any_order", several: false, form: null }, answerExample: "jus, THÉ glacé" }, keyed), /answer word "thé"/);
  assert.match(problemsOf({ ...point, answerKey: ["(A, B)"], answerExample: "(C, B)" }, keyed), /answer word "b"/);
});

test("the item writer replaces a revealing example in the same call and saves only the safe example for the screen", async () => {
  const spec = { ...ctx().spec, checks: ["answer_key"] };
  const r = await writtenRig({
    step1: () => goodStep1({ recipes: [{ concept: "binary-search", recipe: recipe({ workspaces: ["outside_site", "text_box"], checks: ["outside_verdict", "judge"], sources: [LIST] }) }, { concept: "two-pointers", recipe: recipe({ checks: ["answer_key"] }) }] }),
    step2: (_section, _n, prompt) => goodStep2(askedFor(prompt), { "two-pointers": { rungs: [{ kind: "plain", items: [spec] }, { kind: "varied", items: [{ ...spec, varies: "1.1" }] }] } }),
    item: (_title, n) => goodItem({
      statement: "Which pair in the sorted list 5, 7, 9 adds up to 16?",
      answerKey: ["(7, 9)"],
      answerKind: { kind: "values_in_order", several: false, form: null },
      answerEditor: { kind: "text" },
      answerExample: n === 1 ? "(3, 9)" : "(3, 8)",
      basis: "writer_answer",
    }),
  });
  try {
    const skill = entry(r, "two-pointers");
    const item = waitingItem(db(r), skill.id)!;
    assert.equal(item.content.answerExample, "(3, 8)");
    assert.equal(itemCalls(r).length, 1);
    const screen = itemScreen(db(r), skill, item);
    assert.deepEqual([screen.answerExample, screen.handIn, screen.work.finalAnswer], ["(3, 8)", null, ""]);
    assert.ok(!JSON.stringify(screen).includes("(7, 9)"));
  } finally {
    r.dispose();
  }
});

test("an item that asks for a final answer says what kind of answer its key is, and several entries are values in any order", () => {
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  const item = (answerKey: string[], answerKind: unknown) => out({ answerKey, answerKind, basis: "writer_answer" });
  assert.match(problemsOf(item(["4"], null), keyed), /answerKind: this item asks for a final answer, so say what kind/);
  assert.equal(problemsOf(item(["4"], { kind: "number", several: false, form: null }), keyed), "");
  assert.match(problemsOf(item(["2", "3"], { kind: "number", several: false, form: null }), keyed), /the key has 2 entries.*values_any_order/);
  assert.equal(problemsOf({ ...item(["2", "3"], { kind: "values_any_order", several: false, form: null }), answerExample: "5, 8" }, keyed), "");
  assert.match(problemsOf(item(["2"], { kind: "values_any_order", several: false, form: null }), keyed), /values_any_order is for a key of several entries/);
  assert.equal(problemsOf({ ...item(["(2, 3)"], { kind: "values_in_order", several: false, form: "the point as (x, y)" }), answerExample: "(-1, 4)" }, keyed), "");
  // An item that asks for none needs none, and one given is not kept.
  assert.equal(problemsOf(out({ answerKind: null }), ctx()), "");
});

test("a key's decimal places are the ones its form asks for, when it says so plainly", () => {
  const keyed = ctx({ spec: { ...ctx().spec, checks: ["answer_key"] } });
  const asked = "A deposit of $1,000 earns 5% a year, added once a year, for 3 years. What is the balance in dollars, rounded to 2 decimal places at the end?";
  const form = "a number in dollars, rounded to 2 decimal places at the end";
  const item = (answerKey: string[], f: string | null = form) => out({ statement: asked, answerKey, answerKind: { kind: "number", several: false, form: f }, basis: "writer_answer" });
  assert.equal(problemsOf(item(["1157.63"]), keyed), "");
  assert.match(problemsOf(item(["1157.6"]), keyed), /the key "1157\.6" has 1 decimal place, but its form asks for 2/);
  assert.match(problemsOf(item(["1158"]), keyed), /has 0 decimal places, but its form asks for 2/);
  // Not checked: a problem served in its own words, a form that says nothing of it, significant figures, rounding along the way,
  // several values, words.
  assert.equal(problemsOf(item(["1157.6"]), { ...keyed, savedStatement: asked }), "");
  assert.equal(problemsOf(item(["1157.6"], null), keyed), "");
  assert.equal(problemsOf(item(["1157.6"], form.replace("2 decimal places", "5 significant figures")), keyed), "");
  assert.equal(problemsOf(item(["36"], "the number of payments, each rounded to 2 decimal places"), keyed), "");
  assert.equal(problemsOf({ ...item(["1157.6", "2"]), answerKind: { kind: "values_any_order", several: false, form }, answerExample: "8.32, 9.56" }, keyed), "");
  assert.equal(problemsOf(item(["about a thousand"]), keyed), "");
  assert.deepEqual(
    ["to two decimal places.", "to 3 decimal places", "to 1 decimal place.", "to the nearest cent.", "2 decimal places, or 3 decimal places", "Line one: 2 decimal places.\nLast line."].map(statedDecimalPlaces),
    [2, 3, 1, null, null, null],
  );
});

test("a variant that repeats the problem it varies, word for word, is sent back; a problem served in its own words is not", () => {
  const earlier = "Given a sorted list of 12 numbers,  say how many steps\na halving search needs at most, and why.";
  const same = out({ statement: "Given a sorted list of 12 numbers, say how many steps a halving search needs at most, and why." });
  assert.match(problemsOf(same, ctx({ earlier: [earlier] })), /it repeats, word for word, a problem it varies, replaces or is modelled on/);
  assert.match(problemsOf(same, ctx({ earlier: [earlier.replace("list", "li\u200Bst").replace("say", "\u0088 say")] })), /it repeats, word for word/);
  assert.equal(problemsOf(out({ statement: "Given a sorted list of 40 numbers, say how many steps a halving search needs at most, and why." }), ctx({ earlier: [earlier] })), "");
  assert.equal(problemsOf(same, ctx({ earlier: [earlier], savedStatement: earlier })), "");
});

/** A writer's input for an app-written text-box problem with nothing else around it. */
function writerInputFor(over: Partial<PracticeWriterInput> = {}): PracticeWriterInput {
  return {
    subject: { code: "cd", name: "Coding" },
    entry: { key: "binary-search", title: "Binary search", kind: "skill", phase: "new", rung: 1, rungCount: 2, rungKind: "plain", slot: 1, itemsOnRung: 1 },
    spec: { origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] },
    recipeReason: null,
    bank: null,
    variantOf: null,
    varies: null,
    concept: null,
    needs: [],
    prerequisites: [],
    recent: [],
    assessment: null,
    weak: [],
    aboutMe: "",
    goal: "",
    broken: { problems: [], links: [] },
    codeLanguage: null,
    readFrom: null,
    ...over,
  };
}

test("the request names the bases the item may use, whether run_code is there, and how its final answer is asked for", () => {
  const input = writerInputFor({ spec: { ...writerInputFor().spec, checks: ["answer_key", "judge"] } });
  const withTool = practiceWriterPrompt(input, NO_FIGURES, true);
  assert.match(withTool, /- The basis to use: code_run or writer_answer\./);
  assert.match(withTool, /- You have run_code in this call\./);
  assert.match(withTool, /and the judge marks the part of their working named in showWork\./);
  assert.match(withTool, /- The statement holds the problem and ends with its question; handIn says how to answer: the answer's parts, its form and its requirements\. Choose the answer box in answerEditor\./);
  assert.match(withTool, /- Follow the answerExample rule for the empty box\.\n/);
  const unmarked = practiceWriterPrompt({ ...input, spec: { ...input.spec, checks: ["answer_key"] } }, NO_FIGURES, true);
  assert.match(unmarked, /Their working is optional, so showWork is null\./);
  const without = practiceWriterPrompt(input, NO_FIGURES, false);
  assert.match(without, /- The basis to use: writer_answer\./);
  assert.match(without, /- There is no run_code in this call, so the key rests on your own working\./);
  // A problem kept in its own words keeps them, and no new figure.
  const fixed = practiceWriterPrompt({ ...input, readFrom: "https://docs.example/list/p1" }, NO_FIGURES, true);
  assert.match(fixed, /- The problem's own words stay as they are\. Give the key for the answer those words ask for/);
  assert.match(fixed, /Follow the answerExample rule/);
  assert.doesNotMatch(fixed, /The statement holds the problem and its requirements/);
  assert.match(fixed, /FIGURES\nThe problem keeps its own material\. Ask for no new figure\./);
  // It ends by asking for the problem to be read beside the working and the key.
  assert.match(withTool, /read the problem the learner will get beside your working and your key, and correct anything that disagrees\. Then give the finished item by calling write_practice_item once\.$/);
});

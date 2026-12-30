// What a problem the app writes may need, and how its method counts (item-writer.ts, judge.ts): the writer is given the course's other
// ideas, those not learned yet under a heading of their own, and names the ones its answer needs; one not learned yet sends the problem
// back. A judged item whose statement requires a method passes only when the work covers the key point that names it. Every model call
// is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkContest, type ContestOutput } from "../src/core/practice/contest.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { checkItemOutput, practiceWriterPrompt, type CourseIdeas, type ItemCheckContext, type ItemOutput, type PracticeWriterInput } from "../src/core/practice/item-writer.ts";
import { attemptsOf, itemsOfEntry, waitingItem } from "../src/core/practice/items.ts";
import { judgedPass, methodShown } from "../src/core/practice/judge.ts";
import { recordedNeeds } from "../src/core/practice/partners.ts";
import { recordResult, tooEasy } from "../src/core/practice/rules.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { NO_FIGURES } from "../src/core/figures/asks.ts";
import type { ItemSpec } from "../src/shared/practice.ts";
import { capstone, goodItem, goodStep1, goodStep2, goodVerdict, practiceRig, startConcept, writtenRig, approvePlan, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";

const db = (r: PracticeRig) => r.f.study.db;
const deps = (r: PracticeRig) => ({ db: db(r), clock: () => r.f.now.value });
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const itemCalls = (r: PracticeRig): string[] => r.calls.filter((c) => c.startsWith("item:"));
const lastPrompt = (r: PracticeRig, about: string): string => r.model.seen.filter((s) => s.prompt.includes(about)).at(-1)?.prompt ?? "";

const OPEN_HEADING = "THE COURSE'S OTHER IDEAS THE LEARNER HAS (learned, or this skill builds on them; name in alsoUses each one finding the answer needs)";
const UNLEARNED_HEADING = "THE COURSE'S IDEAS THE LEARNER HAS NOT LEARNED YET (neither reading the problem nor finding the answer needs one of these, its terms and its notation included, even where a note above uses it)";

// ---- The course's other ideas ------------------------------------------------------------------------------------------

test("a problem the app writes is given the course's ideas not learned yet under a heading of their own; naming one sends it back, and the problem kept records what it needs", async () => {
  // Only Two pointers is started. Its note builds on Binary search, which is not started, so that idea is given as the learner's;
  // Hash map is neither started nor built on, so it is not learned yet.
  const r = await practiceRig({ item: (title, n) => (title === "Two pointers" ? goodItem({ alsoUses: n === 1 ? ["hash-map"] : ["binary-search"] }) : goodItem()) }, { writer: true });
  try {
    await approvePlan(r);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    const prompt = lastPrompt(r, 'the skill "Two pointers"');
    assert.ok(prompt.includes(`${OPEN_HEADING}\n- binary-search: Binary search\n`), "an idea the skill's note builds on is the learner's");
    assert.ok(prompt.includes(`${UNLEARNED_HEADING}\n- hash-map: Hash map\n`), "an idea neither learned nor built on is listed apart");
    assert.doesNotMatch(prompt, /- two-pointers: Two pointers/, "the skill itself is in neither list");
    assert.deepEqual(itemCalls(r), ["item:Two pointers:1"], "the refused answer was sent back inside the same call");
    const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual(item.content.alsoUses, ["binary-search"], "the first answer needed Hash map and was refused");
    assert.deepEqual(recordedNeeds(db(r), entry(r, "two-pointers"), item), ["binary-search"]);
    assert.deepEqual((item.input as PracticeWriterInput).courseIdeas, { open: [{ key: "binary-search", title: "Binary search" }], unlearned: [{ key: "hash-map", title: "Hash map" }] }, "the item keeps what it was written from");
  } finally {
    r.dispose();
  }
});

/** The check context of a plain written problem, with the course's other ideas. */
function ideasCtx(ideas: CourseIdeas | undefined, over: Partial<ItemCheckContext> = {}): ItemCheckContext {
  return {
    spec: { origin: "written", bank: null, name: null, url: null, like: "x", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] },
    readFrom: null,
    hasSourceSolution: false,
    codeLanguage: null,
    reads: new PageReads(),
    runs: undefined,
    ...(ideas === undefined ? {} : { courseIdeas: ideas }),
    ...over,
  };
}

const withIdeas = (over: Answer): ItemOutput => ({ ...(goodItem() as unknown as ItemOutput), ...over });

const IDEAS: CourseIdeas = {
  open: [
    { key: "matrix-addition", title: "Matrix addition" },
    { key: "transpose", title: "Transpose" },
  ],
  unlearned: [{ key: "determinants", title: "Determinants" }],
};

test("code checks the ideas a written problem names: always named, each from the lists, never one not learned yet, and a mixed problem still uses an offered skill", () => {
  assert.deepEqual(checkItemOutput(withIdeas({ alsoUses: [] }), ideasCtx(IDEAS)), [], "a problem may need none");
  assert.deepEqual(checkItemOutput(withIdeas({ alsoUses: ["transpose"] }), ideasCtx(IDEAS)), []);
  assert.match(checkItemOutput(withIdeas({ alsoUses: null }), ideasCtx(IDEAS)).join(" "), /alsoUses: name, by key, the course's other ideas that finding the answer needs/);

  const late = checkItemOutput(withIdeas({ alsoUses: ["transpose", "determinants"] }), ideasCtx(IDEAS)).join(" ");
  assert.match(late, /finding the answer needs "Determinants" \(determinants\), which the learner has not learned yet\. Change the problem so that it does without that idea/);
  assert.match(checkItemOutput(withIdeas({ alsoUses: ["eigenvalues"] }), ideasCtx(IDEAS)).join(" "), /"eigenvalues" is not one of the course's other ideas/);

  // A mixed problem may name any idea the learner has, and at least one of them is a skill offered for it.
  const mixed = ideasCtx(IDEAS, { mixedOffers: ["matrix-addition"], rungKind: "mixed" });
  assert.match(checkItemOutput(withIdeas({ alsoUses: ["transpose"] }), mixed).join(" "), /this is a mixed problem, so it uses at least one other skill the learner has started/);
  assert.deepEqual(checkItemOutput(withIdeas({ alsoUses: ["transpose", "matrix-addition"] }), mixed), []);

  // With no list of ideas (a capstone, a problem the app does not write, a course with no list), nothing is asked.
  assert.deepEqual(checkItemOutput(withIdeas({ alsoUses: null }), ideasCtx(undefined)), []);
});

test("the request lists the course's ideas only when it has them; a capstone is given none and names none", async () => {
  const input: PracticeWriterInput = {
    subject: { code: "la", name: "Linear algebra" },
    entry: { key: "matrix-multiplication", title: "Matrix multiplication", kind: "skill", phase: "new", rung: 1, rungCount: 2, rungKind: "plain", slot: 1, itemsOnRung: 1 },
    spec: ideasCtx(undefined).spec,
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
  };
  const listed = practiceWriterPrompt({ ...input, courseIdeas: { open: [], unlearned: IDEAS.unlearned } }, NO_FIGURES);
  assert.ok(listed.includes(`${OPEN_HEADING}\n(None.)\n`));
  assert.ok(listed.includes(`${UNLEARNED_HEADING}\n- determinants: Determinants\n`));
  const none = practiceWriterPrompt(input, NO_FIGURES);
  assert.ok(!none.includes(OPEN_HEADING) && !none.includes(UNLEARNED_HEADING));

  const r = await practiceRig({ step1: () => goodStep1({ capstones: [capstone()], noCapstones: null }) }, { writer: true });
  try {
    await approvePlan(r);
    for (const note of ["cd-02", "cd-03"]) {
      startConcept(r, note);
      r.planner.conceptStarted(note);
    }
    await r.planner.idle();
    await r.writer.idle();
    for (const key of ["binary-search", "binary-search", "two-pointers", "two-pointers"]) tooEasy(deps(r), entry(r, key).id);
    r.writer.rescan();
    await r.writer.idle();
    assert.ok(waitingItem(db(r), entry(r, "whole-searches").id), "the capstone is written");
    const prompt = lastPrompt(r, 'the capstone "Whole searches"');
    assert.ok(!prompt.includes(OPEN_HEADING) && !prompt.includes(UNLEARNED_HEADING));
  } finally {
    r.dispose();
  }
});

test("a problem on a rung that is not mixed carries its ideas without being taken for a mixed one: its variant is offered no skills and needs none", async () => {
  const r = await writtenRig({ item: (title, n) => (title === "Two pointers" && n === 1 ? goodItem({ alsoUses: ["binary-search"] }) : goodItem()) });
  try {
    const first = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual(first.content.alsoUses, ["binary-search"]);
    recordResult(deps(r), { itemId: first.id, outcome: "miss" });
    r.writer.afterResult(entry(r, "two-pointers").id);
    await r.writer.idle();
    const variant = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual([variant.kind, variant.rung, variant.variantOf], ["variant", 1, first.id]);
    const prompt = lastPrompt(r, 'the skill "Two pointers"');
    assert.doesNotMatch(prompt, /THE OTHER SKILLS THIS MIXED PROBLEM MAY USE/);
    assert.deepEqual(variant.content.alsoUses, [], "a written problem that needs no other idea records an empty list");
    assert.deepEqual(recordedNeeds(db(r), entry(r, "two-pointers"), variant), []);
    assert.equal(itemsOfEntry(db(r), entry(r, "two-pointers").id).length, 2);
  } finally {
    r.dispose();
  }
});

const entriesIn = (prompt: string): string[] => [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);

test("the variant of a mixed problem is offered the skills it used to mix with, never another idea the problem needed", async () => {
  const mixed: Answer = { origin: "written", bank: null, name: null, url: null, like: "Two pointers together with an earlier skill.", insight: "Notice the input is sorted.", varies: null, modelledOn: null, alsoUses: [], workspace: "text_box", checks: ["judge"] };
  const r = await practiceRig(
    {
      step2: (_s, _n, prompt) => goodStep2(entriesIn(prompt), { "two-pointers": { rungs: [{ kind: "mixed", items: [mixed] }] } }),
      item: (title, n) => (title === "Two pointers" ? goodItem({ alsoUses: n === 1 ? ["binary-search", "hash-map"] : ["binary-search"] }) : goodItem()),
    },
    { writer: true },
  );
  try {
    await approvePlan(r);
    // Hash map is an idea the learner has started, and not a skill of the course's Practice.
    for (const note of ["cd-01", "cd-02", "cd-03"]) {
      startConcept(r, note);
      r.planner.conceptStarted(note);
    }
    await r.planner.idle();
    await r.writer.idle();
    const first = waitingItem(db(r), entry(r, "two-pointers").id)!;
    assert.deepEqual(first.content.alsoUses, ["binary-search", "hash-map"]);
    recordResult(deps(r), { itemId: first.id, outcome: "miss" });
    r.writer.afterResult(entry(r, "two-pointers").id);
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.variantOf, first.id);
    const prompt = lastPrompt(r, 'the skill "Two pointers"');
    assert.match(prompt, /THE OTHER SKILLS THIS MIXED PROBLEM MAY USE \(the learner has started these\)\n- binary-search: Binary search\n\n/);
    assert.ok(prompt.includes(`${OPEN_HEADING}\n- hash-map: Hash map\n- binary-search: Binary search\n`), "the idea stays open to the problem as one it may need");
  } finally {
    r.dispose();
  }
});

// ---- The method, when the method is the skill --------------------------------------------------------------------------

const FIVE_POINTS = ["States the sorted order is what is used.", "Moves two indexes in from the ends.", "Moves the index that overshoots.", "Stops when the indexes meet.", "Gives the pair found."];

test("code checks the key point a judged item names as its required method: a point it has, on a judged item, never on a disguised or mixed rung", () => {
  const out = (methodPoint: number | null): ItemOutput => withIdeas({ keyPoints: FIVE_POINTS, methodPoint });
  assert.deepEqual(checkItemOutput(out(2), ideasCtx(undefined)), []);
  assert.deepEqual(checkItemOutput(out(null), ideasCtx(undefined)), [], "an item that requires no method names none");
  assert.match(checkItemOutput(out(6), ideasCtx(undefined)).join(" "), /methodPoint: there is no key point 6\. .* from 1 to 5\./);
  const ticked: ItemSpec = { ...ideasCtx(undefined).spec, workspace: "paper", checks: ["ticks"] };
  assert.match(checkItemOutput(out(2), ideasCtx(undefined, { spec: ticked })).join(" "), /methodPoint: this item is not judged, so methodPoint is null\./);
  assert.match(checkItemOutput(out(2), ideasCtx(undefined, { rungKind: "disguised" })).join(" "), /methodPoint: on a disguised rung the problem does not name its method/);
});

test("a judged item that requires a method passes only when the work covers the key point that names it: 4 of 5 points without it is not yet", async () => {
  const verdict = (missed: number): Answer => goodVerdict({ verdicts: FIVE_POINTS.map((_, i) => ({ point: i + 1, covered: i + 1 !== missed, why: `Reason ${i + 1}.` })) });
  for (const c of [{ missed: 2, pass: false }, { missed: 5, pass: true }]) {
    const r = await writtenRig({ item: (title) => (title === "Two pointers" ? goodItem({ keyPoints: FIVE_POINTS, methodPoint: 2 }) : goodItem()), judge: () => verdict(c.missed) });
    try {
      const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
      assert.equal(item.content.methodPoint, 2, "the item keeps the key point that names its method");
      const doing = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
      doing.saveWork(item.id, { code: "Start at both ends and move inward until the sum matches." });
      assert.equal((await doing.submit(item.id)).ok, true);
      assert.match(lastPrompt(r, "THE KEY POINTS (tick each by its number)"), /\n2\. Moves two indexes in from the ends\. \(the method the problem requires\)\n3\. /);
      const attempt = attemptsOf(db(r), entry(r, "two-pointers").id)[0]!;
      assert.equal(attempt.score, 0.8);
      assert.equal(attempt.countedAs, c.pass ? "pass" : "miss", `key point ${c.missed} missed`);
      assert.equal(attempt.verdict, c.pass ? "Passed: 4 of 5 key points" : "Not yet: 4 of 5 key points, without the method the problem asks for");
    } finally {
      r.dispose();
    }
  }
});

test("the pass rule and a contest need the method's key point covered; an item that requires no method passes on its points alone", () => {
  assert.equal(judgedPass(0.8, false), true);
  assert.equal(judgedPass(0.8, false, false), false);
  const covered = (n: number): boolean => n !== 2;
  assert.equal(methodShown({ methodPoint: 2 }, covered), false);
  assert.equal(methodShown({ methodPoint: 3 }, covered), true);
  assert.equal(methodShown({}, covered), true);

  const change = (missed: number): ContestOutput => ({ decision: "change", reason: "The work covers it.", verdicts: FIVE_POINTS.map((_, i) => ({ point: i + 1, covered: i + 1 !== missed, why: "" })), passes: null, slower: false });
  assert.match(checkContest(change(2), { points: 5, speed: false, methodPoint: 2 }).join(" "), /the work still does not pass \(80% of the points, the point marked as the method the problem requires among them/);
  assert.deepEqual(checkContest(change(5), { points: 5, speed: false, methodPoint: 2 }), []);
  assert.deepEqual(checkContest(change(2), { points: 5, speed: false }), [], "with no method required, 4 of 5 passes");
});

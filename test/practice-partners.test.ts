// What a Practice problem needs from the course's other skills (partners.ts): a mixed problem the app writes waits until an earlier
// skill is started and names the started skills it uses; a problem the app does not write waits until every concept it needs is
// started; a variant never waits; a skill with no earlier skill in the course is written from the skill alone. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemsOfEntry, waitingItem, writeFailures } from "../src/core/practice/items.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import type { PracticeRow } from "../src/shared/practice-lists.ts";
import { approvePlan, goodItem, goodStep1, goodStep2, practiceRig, startConcept, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";

const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const itemCalls = (r: PracticeRig): string[] => r.calls.filter((c) => c.startsWith("item:"));
const entriesIn = (prompt: string): string[] => [...prompt.matchAll(/^- ([a-z0-9-]+): .* \((?:a skill|a capstone)\)$/gm)].map((m) => m[1] as string);

/** Every row of the Practice page, whichever list it is on. */
function rowOf(r: PracticeRig, key: string): PracticeRow | undefined {
  const view = practicePage({ db: db(r), clock: () => r.f.now.value, writer: r.writer }, { sort: "best", subjects: null });
  const rows = [view.fresh, view.inProgress, view.due].flatMap((l) => [...l.tier1.flatMap((g) => g.rows), ...l.tier2]);
  return [...rows, ...view.mastered].find((x) => x.key === key);
}

/** A ladder of one mixed rung for Two pointers (the course's later skill), with this item; the other entries keep the usual ladder. */
const mixedLadder = (item: Answer) => (_section: string, _n: number, prompt: string) =>
  goodStep2(entriesIn(prompt), { "two-pointers": { rungs: [{ kind: "mixed", items: [item] }] } });

const writtenMixed: Answer = {
  origin: "written",
  bank: null,
  name: null,
  url: null,
  like: "A problem that needs two pointers together with an earlier skill.",
  insight: "Notice that the input is sorted.",
  varies: null,
  modelledOn: null,
  workspace: "text_box",
  checks: ["judge"],
};

test("a mixed problem the app writes waits until an earlier skill is started, then names the started skills it uses", async () => {
  const r = await practiceRig(
    { step2: mixedLadder(writtenMixed), item: (title, n) => (title === "Two pointers" ? goodItem({ alsoUses: n === 1 ? ["hash-map"] : ["binary-search"] }) : goodItem()) },
    { writer: true },
  );
  try {
    await approvePlan(r);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    assert.deepEqual(itemCalls(r), [], "no earlier skill is started, so nothing is written");
    const row = rowOf(r, "two-pointers");
    assert.equal(row?.state, "waiting_for_skill");
    assert.match(row?.note ?? "", /mixes this skill with one that comes earlier in the course/);
    assert.equal(writeFailures(db(r)).has(entry(r, "two-pointers").id), false, "a wait is not a failure");
    assert.equal(entry(r, "two-pointers").phase, "new", "no miss and no mastery while it waits");

    // Binary search is started: the queue looks again, and the mixed problem is written with it.
    startConcept(r, "cd-02");
    r.writer.rescan();
    await r.writer.idle();
    assert.deepEqual(itemCalls(r).filter((c) => c.startsWith("item:Two pointers")), ["item:Two pointers:1"]);
    const item = waitingItem(db(r), entry(r, "two-pointers").id);
    assert.deepEqual(item?.content.alsoUses, ["binary-search"], "the first answer named a skill that was not offered, and was refused");
    const prompt = r.model.seen.filter((q) => q.prompt.includes('the skill "Two pointers"')).at(-1)?.prompt ?? "";
    assert.match(prompt, /THE OTHER SKILLS THIS MIXED PROBLEM MAY USE \(the learner has started these\)\n- binary-search: Binary search/);
    assert.equal(rowOf(r, "two-pointers")?.state, "ready");
  } finally {
    r.dispose();
  }
});

test("a bank problem waits until every concept it uses is started", async () => {
  const fixed: Answer = { ...writtenMixed, origin: "bank", bank: "two-sum", like: null };
  const r = await practiceRig(
    {
      step1: () => goodStep1({ bank: (goodStep1()["bank"] as Answer[]).map((b) => ({ ...b, skills: ["two-pointers", "binary-search"] })) }),
      step2: mixedLadder(fixed),
    },
    { writer: true },
  );
  try {
    await approvePlan(r);
    startConcept(r, "cd-03");
    r.planner.conceptStarted("cd-03");
    await r.planner.idle();
    await r.writer.idle();
    assert.equal(itemsOfEntry(db(r), entry(r, "two-pointers").id).length, 0, "the problem the app cannot read is not made either");
    assert.match(rowOf(r, "two-pointers")?.note ?? "", /Its next problem also uses “Binary search”\. It opens once you start that concept\./);
    assert.equal((await r.writer.openItem(entry(r, "two-pointers").id)).ok, false, "a press does not open it");
    startConcept(r, "cd-02");
    r.writer.rescan();
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.spec.bank, "two-sum");
  } finally {
    r.dispose();
  }
});

test("the earliest skill of a course has no earlier skill to mix with, so its mixed problem is written from the skill alone", async () => {
  const r = await practiceRig({ step2: (_s, _n, prompt) => goodStep2(entriesIn(prompt), { "binary-search": { rungs: [{ kind: "mixed", items: [writtenMixed] }] } }) }, { writer: true });
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    assert.deepEqual(itemCalls(r), ["item:Binary search:1"]);
    const prompt = r.model.seen.find((q) => q.prompt.includes('the skill "Binary search"'))?.prompt ?? "";
    assert.match(prompt, /None: the course has no earlier skill, so write the problem from this skill alone/);
  } finally {
    r.dispose();
  }
});

test("code checks a mixed problem's skills: at least one, each one offered", () => {
  const ctx = (offers: string[]): ItemCheckContext => ({
    spec: { origin: "written", bank: null, name: null, url: null, like: "x", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["judge"] },
    readFrom: null,
    hasSourceSolution: false,
    codeLanguage: null,
    reads: new PageReads(),
    runs: undefined,
    mixedOffers: offers,
  });
  const out = (alsoUses: string[] | null): ItemOutput => ({ ...(goodItem() as unknown as ItemOutput), alsoUses });
  assert.deepEqual(checkItemOutput(out(["matrix-addition"]), ctx(["matrix-addition", "matrix-multiplication"])), []);
  assert.match(checkItemOutput(out(null), ctx(["matrix-addition"])).join(" "), /uses at least one other skill/);
  assert.match(checkItemOutput(out(["transpose"]), ctx(["matrix-addition"])).join(" "), /"transpose" is not one of the skills the learner has started/);
  assert.deepEqual(checkItemOutput(out(null), ctx([])), [], "with nothing offered, nothing is asked");
});

test("on a rung that is not mixed, a bank problem that also needs a concept the user has not started becomes a problem the app writes on the same idea", async () => {
  const plainBank: Answer = { ...writtenMixed, origin: "bank", bank: "two-sum", like: null };
  const r = await practiceRig(
    {
      step1: () => goodStep1({ bank: (goodStep1()["bank"] as Answer[]).map((b) => ({ ...b, skills: ["binary-search", "two-pointers"] })) }),
      step2: (_s, _n, prompt) => goodStep2(entriesIn(prompt), { "binary-search": { rungs: [{ kind: "plain", items: [plainBank] }] } }),
    },
    { writer: true },
  );
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    const item = waitingItem(db(r), entry(r, "binary-search").id);
    assert.deepEqual([item?.spec.origin, item?.spec.bank, item?.spec.modelledOn], ["written", null, "two-sum"], "the climb does not stall on the later concept");
    assert.match(item?.spec.like ?? "", /also needs a concept the learner has not started; use only this skill and what it builds on/);
  } finally {
    r.dispose();
  }
});

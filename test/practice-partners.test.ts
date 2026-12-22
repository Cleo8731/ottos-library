// What a Practice problem needs from the course's other skills (partners.ts): a mixed problem the app writes waits until an earlier
// skill is started and names the started skills it uses; a problem the app does not write waits until every concept it needs is
// started; a variant never waits; a skill with no earlier skill in the course is written from the skill alone. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemsOfEntry, waitingItem, writeFailures } from "../src/core/practice/items.ts";
import { practicePage } from "../src/core/practice/lists.ts";
import { checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { bankOf, entryByKey, rungsOf, saveBankProblem } from "../src/core/practice/store.ts";
import type { PlanBankProblem } from "../src/shared/practice.ts";
import { nextPlanOf, partnerChecks } from "../src/core/practice/partners.ts";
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
  alsoUses: [],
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

test("a bank problem waits until every concept it needs is started", async () => {
  const fixed: Answer = { ...writtenMixed, origin: "bank", bank: "two-sum", like: null };
  const r = await practiceRig(
    {
      step1: () => goodStep1({ bank: (goodStep1()["bank"] as Answer[]).map((b) => ({ ...b, needs: ["two-pointers", "binary-search"] })) }),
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
    assert.match(rowOf(r, "two-pointers")?.note ?? "", /Its next problem also uses “Binary search”\. It opens once you learn that concept\./);
    assert.equal((await r.writer.openItem(entry(r, "two-pointers").id)).ok, false, "a press does not open it");
    startConcept(r, "cd-02");
    r.writer.rescan();
    await r.writer.idle();
    assert.equal(waitingItem(db(r), entry(r, "two-pointers").id)?.spec.bank, "two-sum");
  } finally {
    r.dispose();
  }
});

test("a bank problem needs neither an alternative method nor another equally good way to solve it", async () => {
  const fixed = { ...writtenMixed, origin: "bank", bank: "two-sum", like: null, alsoUses: null };
  const r = await practiceRig({
    step1: () => goodStep1({ bank: (goodStep1().bank as Answer[]).map((b) => ({
      ...b, needs: [], practises: ["hash-map", "two-pointers"], otherWays: ["binary-search"], beyond: "the scoring rule",
    })) }),
    step2: (_s, _n, prompt) => goodStep2(entriesIn(prompt), { "binary-search": { rungs: [{ kind: "plain", items: [fixed] }] } }),
  });
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const skill = entry(r, "binary-search");
    const plan = nextPlanOf(db(r), skill)!;
    assert.equal(plan.spec.origin, "bank");
    assert.deepEqual(partnerChecks(db(r)).needs(skill, plan.spec), []);
    const [b] = bankOf(db(r), "cd");
    assert.deepEqual([b?.needs, b?.practises, b?.otherWays, b?.beyond], [[], ["hash-map", "two-pointers"], ["binary-search"], "the scoring rule"]);
    assert.match(r.model.seen.at(-1)!.prompt, /needs \[\], practises \[hash-map, two-pointers\], otherWays \[binary-search\], beyond the scoring rule/);
  } finally {
    r.dispose();
  }
});

test("a new description of the same site problem can turn a need into an alternative and clear a missing fact", async () => {
  const r = await practiceRig();
  try {
    const [problem] = goodStep1().bank as PlanBankProblem[];
    const id = saveBankProblem(db(r), "cd", { ...problem!, beyond: "the scoring rule" }, null);
    assert.equal(saveBankProblem(db(r), "cd", { ...problem!, needs: [], practises: ["binary-search"], otherWays: ["two-pointers"] }, null), id);
    const [p] = bankOf(db(r), "cd");
    assert.deepEqual([p?.needs, p?.practises, p?.otherWays, p?.beyond], [[], ["binary-search"], ["two-pointers"], null]);
  } finally {
    r.dispose();
  }
});

test("an outside problem keeps the entry as practice and only alsoUses as needs", async () => {
  const outside = { ...writtenMixed, origin: "outside", name: "Find a pair", url: "https://leetcode.example/pair", like: null,
    workspace: "outside_site", checks: ["outside_verdict", "judge"], alsoUses: ["hash-map"] };
  const r = await practiceRig({
    step2: (_s, _n, prompt) => goodStep2(entriesIn(prompt), { "binary-search": { rungs: [{ kind: "mixed", items: [outside] }] } }),
  });
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    const bank = bankOf(db(r), "cd").find((p) => p.origin === "ladder");
    assert.deepEqual([bank?.needs, bank?.practises, bank?.otherWays], [["hash-map"], ["binary-search"], []]);
    const skill = entry(r, "binary-search");
    assert.deepEqual(partnerChecks(db(r)).needs(skill, nextPlanOf(db(r), skill)!.spec), ["hash-map"]);
    assert.match(rowOf(r, "binary-search")?.note ?? "", /also uses “Hash map”/);
  } finally {
    r.dispose();
  }
});

test("a mixed written problem waits for the particular later concept it needs and can use it once learned", async () => {
  const written = { ...writtenMixed, alsoUses: ["two-pointers"] };
  const r = await practiceRig({
    step2: (_s, _n, prompt) => goodStep2(entriesIn(prompt), { "binary-search": { rungs: [{ kind: "mixed", items: [written] }] } }),
    item: () => goodItem({ alsoUses: ["two-pointers"] }),
  }, { writer: true });
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    await r.writer.idle();
    assert.deepEqual(itemCalls(r), []);
    assert.match(rowOf(r, "binary-search")?.note ?? "", /also uses “Two pointers”/);
    startConcept(r, "cd-03");
    r.writer.rescan();
    await r.writer.idle();
    assert.deepEqual(waitingItem(db(r), entry(r, "binary-search").id)?.spec.alsoUses, ["two-pointers"]);
    assert.match(r.model.seen.at(-1)!.prompt, /- two-pointers: Two pointers/);
  } finally {
    r.dispose();
  }
});

test("one rewrite for a later need leaves the written plan intact and serves the same insight with started concepts", async () => {
  const written = { ...writtenMixed, like: "A task that needs a later skill.", alsoUses: ["two-pointers"] };
  let attempts = 0;
  const r = await practiceRig({
    step2: (_s, n, prompt) => {
      attempts = n;
      return goodStep2(entriesIn(prompt), { "binary-search": { rungs: [{ kind: "plain", items: [written] }] } });
    },
  });
  try {
    await approvePlan(r);
    startConcept(r, "cd-02");
    r.planner.conceptStarted("cd-02");
    await r.planner.idle();
    assert.equal(attempts, 2);
    const skill = entry(r, "binary-search");
    const original = rungsOf(db(r), skill.id)[0]!.items[0]!;
    const checks = partnerChecks(db(r));
    assert.deepEqual(checks.needs(skill, original), ["two-pointers"]);
    const { alsoUses, ...legacy } = original;
    assert.deepEqual(checks.needs(skill, legacy), []);
    assert.deepEqual(checks.needs(skill, { ...original, alsoUses: ["binary-search", "two-pointers", "two-pointers"] }), ["two-pointers"]);
    const served = nextPlanOf(db(r), skill)!.spec;
    assert.equal(served.alsoUses, null);
    assert.match(served.like!, /only this skill and concepts the learner has started/);
    assert.ok(served.like!.includes(original.insight));
    assert.ok(!served.like!.includes(original.like!));
    startConcept(r, "cd-03");
    assert.deepEqual(nextPlanOf(db(r), skill)!.spec, original);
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
      step1: () => goodStep1({ bank: (goodStep1()["bank"] as Answer[]).map((b) => ({ ...b, needs: ["binary-search", "two-pointers"] })) }),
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
    assert.match(item?.spec.like ?? "", /using only this skill and concepts the learner has started/);
  } finally {
    r.dispose();
  }
});

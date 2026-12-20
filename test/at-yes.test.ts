// The count beside a plan's yes button: how many notes the yes sets writing at once (at-yes.ts). It must be what the writer then
// writes, ticks included, so each count is checked against the writer's own calls after the yes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writtenAtYes } from "../src/core/librarian/at-yes.ts";
import { coursesView } from "../src/core/librarian/view.ts";
import type { CoursePlan, PlanConcept } from "../src/shared/courses.ts";
import { firstRun, fixture, planFor, type Fixture } from "./helpers/librarian-fixture.ts";

/** A course of `n` concepts in chains of five: each concept needs the one before it, except every fifth, which starts a new chain. */
function bigPlan(n: number): CoursePlan {
  const base = planFor();
  const template = (base.sections[0] as { concepts: PlanConcept[] }).concepts[0] as PlanConcept;
  const concepts: PlanConcept[] = Array.from({ length: n }, (_, i) => ({
    ...template,
    key: `c${i + 1}`,
    title: `Concept ${i + 1}`,
    idea: `Concept ${i + 1} is one idea about hashing and sorting.`,
    terms: [`term ${i + 1}`],
    prerequisites: i % 5 === 0 ? [] : [`c${i}`],
  }));
  return { summary: "A big test course of many small concepts.", references: base.references, sections: [{ title: "Everything", concepts }], forwardLinks: [] };
}

const options = { planSize: { min: 1, max: 100 } };
const atYes = (f: Fixture) => coursesView(f.study.db).subjects.find((s) => s.code === "cd")?.atYes;
const writes = (f: Fixture) => f.calls.filter((c) => c.startsWith("write:")).length;

async function planned(): Promise<Fixture> {
  const f = await fixture({ plan: () => bigPlan(25) }, options);
  firstRun(f, { cd: "taught" });
  f.librarian.start();
  await f.librarian.idle();
  return f;
}

test("the yes page counts the notes the yes writes: the ten kept ahead, and each concept ticked studied before with what it builds on", async () => {
  const f = await planned();
  try {
    assert.deepEqual(atYes(f), { total: 10, studied: 0 }, "with no tick, the ten kept ahead");
    // c18 and c23 are each the third of a chain: each brings the two before it. Those four count among the ten kept ahead, so six
    // more follow in teaching order (c1 to c6).
    f.librarian.setConceptStudiedTicked("cd", "c18", true);
    f.librarian.setConceptStudiedTicked("cd", "c23", true);
    assert.deepEqual(atYes(f), { total: 12, studied: 2 });
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.equal(writes(f), 12);
    assert.equal(atYes(f), null, "no plan waits for its yes");
  } finally {
    f.dispose();
  }
});

test("a whole course ticked studied before is counted whole, and the yes writes all of it", async () => {
  const f = await planned();
  try {
    f.librarian.setAllStudiedTicked("cd", true);
    assert.deepEqual(atYes(f), { total: 25, studied: 25 });
    f.librarian.approve("cd");
    await f.librarian.idle();
    assert.equal(writes(f), 25);
  } finally {
    f.dispose();
  }
});

const row = (subject: string, key: string, status: string, prerequisites: string[] = [], noteId = `${subject}-${key}`) =>
  ({ subject, key, noteId, position: 0, title: key, depth: "Understand", depthReason: "", entry: { prerequisites, kindOf: null }, status, attempts: 0, problem: null, urgent: 0, asked: false }) as never;
const concept = (key: string, prerequisites: string[] = [], existingNote: string | null = null) =>
  ({ key, title: key, depth: "Understand", depthReason: "", prerequisites, kindOf: null, existingNote }) as unknown as PlanConcept;

test("a plan of pages added later counts only what its yes adds: ticked concepts with what they build on, here or in another course", () => {
  // The course has ten notes written ahead of the user already and one shell, so its keeping ahead adds nothing.
  const before = [...Array.from({ length: 10 }, (_, i) => row("cd", `k${i + 1}`, "done")), row("cd", "k11", "shell")];
  // sd has planned "array", which builds on its planned "memory".
  const others = [{ subject: "sd", rows: [row("sd", "memory", "shell"), row("sd", "array", "shell", ["memory"]), row("sd", "cache", "shell")], forward: [] }];
  const input = { subject: "cd", before, studiedBefore: new Set<string>(), forward: [], others, started: new Set<string>(), inClass: false };

  const plain = [concept("n1"), concept("n2", ["n1"]), concept("n3")].map((c) => ({ concept: c, studied: false }));
  assert.deepEqual(writtenAtYes({ ...input, added: plain }), { total: 0, studied: 0 }, "unticked, they wait until the user comes close in Learn");

  // n2 is ticked and builds on n1; n4 reuses sd's planned note and is ticked, so sd writes it and what it builds on.
  const ticked = [
    { concept: concept("n1"), studied: false },
    { concept: concept("n2", ["n1"]), studied: true },
    { concept: concept("n4", [], "sd-array"), studied: true },
  ];
  assert.deepEqual(writtenAtYes({ ...input, added: ticked }), { total: 4, studied: 2 });
});

test("a course learned in class counts every note of the plan", () => {
  const added = [concept("a"), concept("b", ["a"]), concept("c")].map((c) => ({ concept: c, studied: false }));
  assert.deepEqual(writtenAtYes({ subject: "cd", before: [], added, studiedBefore: new Set(), forward: [], others: [], started: new Set(), inClass: true }), { total: 3, studied: 0 });
});

test("starting a written reuse frees one place for the other course's next lesson", () => {
  const rows = [...Array.from({ length: 10 }, (_, i) => row("sd", `k${i + 1}`, "done")), row("sd", "k11", "shell")];
  const input = { subject: "cd", before: [], studiedBefore: new Set<string>(), forward: [], others: [{ subject: "sd", rows, forward: [] }], started: new Set<string>(), inClass: false };
  const shared = concept("shared", [], "sd-k1");
  assert.deepEqual(writtenAtYes({ ...input, added: [{ concept: shared, studied: false }] }), { total: 0, studied: 0 });
  assert.deepEqual(writtenAtYes({ ...input, added: [{ concept: shared, studied: true }] }), { total: 1, studied: 0 });
});

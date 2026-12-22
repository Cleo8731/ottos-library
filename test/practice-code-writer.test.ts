// Practice, milestone 3 slice 5 (PD-17 to PD-19, PD-26): the item writer for a code box item. It writes the starting file, the reference
// solution, the test program, the example and hidden tests and the data files, and runs the reference through its own test program with
// run_tests; code keeps the item only when its last run of exactly those files passed every test, so a test program that fails its own
// reference is sent back. Docker and the model are fakes here; the real engine is in code-box-docker.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TEST_MARK } from "../src/core/containers/code-tests.ts";
import { TestRuns, referenceRunProblems, type CodeChecking, type CodeOffer } from "../src/core/containers/code-tool.ts";
import { DockerCli } from "../src/core/containers/docker.ts";
import { PYTHON } from "../src/core/containers/languages.ts";
import { checkItemOutput, itemOutputSchema, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { itemsOfEntry, waitingItem, writeFailures } from "../src/core/practice/items.ts";
import { PageReads, recipeProblems, step2Problems } from "../src/core/practice/shapes.ts";
import { holdSkill, entryByKey } from "../src/core/practice/store.ts";
import type { Allowed, Recipe } from "../src/shared/practice.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";
import { goodItem, writtenRig, type Answer, type PracticeRig } from "./helpers/practice-fixture.ts";

const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;

const SOLUTION = "def add(a, b):\n    return a + b\n";
const TEST_PROGRAM = "import sys\nimport solution\n# prints the marked lines\n";
const PARTS = {
  language: "python",
  testProgram: TEST_PROGRAM,
  solution: SOLUTION,
  starter: "def add(a, b):\n    pass\n",
  exampleTests: ["add(1, 2) returns 3.", "add(-1, 1) returns 0."],
  hiddenTests: ["A sum read from data.csv.", "Two large numbers."],
  dataFiles: [{ name: "data.csv", content: "a,b\n1,2\n" }],
};
const out = (over: Answer = {}): ItemOutput => goodItem({ basis: "tests_passed", costs: { time: "O(1)", space: "O(1)" }, code: PARTS, ...over }) as unknown as ItemOutput;

// ---- What code checks of the parts and of the reference's run -------------------------------------------------------------------

const ctx = (over: Partial<ItemCheckContext> = {}): ItemCheckContext => ({
  spec: { origin: "written", bank: null, name: null, url: null, like: "A function that adds.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "code_box", checks: ["tests"] },
  readFrom: null,
  hasSourceSolution: false,
  codeLanguage: "python",
  reads: new PageReads(),
  runs: undefined,
  ...over,
});
const problemsOf = (o: ItemOutput, c: ItemCheckContext): string => checkItemOutput(o, c).join(" | ");

/** A run of exactly these files that reported these ids, as the tool notes it. */
function ranWith(reported: [string, boolean][], over: { solution?: string; testProgram?: string; clean?: boolean; repeated?: string[] } = {}): TestRuns {
  const runs = new TestRuns();
  runs.attempted = 1;
  // The fingerprint is the one the tool makes for the same files.
  const fingerprint = referenceRunFingerprint(over.solution ?? SOLUTION, over.testProgram ?? TEST_PROGRAM);
  runs.runs.push({ fingerprint, reported: reported.map(([id]) => id), passed: reported.filter(([, ok]) => ok).map(([id]) => id), repeated: over.repeated ?? [], clean: over.clean ?? true });
  return runs;
}
import { projectFingerprint } from "../src/core/containers/code-tests.ts";
const referenceRunFingerprint = (solution: string, testProgram: string): string => projectFingerprint(PYTHON, solution, testProgram, PARTS.dataFiles);
const ALL_PASS: [string, boolean][] = [["e1", true], ["e2", true], ["h1", true], ["h2", true]];

test("a code box item is kept only when its reference solution passed every test, in a run of exactly these files, with the tests named e1.. and h1..", () => {
  assert.equal(problemsOf(out(), ctx({ tests: ranWith(ALL_PASS) })), "");
  // No run at all, a run of other files, a stopped run, a failed test, and tests that are not the declared ones.
  assert.match(problemsOf(out(), ctx()), /did not run any code in this call/);
  assert.match(problemsOf(out(), ctx({ tests: new TestRuns() })), /did not run any code in this call/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith(ALL_PASS, { solution: "def add(a, b):\n    return b + a\n" }) })), /not the ones you ran with run_tests/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith(ALL_PASS, { testProgram: "other" }) })), /not the ones you ran/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith(ALL_PASS, { clean: false }) })), /stopped, ended with an error or had its output cut/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith(ALL_PASS, { repeated: ["e1"] }) })), /reported e1 more than once; it prints exactly one marked line for each test/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith([["e1", true], ["e2", true], ["h1", false], ["h2", true]]) })), /h1 did not pass on the reference solution/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith([["e1", true], ["e2", true], ["h1", true]]) })), /did not report h2/);
  assert.match(problemsOf(out(), ctx({ tests: ranWith([...ALL_PASS, ["x9", true]]) })), /reported x9, which the item does not declare/);
  // The same reasons are given in the sentence the writer reads next.
  assert.match(problemsOf(out(), ctx({ tests: ranWith([["e1", true]]) })), /exampleTests are e1, e2, \.\.\. and hiddenTests are h1, h2/);
  assert.match(referenceRunProblems(undefined, PYTHON, SOLUTION, TEST_PROGRAM, PARTS.dataFiles, [])[0] ?? "", /run_tests/);
});

test("costs mean speed is part of the skill: a code item with no costs is kept, and costs are still checked for their shape when given", () => {
  const good = ctx({ tests: ranWith(ALL_PASS) });
  assert.equal(problemsOf(out({ costs: null }), good), "", "an item that is not about speed has no costs");
  assert.equal(problemsOf(out({ costs: { time: "O(n log n)", space: "O(n)" } }), good), "");
  // A cost with a blank part is not a cost: the shape refuses it before any other check.
  assert.equal(itemOutputSchema.safeParse(goodItem({ basis: "tests_passed", code: PARTS, costs: { time: " ", space: "O(1)" } })).success, false);
});

test("the shape of the code parts: the solution and the test program are there, at least one hidden test, no two tests alike, plain data file names, and a starting file that is not the answer", () => {
  const good = ctx({ tests: ranWith(ALL_PASS) });
  const bad = (code: Record<string, unknown>): string => problemsOf(out({ code: { ...PARTS, ...code } }), good);
  assert.match(bad({ solution: " " }), /code\.solution/);
  assert.match(bad({ testProgram: "" }), /code\.testProgram|testProgram/);
  assert.match(bad({ hiddenTests: [] }), /at least one hidden test/);
  assert.match(bad({ exampleTests: ["same line.", "Same line."] }), /two tests are described by the same line/);
  assert.match(bad({ dataFiles: [{ name: "../x.csv", content: "" }] }), /plain name/);
  assert.match(bad({ dataFiles: [{ name: "solution.py", content: "" }] }), /name the code box uses itself/);
  assert.match(bad({ dataFiles: [{ name: "a.csv", content: "" }, { name: "a.csv", content: "" }] }), /two data files are named "a\.csv"/);
  assert.match(bad({ starter: SOLUTION }), /starting file is the whole solution/);
  assert.match(problemsOf(out({ code: { ...PARTS, language: "cobol" } }), good), /code\.language/);
  // Without the tests check a code box item needs no reference run (an older item).
  assert.equal(problemsOf(out({ basis: "key_points" }), ctx({ spec: { ...ctx().spec, checks: ["judge"] } })), "");
});

test("a recipe or an item with the code box needs the check tests; tests need the code box", () => {
  const allowed: Allowed = { outsideSites: true, codeBox: true, paper: true, microphone: true, languages: ["python"] };
  const recipe = (over: Partial<Recipe>): Recipe => ({ workspaces: ["code_box"], checks: ["tests"], codeLanguage: "python", microphone: false, sources: [], reason: "Tests check the code.", ...over });
  const check = (r: Recipe): string => recipeProblems(r, "r", { allowed, sourceUrls: new Set() }).join(" | ");
  assert.equal(check(recipe({})), "");
  assert.equal(check(recipe({ checks: ["tests", "judge"] })), "");
  assert.match(check(recipe({ checks: ["judge"] })), /needs the check "tests"/);
  const item = (over: Record<string, unknown>) => ({ entries: [{ entry: "memo", recipe: null, rungs: [{ kind: "plain" as const, items: [{ origin: "written", alsoUses: [], bank: null, name: null, url: null, like: "A function that adds numbers.", insight: "Notice the order of the pair.", varies: null, modelledOn: null, workspace: "code_box", checks: ["tests"], ...over } as never] }], start: { rung: 1, reason: "" } }] });
  const stepCtx = { entries: [{ key: "memo", recipe: recipe({ checks: ["tests", "judge"] }) }], bank: new Map(), brokenUrls: new Set<string>(), allowed, sourceUrls: new Set<string>() };
  assert.equal(step2Problems(item({}), stepCtx).join(" | "), "");
  assert.match(step2Problems(item({ checks: ["judge"] }), stepCtx).join(" | "), /checked by tests/);
});

// ---- Writing an item with the real writer and the fake box ------------------------------------------------------------------

/** A fake Docker whose runs print every test as passed, or as the test says. */
function fakeBox(print: (script: string) => string): { checking: CodeChecking; runs: string[] } {
  const runs: string[] = [];
  const runner = new FakeRunner((c) => {
    if (c.args[0] !== "run") return undefined;
    runs.push(c.options.input ?? "");
    return { stdout: print(c.options.input ?? "") };
  });
  const offer: CodeOffer = { docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: "python:3.13-slim", libraries: [] }] };
  return { checking: { offerFor: async () => offer, engine: async () => "running" }, runs };
}

const line = (id: string, ok: boolean): string => `${TEST_MARK}\t${id}\t${ok ? "pass" : "fail"}\t1\t${ok ? 1 : 2}`;
const everyTest = (failing: string[] = []): string => ["e1", "e2", "h1", "h2"].map((id) => line(id, !failing.includes(id))).join("\n") + "\n";

/** Makes Two pointers' next item a Python code box item: its recipe and its rung say so, and the waiting item is withdrawn so the writer writes it. */
function asCode(r: PracticeRig): number {
  const e = entry(r, "two-pointers");
  const recipe = { workspaces: ["code_box"], checks: ["tests"], codeLanguage: "python", microphone: false, sources: [], reason: "Tests check the code." };
  db(r).prepare("UPDATE practice_entries SET recipe = ? WHERE id = ?").run(JSON.stringify(recipe), e.id);
  const spec = { origin: "written", bank: null, name: null, url: null, like: "A function that adds two numbers.", insight: "Notice the order of the pair.", varies: null, modelledOn: null, workspace: "code_box", checks: ["tests"] };
  db(r).prepare("UPDATE practice_rungs SET items = ? WHERE entry_id = ?").run(JSON.stringify([spec]), e.id);
  db(r).prepare("UPDATE practice_items SET state = 'withdrawn' WHERE entry_id = ? AND state IN ('written', 'served', 'started')").run(e.id);
  return e.id;
}

const codeAnswer = (over: Answer = {}): Answer => goodItem({ statement: "Write add(a, b) in Python. It returns the sum of the two numbers a and b.", basis: "tests_passed", costs: { time: "O(1)", space: "O(1)" }, code: PARTS, ...over });

test("a shared skill runs tests in the first holder offering the language", async () => {
  const first = fakeBox(() => everyTest());
  const later = fakeBox(() => everyTest());
  const checking: CodeChecking = {
    offerFor: async (subject, job) => subject === "cd" ? null : (subject === "tr" ? first : later).checking.offerFor(subject, job),
  };
  const r = await writtenRig({
    itemTools: async (call, prompt) => {
      if (prompt.includes("Two pointers")) await call("run_tests", { language: "python", solution: SOLUTION, testProgram: TEST_PROGRAM, dataFiles: PARTS.dataFiles });
    },
    item: (title) => title === "Two pointers" ? codeAnswer() : goodItem(),
  }, { codeChecking: checking });
  try {
    const id = asCode(r);
    for (const subject of ["tr", "mp"]) holdSkill(db(r), id, { subject, key: "pair", section: "Pairs", position: 1 }, 2);
    const opened = await r.writer.openItem(id);
    assert.ok(opened.ok, opened.ok ? "" : opened.message);
    assert.deepEqual([first.runs.length, later.runs.length], [1, 0]);
  } finally {
    r.dispose();
  }
});

test("the writer runs its reference through its own test program, and the item is kept with the parts, its basis and the run behind it", async () => {
  const box = fakeBox(() => everyTest());
  const prompts: string[] = [];
  const r = await writtenRig(
    {
      itemTools: async (call, prompt) => {
        prompts.push(prompt);
        if (!prompt.includes("Two pointers")) return;
        const reply = await call("run_tests", { language: "python", solution: SOLUTION, testProgram: TEST_PROGRAM, dataFiles: PARTS.dataFiles });
        assert.equal(reply.isError, false);
        assert.match(reply.text, /reported 4 tests, and every one passed/);
      },
      item: (title) => (title === "Two pointers" ? codeAnswer() : goodItem()),
    },
    { codeChecking: box.checking },
  );
  try {
    const id = asCode(r);
    const opened = await r.writer.openItem(id);
    assert.ok(opened.ok, opened.ok ? "" : opened.message);
    const item = waitingItem(db(r), id)!;
    assert.deepEqual([item.content.workspace, item.basis, item.content.code?.solution, item.content.code?.starter, item.content.code?.dataFiles], ["code_box", "tests_passed", SOLUTION, PARTS.starter, PARTS.dataFiles]);
    assert.equal(box.runs.length, 1, "one run of every test, made by the writer's tool");
    assert.match(box.runs[0] ?? "", /cat > '\/work\/solution\.py'/);
    // The writer was told the contract: its files, the marked line, the scope, and how the tests are named.
    const system = String(r.model.seen.at(-1)?.options.systemPrompt ?? "");
    assert.match(system, /Running the tests of a code box item/);
    assert.match(system, /solution\.py/);
    assert.match(system, /run_tests\.py/);
    assert.match(system, /@@OTTO-TEST@@/);
    assert.match(system, /e1, e2, \.\.\./);
    assert.match(r.model.seen.at(-1)?.prompt ?? "", /The code box's language: python/);
  } finally {
    r.dispose();
  }
});

test("a test program that fails its own reference is sent back, and the item is not kept when it is not fixed", async () => {
  // The reference does not pass h1 in the run, but the writer gives the item anyway: it is refused, and refused again.
  const box = fakeBox(() => everyTest(["h1"]));
  const r = await writtenRig(
    {
      itemTools: async (call, prompt) => {
        if (prompt.includes("Two pointers")) await call("run_tests", { language: "python", solution: SOLUTION, testProgram: TEST_PROGRAM, dataFiles: PARTS.dataFiles });
      },
      item: (title) => (title === "Two pointers" ? codeAnswer() : goodItem()),
    },
    { codeChecking: box.checking },
  );
  try {
    const id = asCode(r);
    const opened = await r.writer.openItem(id);
    assert.equal(opened.ok, false);
    assert.match(!opened.ok ? opened.message : "", /h1 did not pass on the reference solution/);
    assert.equal(waitingItem(db(r), id), null);
    assert.equal(writeFailures(db(r)).size > 0 || !opened.ok, true);
    assert.equal(itemsOfEntry(db(r), id).filter((i) => i.state === "written" || i.state === "served").length, 0);
  } finally {
    r.dispose();
  }
});

test("an answer whose files are not the ones the writer ran, or from a writer that never ran any, is refused; and with no checking container the item is not written at all", async () => {
  const box = fakeBox(() => everyTest());
  const changed = await writtenRig(
    {
      itemTools: async (call, prompt) => {
        if (prompt.includes("Two pointers")) await call("run_tests", { language: "python", solution: SOLUTION, testProgram: TEST_PROGRAM, dataFiles: PARTS.dataFiles });
      },
      item: (title) => (title === "Two pointers" ? codeAnswer({ code: { ...PARTS, testProgram: `${TEST_PROGRAM}# a change after the run\n` } }) : goodItem()),
    },
    { codeChecking: box.checking },
  );
  try {
    const opened = await changed.writer.openItem(asCode(changed));
    assert.match(!opened.ok ? opened.message : "", /not the ones you ran with run_tests/);
  } finally {
    changed.dispose();
  }
  const lazy = await writtenRig({ item: (title) => (title === "Two pointers" ? codeAnswer() : goodItem()) }, { codeChecking: box.checking });
  try {
    const opened = await lazy.writer.openItem(asCode(lazy));
    assert.match(!opened.ok ? opened.message : "", /did not run any code in this call/);
  } finally {
    lazy.dispose();
  }
  // No container: nothing is asked of the model, and the failure says why in plain words.
  const none = await writtenRig({}, { codeChecking: { offerFor: async () => null, engine: async () => "stopped" } });
  try {
    const before = none.calls.length;
    const opened = await none.writer.openItem(asCode(none));
    assert.equal(none.calls.length, before, "no model call: the tests could not be run");
    assert.match(!opened.ok ? opened.message : "", /A code item cannot be written yet.*Docker Desktop did not start/);
  } finally {
    none.dispose();
  }
});

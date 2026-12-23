// Practice, milestone 3 slice 5 (PD-5 check 2, PD-17 to PD-19, PD-26, PD-28, PD-30): the code box. Run and Submit on the user's code with the
// item's test program in the subject's checking container, a failed test as "not yet" at once with no judge call, the approach check on top
// when the recipe has it, what the screen and the conversation are told, and the item writer's own check that its reference solution passes
// every test before an item is kept. Docker is a fake here (a program that answers with marked lines); the real engine is in
// code-box-docker.test.ts. Every model call is a fake.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { TEST_MARK } from "../src/core/containers/code-tests.ts";
import type { CodeChecking, CodeOffer } from "../src/core/containers/code-tool.ts";
import { DockerCli } from "../src/core/containers/docker.ts";
import { PracticeConversations } from "../src/core/practice/conversation.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { itemScreen, resultView } from "../src/core/practice/item-screen.ts";
import { attemptsOf, itemById, waitingItem } from "../src/core/practice/items.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { workOf } from "../src/core/practice/work.ts";
import type { CodeParts } from "../src/shared/practice-lists.ts";
import type { ResultView } from "../src/shared/practice-item.ts";
import { FakeRunner, type Reply } from "./helpers/fake-docker.ts";
import { assessmentTurn, goodItem, goodVerdict, writtenRig, type Answer, type Behaviour, type PracticeRig } from "./helpers/practice-fixture.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

type Component<P> = (props: P) => import("react").ReactElement | null;
let rendering: Renderer;
let TestResults: Component<{ run: unknown; title: string }>;
let ResultScreen: Component<{ result: ResultView; onNext: () => void; onBack: () => void; onChange: () => void; onConversation: () => void }>;
before(async () => {
  rendering = await startRenderer();
  TestResults = (await rendering.load<{ TestResults: typeof TestResults }>("src/renderer/practice/TestResults.tsx")).TestResults;
  ResultScreen = (await rendering.load<{ ResultScreen: typeof ResultScreen }>("src/renderer/practice/ResultScreen.tsx")).ResultScreen;
});
after(async () => {
  await rendering.close();
});

const db = (r: PracticeRig) => r.f.study.db;
const entry = (r: PracticeRig, key: string) => entryByKey(db(r), "cd", key)!;
const judgeCalls = (r: PracticeRig): number => r.calls.filter((c) => c === "judge").length;

// ---- A fake box: Docker answers a test run with marked lines --------------------------------------------------------------

const mark = (id: string, ok: boolean, expected = "1", got = ok ? "1" : "2"): string => `${TEST_MARK}\t${id}\t${ok ? "pass" : "fail"}\t${expected}\t${got}`;

interface Box {
  checking: CodeChecking;
  runner: FakeRunner;
  /** The scope each run was started with, in order. */
  scopes: string[];
  /** The script each run was given on standard input. */
  scripts: string[];
  /** Whether the checking container is there (the offer) and whether the engine answers. */
  state: { container: boolean; engine: "missing" | "stopped" | "running" };
}

/**
 * The marked lines a fake test program prints for the user's code: the code decides what happens. `WRONG` fails the hidden test h1, `SLOW`
 * is a program that never ends, `BROKEN` is code that does not load, `DEBUG` prints a line of its own, and `FLOOD` prints too much.
 */
function program(script: string, scope: string): Reply {
  if (script.includes("BROKEN")) return { exitCode: 1, stderr: "  File \"solution.py\", line 1\nSyntaxError: invalid syntax\n" };
  if (script.includes("FLOOD")) return { stdout: "x".repeat(100), outputCut: true };
  const lines = [mark("e1", true), mark("e2", true)];
  if (scope === "all") lines.push(mark("h1", !script.includes("WRONG"), "30", script.includes("WRONG") ? "31" : "30"), mark("h2", true));
  const out = `${script.includes("DEBUG") ? "debug line\n" : ""}${lines.join("\n")}\n`;
  if (script.includes("SLOW")) return { stdout: `${lines[0]}\n`, timedOut: true, exitCode: null };
  return { stdout: out };
}

function box(): Box {
  const scopes: string[] = [];
  const scripts: string[] = [];
  const runner = new FakeRunner((c) => {
    if (c.args[0] === "run") {
      scopes.push(c.args.at(-1) ?? "");
      scripts.push(c.options.input ?? "");
      return program(c.options.input ?? "", c.args.at(-1) ?? "");
    }
    return undefined;
  });
  const state: Box["state"] = { container: true, engine: "running" };
  const offer: CodeOffer = { docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: "python:3.13-slim", libraries: [] }] };
  const checking: CodeChecking = { offerFor: async (subject) => (subject === "cd" && state.container && state.engine === "running" ? offer : null), engine: async () => state.engine };
  return { checking, runner, scopes, scripts, state };
}

const CODE_PARTS: CodeParts = {
  language: "python",
  testProgram: "import sys\nimport solution\n",
  solution: "def add(a, b):\n    return a + b\n",
  starter: "def add(a, b):\n    pass\n",
  exampleTests: ["add(1, 2) returns 3.", "add(-1, 1) returns 0."],
  hiddenTests: ["A sum read from data.csv.", "Two large numbers."],
  dataFiles: [{ name: "data.csv", content: "a,b\n1,2\n" }],
};

interface Made {
  r: PracticeRig;
  d: PracticeDoing;
  b: Box;
  itemId: number;
  judged: { prompts: string[] };
  probes: string[];
}

/** A course with Two pointers' waiting item made a code box item with the given checks, a doing object that has the fake box, and a fake judge. */
async function made(checks: ("tests" | "judge")[] = ["tests"], judge: (n: number) => Answer | "limit" = () => goodVerdict({ yours: { time: "O(n)", space: "O(1)" } }), contest?: Behaviour["contest"]): Promise<Made> {
  const judged = { prompts: [] as string[] };
  const probes: string[] = [];
  const r = await writtenRig({
    ...(contest ? { contest } : {}),
    judge: (n, prompt) => {
      judged.prompts.push(prompt);
      return judge(n);
    },
    probe: (_n, prompt) => {
      probes.push(prompt);
      return assessmentTurn();
    },
  });
  const b = box();
  const d = new PracticeDoing({ db: db(r), studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir, codeChecking: b.checking }, writer: r.writer });
  const item = waitingItem(db(r), entry(r, "two-pointers").id)!;
  const content = { ...item.content, workspace: "code_box", checks, code: CODE_PARTS, costs: { time: "O(n)", space: "O(1)" } };
  db(r).prepare("UPDATE practice_items SET content = ?, basis = 'tests_passed' WHERE id = ?").run(JSON.stringify(content), item.id);
  return { r, d, b, itemId: item.id, judged, probes };
}

// ---- The screen -----------------------------------------------------------------------------------------------------------

test("the code box screen shows the language, the example tests and the data files, opens with the starting file, and never holds the test program, the hidden tests or the solution", async () => {
  const m = await made();
  try {
    const screen = m.d.screenOf(m.itemId);
    assert.ok(screen.ok);
    const s = screen.item;
    assert.deepEqual([s.workspace, s.language, s.exampleTests, s.codeBox], ["code_box", "python", CODE_PARTS.exampleTests, { languageName: "Python", tests: true, dataFiles: CODE_PARTS.dataFiles, indent: 4 }]);
    assert.equal(s.work.code, CODE_PARTS.starter, "the editor opens with the starting file");
    const sent = JSON.stringify(s);
    for (const secret of ["import solution", "return a + b", "Two large numbers", "A sum read from data.csv"]) assert.ok(!sent.includes(secret), `the window is never sent: ${secret}`);
    // Once the user has typed something, their own code opens.
    m.d.saveWork(m.itemId, { code: "def add(a, b):\n    return b + a\n" });
    const typed = m.d.screenOf(m.itemId);
    assert.equal(typed.ok && typed.item.work.code.includes("return b + a"), true);
    // An item with no tests (an older one) says so: no Run, a model reads the code.
    db(m.r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...itemById(db(m.r), m.itemId)!.content, code: { ...CODE_PARTS, testProgram: "" } }), m.itemId);
    const old = m.d.screenOf(m.itemId);
    assert.equal(old.ok && old.item.codeBox?.tests, false);
  } finally {
    m.r.dispose();
  }
});

// ---- Run ---------------------------------------------------------------------------------------------------------------------

test("the code box shows one running indicator and keeps a failed approach check beside Submit", async () => {
  const m = await made(["tests", "judge"]);
  const { CodeBox } = await rendering.load<typeof import("../src/renderer/practice/CodeBox.tsx")>("src/renderer/practice/CodeBox.tsx");
  const store = await rendering.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const key = `practice-box/${m.itemId}/busy`;
  try {
    const screen = m.d.screenOf(m.itemId);
    assert.ok(screen.ok);
    const item = screen.item;
    const draw = () => rendering.html(createElement(CodeBox, { item, onFinished: () => undefined }));
    store.setLasting(key, "run", null);
    const running = draw();
    assert.equal(running.split("Running…").length, 2);
    assert.match(running, /codebox-run[^>]*data-state="working"/);
    store.forgetLasting(key);
    item.work.judgeFailure = "The check stopped.";
    assert.match(draw(), /bottom-bar action-row[\s\S]*>Submit<[\s\S]*The check stopped\.[\s\S]*>Try again</);
  } finally {
    store.forgetLasting(key);
    m.r.dispose();
  }
});

test("Run runs only the example tests in one container start, in the subject's checking container, shows each result and the user's own output apart, and counts for nothing", async () => {
  const m = await made();
  try {
    m.d.saveWork(m.itemId, { code: "def add(a, b):\n    print('DEBUG')\n    return a + b\n" });
    const result = await m.d.runTests(m.itemId);
    assert.ok(result.ok);
    assert.deepEqual(m.b.scopes, ["examples"], "one container start, the example tests only");
    assert.deepEqual(result.run.tests.map((t) => [t.id, t.name, t.passed, t.hidden]), [["e1", "add(1, 2) returns 3.", true, false], ["e2", "add(-1, 1) returns 0.", true, false]]);
    assert.equal(result.run.allPassed, true);
    assert.equal(result.run.userOutput, "debug line", "what the user's code printed is shown apart from the tests' lines");
    // The script holds the user's file, the test program and the data file, and goes to the sealed box's image.
    assert.match(m.b.scripts[0] ?? "", /cat > '\/work\/solution\.py' <<'OTTO_END_[0-9a-f]+'\ndef add\(a, b\):\n    print\('DEBUG'\)/);
    assert.match(m.b.scripts[0] ?? "", /cat > '\/work\/data\.csv'/);
    assert.ok(m.b.runner.calls[0]?.args.includes("otto-check/cd:abc"));
    // Nothing counted: no attempt, the item is still the entry's waiting item, no model was asked.
    assert.equal(attemptsOf(db(m.r), entry(m.r, "two-pointers").id).length, 0);
    assert.equal(waitingItem(db(m.r), entry(m.r, "two-pointers").id)?.id, m.itemId);
    assert.equal(judgeCalls(m.r), 0);
    // A failing example test shows what was expected and what came.
    m.d.saveWork(m.itemId, { code: "WRONG" });
    db(m.r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...itemById(db(m.r), m.itemId)!.content, code: { ...CODE_PARTS, exampleTests: ["one", "two"] } }), m.itemId);
    const again = await m.d.runTests(m.itemId);
    assert.ok(again.ok);
    assert.equal(again.run.allPassed, true, "WRONG fails only the hidden test, which Run does not run");
    assert.equal(again.run.tests.some((t) => t.hidden), false);
  } finally {
    m.r.dispose();
  }
});

test("Run says what it cannot do: no code yet, no checking container, Docker stopped or missing (with the sentence the screen shows), and a program that did not load", async () => {
  const m = await made();
  try {
    const empty = await m.d.runTests(m.itemId);
    assert.deepEqual(empty, { ok: false, reason: "Write your code first." });
    m.d.saveWork(m.itemId, { code: "x = 1" });
    m.b.state.container = false;
    const noBox = await m.d.runTests(m.itemId);
    assert.ok(!noBox.ok && noBox.box?.ready === false);
    assert.equal(!noBox.ok && noBox.box?.ready === false && noBox.box.reason, "no_container");
    assert.match(!noBox.ok ? noBox.reason : "", /This course has no Python checking container yet/);
    m.b.state.engine = "stopped";
    assert.match((await m.d.codeBox(m.itemId)).ready === false ? ((await m.d.codeBox(m.itemId)) as { text: string }).text : "", /Docker Desktop did not start/);
    m.b.state.engine = "missing";
    assert.equal(((await m.d.codeBox(m.itemId)) as { reason: string }).reason, "docker_missing");
    // The box asks for no run when it cannot run: nothing was started.
    assert.equal(m.b.scopes.length, 0);
    m.b.state.container = true;
    m.b.state.engine = "running";
    assert.deepEqual(await m.d.codeBox(m.itemId), { ready: true });
    // Code that does not load: every test is "no result", with the error text, and nothing counts.
    m.d.saveWork(m.itemId, { code: "BROKEN" });
    const broken = await m.d.runTests(m.itemId);
    assert.ok(broken.ok);
    assert.deepEqual([broken.run.allPassed, broken.run.passedCount, broken.run.tests.every((t) => !t.reported)], [false, 0, true]);
    assert.match(broken.run.problem ?? "", /No test reported a result/);
    assert.match(broken.run.errorOutput, /SyntaxError/);
  } finally {
    m.r.dispose();
  }
});

// ---- Submit ------------------------------------------------------------------------------------------------------------------

test("Submit with a failed test is not yet at once from the results, with no judge call; the hidden test is told by its kind of case, never its input", async () => {
  const m = await made(["tests", "judge"]);
  try {
    m.d.saveWork(m.itemId, { code: "WRONG" });
    const done = await m.d.submit(m.itemId);
    assert.ok(done.ok);
    assert.deepEqual(m.b.scopes, ["all"], "every test, the hidden ones too, in one container start");
    assert.equal(judgeCalls(m.r), 0, "no judge call: the tests decide");
    const attempt = attemptsOf(db(m.r), entry(m.r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict, attempt.judge, attempt.score], ["miss", "Not yet: 3 of 4 tests passed", null, null]);
    assert.equal(entry(m.r, "two-pointers").rung, 1, "a miss does not move the entry up");
    assert.equal(itemById(db(m.r), m.itemId)?.state, "finished");
    // The attempt keeps every test's result, hidden ones with their expected and what came.
    const kept = attempt.tests as { scope: string; results: { id: string; hidden: boolean; passed: boolean; expected: string; got: string }[] };
    assert.equal(kept.scope, "all");
    assert.deepEqual(kept.results.find((t) => t.id === "h1"), { id: "h1", name: "A sum read from data.csv.", hidden: true, reported: true, passed: false, expected: "30", got: "31" });
    // The result screen: the failed hidden test by its kind of case; no expected value and no result of a hidden test.
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.headline, view.countedAs, view.codeRead, view.canContest, view.conversation.label, view.conversation.first], ["Not yet", "miss", false, true, "Find what went wrong", true]);
    // The code handed in is shown as code in its language, beside the reference.
    assert.deepEqual([view.typed, view.words], [{ text: "WRONG", as: "code", language: "python" }, null]);
    assert.match(view.detail ?? "", /3 of 4 tests passed/);
    const hidden = view.tests?.tests.find((t) => t.id === "h1");
    assert.deepEqual([hidden?.hidden, hidden?.passed, hidden?.expected, hidden?.got, hidden?.name], [true, false, null, null, "A sum read from data.csv."]);
    assert.ok(!JSON.stringify(view).includes('"31"') && !JSON.stringify(view).includes('"30"'), "a hidden test's values never reach the window");
    assert.deepEqual(view.tests?.tests.filter((t) => !t.hidden).map((t) => [t.id, t.expected, t.got]), [["e1", "1", "1"], ["e2", "1", "1"]]);
    // It shows as a miss with two clean passes a rung owed, as every miss does (PD-11).
    assert.deepEqual(entry(m.r, "two-pointers").twoPass, { upTo: 1, passes: {} });
  } finally {
    m.r.dispose();
  }
});

test("a failed test can be overturned only for a fault in the problem, with the original run kept", async () => {
  const prompts: string[] = [];
  const m = await made(["tests"], undefined, (n, prompt) => {
    prompts.push(prompt);
    return { decision: "change", reason: "The total includes the last row.", passes: true, slower: false, verdicts: [], faultyProblem: n === 1 ? null : "The test left out the last row." };
  });
  try {
    m.d.saveWork(m.itemId, { code: "WRONG" });
    assert.ok((await m.d.submit(m.itemId)).ok);
    const dbHere = db(m.r);
    const before = attemptsOf(dbHere, entry(m.r, "two-pointers").id)[0]!;
    const result = await m.d.contest(before.id, "The last row also counts.");
    assert.equal(result.ok && result.outcome, "changed");
    assert.equal(prompts.length, 2);
    assert.match(prompts[0]!, /FAILED.*30.*31/);
    assert.ok(prompts[0]!.includes(CODE_PARTS.testProgram));
    const after = attemptsOf(dbHere, before.entryId)[0]!;
    assert.equal(after.countedAs, "pass");
    assert.deepEqual(after.original, before.original);
    assert.deepEqual(after.tests, before.tests);
    await m.r.writer.idle();
  } finally {
    m.r.dispose();
  }
});

test("with every test passed and the tests alone as the check, Submit is a pass with no model asked; with the approach check the judge reads the approach and the tests it is given are the passed ones", async () => {
  const alone = await made(["tests"]);
  try {
    alone.d.saveWork(alone.itemId, { code: "def add(a, b):\n    return a + b\n" });
    const done = await alone.d.submit(alone.itemId);
    assert.ok(done.ok);
    assert.equal(judgeCalls(alone.r), 0);
    const attempt = attemptsOf(db(alone.r), entry(alone.r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict, attempt.score, entry(alone.r, "two-pointers").rung], ["pass", "Passed: all 4 tests", null, 2]);
    const view = resultView(db(alone.r), attempt.id)!;
    assert.deepEqual([view.headline, view.tests?.allPassed, view.tests?.passedCount, view.codeRead, view.basis], ["Passed", true, 4, false, "a reference solution that passed every test"]);
  } finally {
    alone.r.dispose();
  }
  const judged = await made(["tests", "judge"]);
  try {
    judged.d.saveWork(judged.itemId, { code: "def add(a, b):\n    return a + b\n" });
    assert.ok((await judged.d.submit(judged.itemId)).ok);
    assert.equal(judgeCalls(judged.r), 1);
    const prompt = judged.judged.prompts[0] ?? "";
    assert.match(prompt, /EVERY test passed, so it is correct for those tests\. Judge its approach and cost/);
    assert.match(prompt, /THE TEST RESULTS \(every test passed\)/);
    assert.doesNotMatch(prompt, /NOT been run/);
    const attempt = attemptsOf(db(judged.r), entry(judged.r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict, attempt.score], ["pass", "Passed: every test, and 3 of 3 key points", 1]);
    assert.equal((attempt.tests as { allPassed: boolean }).allPassed, true);
  } finally {
    judged.r.dispose();
  }
});

test("every test passing with a slower approach than the reference is not a pass yet: both costs are shown and the reference stays shut (M29.3)", async () => {
  const m = await made(["tests", "judge"], () => goodVerdict({ slower: true, yours: { time: "O(n^2)", space: "O(1)" } }));
  try {
    m.d.saveWork(m.itemId, { code: "def add(a, b):\n    return a + b\n" });
    assert.ok((await m.d.submit(m.itemId)).ok);
    const attempt = attemptsOf(db(m.r), entry(m.r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["miss", "Not yet: every test passed, but a slower approach than the reference"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.deepEqual([view.hideReference, view.costs?.slower, view.costs?.reference?.time, view.costs?.yours?.time, view.tests?.allPassed], [true, true, "O(n)", "O(n^2)", true]);
    assert.match(view.detail ?? "", /Every test passed, but a faster approach exists/);
    assert.equal(view.canContest, true, "the approach was a judge's reading, so it may be contested");
  } finally {
    m.r.dispose();
  }
});

test("when the tests cannot be run, no verdict is given and nothing counts: the item stays, with a plain sentence", async () => {
  const m = await made();
  try {
    m.d.saveWork(m.itemId, { code: "def add(a, b):\n    return a + b\n" });
    m.b.state.engine = "stopped";
    m.b.state.container = false;
    const stopped = await m.d.submit(m.itemId);
    assert.deepEqual([stopped.ok, !stopped.ok && stopped.saved, !stopped.ok && /Docker Desktop did not start/.test(stopped.reason)], [false, false, true]);
    m.b.state.engine = "running";
    const noBox = await m.d.submit(m.itemId);
    assert.match(!noBox.ok ? noBox.reason : "", /no Python checking container/);
    assert.equal(attemptsOf(db(m.r), entry(m.r, "two-pointers").id).length, 0);
    assert.equal(waitingItem(db(m.r), entry(m.r, "two-pointers").id)?.id, m.itemId, "the item is still the entry's next item");
    // Docker itself failing, or output so long that the lines were cut, is no verdict either.
    m.b.state.container = true;
    const lost = new FakeRunner(() => ({ exitCode: 125, stderr: "docker: Error response from daemon: connection lost\n" }));
    const checking: CodeOffer = { docker: new DockerCli(lost, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: "python:3.13-slim", libraries: [] }] };
    const failing = new PracticeDoing({ db: db(m.r), studyDir: m.r.f.study.dir, clock: () => m.r.f.now.value, call: { query: m.r.model, tempRoot: m.r.f.study.dir, codeChecking: { offerFor: async () => checking } }, writer: m.r.writer });
    const lostResult = await failing.submit(m.itemId);
    assert.match(!lostResult.ok ? lostResult.reason : "", /Docker could not run the tests/);
    m.d.saveWork(m.itemId, { code: "FLOOD" });
    const flood = await m.d.submit(m.itemId);
    assert.match(!flood.ok ? flood.reason : "", /printed more than 256 KB/);
    assert.equal(attemptsOf(db(m.r), entry(m.r, "two-pointers").id).length, 0);
  } finally {
    m.r.dispose();
  }
});

test("a program stopped at the time limit has its tests not reported, and that is not yet; empty code is refused before anything runs", async () => {
  const m = await made();
  try {
    assert.deepEqual(await m.d.submit(m.itemId), { ok: false, reason: "Type your answer first.", saved: false });
    m.d.saveWork(m.itemId, { code: "SLOW" });
    assert.ok((await m.d.submit(m.itemId)).ok);
    const attempt = attemptsOf(db(m.r), entry(m.r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["miss", "Not yet: 1 of 4 tests passed"]);
    const view = resultView(db(m.r), attempt.id)!;
    assert.match(view.tests?.problem ?? "", /took longer than 60 seconds and was stopped, so 3 tests reported a result/);
    assert.deepEqual(view.tests?.tests.map((t) => t.reported), [true, false, false, false]);
  } finally {
    m.r.dispose();
  }
});

test("when the judge cannot run after the tests passed, the code is saved and nothing counts; Try again runs the tests again and asks the judge once more, and Count nothing ends it", async () => {
  const m = await made(["tests", "judge"], (n) => (n === 1 ? "limit" : goodVerdict()));
  try {
    m.d.saveWork(m.itemId, { code: "def add(a, b):\n    return a + b\n" });
    const first = await m.d.submit(m.itemId);
    assert.deepEqual([first.ok, !first.ok && first.saved], [false, true], "the report is saved; only the judge did not run");
    assert.equal(attemptsOf(db(m.r), entry(m.r, "two-pointers").id).length, 0);
    assert.equal(workOf(db(m.r), m.itemId)?.code.includes("return a + b"), true);
    const again = await m.d.retryJudge(m.itemId, "again");
    assert.ok(again.ok);
    assert.deepEqual(m.b.scopes, ["all", "all"], "the tests ran again with the judge");
    const attempt = attemptsOf(db(m.r), entry(m.r, "two-pointers").id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["pass", "Passed: every test, and 3 of 3 key points"]);
  } finally {
    m.r.dispose();
  }
  const nothing = await made(["tests", "judge"], () => "limit");
  try {
    nothing.d.saveWork(nothing.itemId, { code: "def add(a, b):\n    return a + b\n" });
    assert.equal((await nothing.d.submit(nothing.itemId)).ok, false);
    const done = await nothing.d.retryJudge(nothing.itemId, "nothing");
    assert.ok(done.ok);
    assert.equal(attemptsOf(db(nothing.r), entry(nothing.r, "two-pointers").id)[0]?.countedAs, "nothing");
    assert.equal(nothing.b.scopes.length, 1, "counting nothing runs no tests");
  } finally {
    nothing.r.dispose();
  }
});

test("the conversation after a failed test is given every test's result, the hidden ones too, and is told the tests ran", async () => {
  const m = await made(["tests", "judge"]);
  try {
    m.d.saveWork(m.itemId, { code: "WRONG" });
    const done = await m.d.submit(m.itemId);
    assert.ok(done.ok);
    const conversations = new PracticeConversations({ db: db(m.r), studyDir: m.r.f.study.dir, notes: m.r.f.notes, clock: () => m.r.f.now.value, call: { query: m.r.model, tempRoot: m.r.f.study.dir }, writer: m.r.writer });
    const started = conversations.start(done.attemptId, null);
    assert.equal(started.ok, true);
    await conversations.idle();
    const prompt = m.probes[0] ?? "";
    assert.match(prompt, /THE TEST RESULTS/);
    assert.match(prompt, /3 of 4 tests passed \(every test, the hidden ones too\)/);
    assert.match(prompt, /- h1 \(hidden\): A sum read from data\.csv\.: FAILED \(expected "30", got "31"\)/);
    assert.match(prompt, /where the item's tests were run on the code in a sealed box/);
    assert.doesNotMatch(prompt, /the code was read, not run/);
  } finally {
    m.r.dispose();
  }
});

// ---- The screens --------------------------------------------------------------------------------------------------------------

test("the test results show every example test with what was expected and what came, a failed hidden test by its kind of case, and the user's own output and error text apart", async () => {
  const m = await made();
  try {
    m.d.saveWork(m.itemId, { code: "WRONG DEBUG" });
    const done = await m.d.submit(m.itemId);
    assert.ok(done.ok);
    const view = resultView(db(m.r), done.attemptId)!;
    const html = rendering.html(createElement(TestResults as never, { run: view.tests, title: "The tests" }));
    assert.match(html, /3 of 4 tests passed/);
    assert.match(html, /A hidden test: <\/span>A sum read from data\.csv\./);
    assert.match(html, /1 hidden test passed\./);
    assert.match(html, /What your code printed/);
    assert.match(html, /debug line/);
    assert.doesNotMatch(html, /Two large numbers/, "a hidden test that passed is only counted");
    assert.doesNotMatch(html, /Expected/, "no example test failed, so no expected value is shown");
    // The result screen: Try again stands where Next problem did.
    const screen = rendering.html(createElement(ResultScreen as never, { result: view, onNext: () => undefined, onBack: () => undefined, onChange: () => undefined, onConversation: () => undefined }));
    assert.match(screen, /Try again/);
    assert.match(screen, /Find what went wrong/);
    assert.match(screen, /Contest this verdict/);
    assert.ok(screen.indexOf("The tests") < screen.indexOf("Contest this verdict"), "what the verdict rests on stands before the button that contests it");
    assert.equal(screen.split("3 of 4 tests passed").length, 2, "the result gives the count once");
    assert.doesNotMatch(screen, /read, not run/);
  } finally {
    m.r.dispose();
  }
});

test("a code item with no tests keeps the old way: the judge reads the code, and the result says it was read, not run", async () => {
  const m = await made(["judge"]);
  try {
    db(m.r).prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...itemById(db(m.r), m.itemId)!.content, code: { ...CODE_PARTS, testProgram: "" } }), m.itemId);
    m.d.saveWork(m.itemId, { code: "def add(a, b):\n    return a + b\n" });
    assert.ok((await m.d.submit(m.itemId)).ok);
    assert.equal(judgeCalls(m.r), 1);
    assert.equal(m.b.scopes.length, 0, "no container start");
    const attempt = attemptsOf(db(m.r), entry(m.r, "two-pointers").id)[0]!;
    assert.match(m.judged.prompts[0] ?? "", /has NOT been run/);
    assert.equal(resultView(db(m.r), attempt.id)?.codeRead, true);
    assert.equal(workOf(db(m.r), m.itemId)?.code.includes("return a + b"), true);
    void itemScreen;
  } finally {
    m.r.dispose();
  }
});

void goodItem;

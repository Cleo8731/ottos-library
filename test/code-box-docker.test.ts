// The code box against the real Docker engine (milestone 3, slice 5: PD-26). Only with OTTO_DOCKER_TESTS=1, and each test only with the
// images it needs already in Docker: nothing is ever pulled, and no image is removed.
//
//   Python's whole path (python:3.13-slim):  OTTO_DOCKER_TESTS=1 npm test -- test/code-box-docker.test.ts
//   Every language's own container:          OTTO_DOCKER_TESTS=1 node --test test/code-box-docker.test.ts
// A language whose image is not in Docker is skipped by name, so the same command runs all ten once their images are there:
//   python:3.13-slim, node:24-slim, eclipse-temurin:25-jdk, gcc:15, golang:1.26, rust:1-slim, r-base:4.6.2, ruby:3.4-slim, bash:5.
// Go's own checking container (its compiled standard library is built into the image, RD-64) is built from golang:1.26 for the test and
// removed afterwards; the base image itself is never removed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnRunner } from "../src/core/containers/command-runner.ts";
import { declaredTests, projectFiles, readTestOutput, runProject, TEST_MARK } from "../src/core/containers/code-tests.ts";
import { dockerCodeChecking, makeRunTestsTool, TestRuns, type CodeOffer } from "../src/core/containers/code-tool.ts";
import { DockerCli, dockerCliOf, findDocker } from "../src/core/containers/docker.ts";
import { buildCheckingContainer, localImageSize, removeContainer } from "../src/core/containers/downloads.ts";
import { LANGUAGES, type Language } from "../src/core/containers/languages.ts";
import { recordContainer } from "../src/core/containers/store.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { resultView } from "../src/core/practice/item-screen.ts";
import { attemptsOf, waitingItem } from "../src/core/practice/items.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { SAMPLES, SAMPLE_DATA, SAMPLE_OUTPUT } from "./helpers/code-box-samples.ts";
import { goodVerdict, writtenRig } from "./helpers/practice-fixture.ts";
import { tempStudy } from "./helpers/temp.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";

const real = process.env["OTTO_DOCKER_TESTS"] === "1";
const skip = !real && "set OTTO_DOCKER_TESTS=1 to run against the real Docker engine";

/** The running engine, or null (the test then skips). */
async function engine(): Promise<DockerCli | null> {
  return dockerCliOf(spawnRunner, await findDocker(spawnRunner));
}

const TESTS = declaredTests({ exampleTests: ["add(1, 2) returns 3.", "add(-1, 1) returns 0."], hiddenTests: ["The sum read from data.txt."] });

// ---- Each language's own container ------------------------------------------------------------------------------------------

for (const language of LANGUAGES) {
  test(`with the real engine, ${language.name}: the user's file and the test program run together in one start, the tests are read by code, and the user's own output is apart`, { skip }, async (t) => {
    const docker = await engine();
    if (docker === null) return t.skip("Docker is not running");
    if (!(await localImageSize(docker, language.image)).present) return t.skip(`${language.image} is not in Docker; this test never downloads it`);
    // Go runs from its own checking container, which has the standard library compiled in; every other language runs from its base image.
    let image = language.image;
    let built: { reference: string; db: ReturnType<typeof tempStudy> } | null = null;
    if (language.prepare !== undefined) {
      const study = tempStudy();
      const made = await buildCheckingContainer(docker, study.db, { subject: "cb", language: language.id, base: language.image, libraries: [] });
      if (!made.ok) {
        study.dispose();
        return t.skip(`the ${language.name} checking container could not be built: ${made.reason}`);
      }
      image = made.reference;
      built = { reference: made.reference, db: study };
    }
    try {
      await checkLanguage(docker, language, image);
    } finally {
      if (built !== null) {
        await removeContainer(docker, built.db.db, built.reference);
        built.db.dispose();
      }
    }
  });
}

async function checkLanguage(docker: DockerCli, language: Language, image: string): Promise<void> {
  const sample = SAMPLES[language.id];
  const files = (solution: string) => projectFiles(language, solution, sample.testProgram, SAMPLE_DATA);
  // Every test, with the reference solution: all pass, and the solution's own printing is not read as a test.
  const all = await runProject(docker, { image, language, files: files(sample.solution), scope: "all" });
  assert.equal(all.startError, null);
  assert.equal(all.timedOut, false, all.stderr);
  const record = readTestOutput(language, TESTS, "all", all);
  assert.deepEqual(record.results.map((r) => [r.id, r.reported, r.passed]), [["e1", true, true], ["e2", true, true], ["h1", true, true]], `${language.id}: ${all.stderr}`);
  assert.equal(record.allPassed, true);
  assert.equal(record.problem, null);
  assert.equal(record.userOutput.split("\n").filter((l) => l === SAMPLE_OUTPUT).length, 3, "what the solution printed is the user's own output");
  assert.ok(all.durationMs < language.timeLimitMs, `${language.id} took ${all.durationMs} ms of its ${language.timeLimitMs} ms`);
  assert.equal((await docker.run(["ps", "--all", "--quiet", "--filter", "label=otto-sealed-run"])).stdout.trim(), "", "no sealed container is left");
  // Run: only the example tests, so the hidden test's line is never printed.
  const examples = await runProject(docker, { image, language, files: files(sample.solution), scope: "examples" });
  const exampleRecord = readTestOutput(language, TESTS, "examples", examples);
  assert.deepEqual(exampleRecord.results.map((r) => r.id), ["e1", "e2"]);
  assert.equal(exampleRecord.allPassed, true, examples.stderr);
  assert.ok(!examples.stdout.includes("\th1\t"), "the hidden test did not run");
  // A wrong solution fails with what was expected and what came.
  const wrong = readTestOutput(language, TESTS, "all", await runProject(docker, { image, language, files: files(sample.wrong), scope: "all" }));
  assert.equal(wrong.allPassed, false);
  assert.deepEqual([wrong.results[0]?.passed, wrong.results[0]?.expected, wrong.results[0]?.got], [false, "3", "4"]);
  assert.equal(wrong.problem, null, "a failed test is not a problem with the run");
  // Code that does not load or build: no test reports, the error text says why, and the run still ends cleanly.
  const broken = await runProject(docker, { image, language, files: files("this is not a program ((("), scope: "all" });
  const brokenRecord = readTestOutput(language, TESTS, "all", broken);
  assert.equal(brokenRecord.allPassed, false);
  // Bash goes on after a file that does not parse (its functions are simply not there), so its tests report and fail; every other language stops first.
  if (language.id === "bash") assert.equal(brokenRecord.results.every((r) => r.reported && !r.passed), true, `${language.id}: ${broken.stdout}`);
  else {
    assert.equal(brokenRecord.results.every((r) => !r.reported), true, `${language.id}: ${broken.stdout}`);
    assert.match(brokenRecord.problem ?? "", /No test reported a result/);
  }
  assert.notEqual(brokenRecord.errorOutput.trim(), "", "the build or load error is shown");
}

// ---- Python's whole path -------------------------------------------------------------------------------------------------------

const PYTHON_BASE = "python:3.13-slim";

test("with the real engine, Python's whole path: the item writer's run_tests, then Run, Submit with a failed hidden test, and Submit that passes", { skip }, async (t) => {
  const docker = await engine();
  if (docker === null) return t.skip("Docker is not running");
  if (!(await localImageSize(docker, PYTHON_BASE)).present) return t.skip(`${PYTHON_BASE} is not in Docker; this test never downloads it`);
  const sample = SAMPLES.python;
  const parts = {
    language: "python",
    testProgram: sample.testProgram,
    solution: sample.solution,
    starter: "def add(a, b):\n    pass\n",
    exampleTests: ["add(1, 2) returns 3.", "add(-1, 1) returns 0."],
    hiddenTests: ["The sum read from data.txt."],
    dataFiles: SAMPLE_DATA,
  };
  const r = await writtenRig({ judge: () => goodVerdict({ yours: { time: "O(1)", space: "O(1)" } }) });
  try {
    const db = r.f.study.db;
    recordContainer(db, { reference: PYTHON_BASE, kind: "checking", recipe: { language: "python", base: PYTHON_BASE, libraries: [] }, sizeBytes: null, alreadyThere: true }, "cd");
    const checking = dockerCodeChecking(db, spawnRunner);

    // The item writer's tool: the reference runs through its own test program in the real box.
    const offer = await checking.offerFor("cd");
    assert.ok(offer !== null, "the course has its Python checking container");
    const runs = new TestRuns();
    const tool = makeRunTestsTool(offer, { db, job: "practice_writer", subject: "cd" }, runs);
    const good = await tool.run({ language: "python", solution: parts.solution, testProgram: parts.testProgram, dataFiles: parts.dataFiles });
    assert.equal(good.isError, false, good.text);
    assert.match(good.text, /reported 3 tests, and every one passed/);
    const bad = await tool.run({ language: "python", solution: sample.wrong, testProgram: parts.testProgram, dataFiles: parts.dataFiles });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /e1 FAIL: expected "3", got "4"/);
    assert.deepEqual(runs.runs.map((x) => [x.reported.length, x.passed.length, x.clean]), [[3, 3, true], [3, 0, true]]);

    // An item the writer would have kept, and the user working on it.
    const item = waitingItem(db, entryByKey(db, "cd", "two-pointers")!.id)!;
    const content = { ...item.content, workspace: "code_box", checks: ["tests", "judge"], code: parts, costs: { time: "O(1)", space: "O(1)" } };
    db.prepare("UPDATE practice_items SET content = ?, basis = 'tests_passed' WHERE id = ?").run(JSON.stringify(content), item.id);
    const d = new PracticeDoing({ db, studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir, codeChecking: checking }, writer: r.writer });
    assert.deepEqual(await d.codeBox(item.id), { ready: true });

    d.saveWork(item.id, { code: sample.wrong });
    const run = await d.runTests(item.id);
    assert.ok(run.ok);
    assert.deepEqual(run.run.tests.map((x) => [x.id, x.passed]), [["e1", false], ["e2", false]]);
    assert.deepEqual([run.run.tests[0]?.expected, run.run.tests[0]?.got], ["3", "4"]);
    assert.equal(run.run.userOutput, `${SAMPLE_OUTPUT}\n${SAMPLE_OUTPUT}`);
    assert.equal(attemptsOf(db, entryByKey(db, "cd", "two-pointers")!.id).length, 0, "Run counts for nothing");

    // Submit with the wrong code: every test, a miss at once, and no judge call.
    const failed = await d.submit(item.id);
    assert.ok(failed.ok);
    assert.equal(r.calls.filter((c) => c === "judge").length, 0);
    const attempt = attemptsOf(db, entryByKey(db, "cd", "two-pointers")!.id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["miss", "Not yet: 0 of 3 tests passed"]);
    const view = resultView(db, attempt.id)!;
    assert.deepEqual(view.tests?.tests.map((x) => x.id), ["e1", "e2", "h1"]);
    assert.deepEqual([view.tests?.tests[2]?.expected, view.tests?.tests[2]?.got], [null, null], "a hidden test never shows its values");
  } finally {
    r.dispose();
  }
  // A second item, passing: the tests pass in the real box and the judge then reads the approach.
  const r2 = await writtenRig({ judge: () => goodVerdict({ yours: { time: "O(1)", space: "O(1)" } }) });
  try {
    const db = r2.f.study.db;
    recordContainer(db, { reference: PYTHON_BASE, kind: "checking", recipe: { language: "python", base: PYTHON_BASE, libraries: [] }, sizeBytes: null, alreadyThere: true }, "cd");
    const item = waitingItem(db, entryByKey(db, "cd", "two-pointers")!.id)!;
    const content = { ...item.content, workspace: "code_box", checks: ["tests", "judge"], code: parts, costs: { time: "O(1)", space: "O(1)" } };
    db.prepare("UPDATE practice_items SET content = ?, basis = 'tests_passed' WHERE id = ?").run(JSON.stringify(content), item.id);
    const d = new PracticeDoing({ db, studyDir: r2.f.study.dir, clock: () => r2.f.now.value, call: { query: r2.model, tempRoot: r2.f.study.dir, codeChecking: dockerCodeChecking(db, spawnRunner) }, writer: r2.writer });
    d.saveWork(item.id, { code: sample.solution });
    assert.ok((await d.submit(item.id)).ok);
    const attempt = attemptsOf(db, entryByKey(db, "cd", "two-pointers")!.id)[0]!;
    assert.deepEqual([attempt.countedAs, attempt.verdict], ["pass", "Passed: every test, and 3 of 3 key points"]);
    assert.equal(r2.calls.filter((c) => c === "judge").length, 1, "the judge read the approach once, after the tests");
  } finally {
    r2.dispose();
  }
  // The guard: an endless program is stopped at the language's limit, its container removed, and the tests it did not reach have no result.
  const study = tempStudy();
  try {
    const record = readTestOutput(
      LANGUAGES[0] as Language,
      TESTS,
      "all",
      await runProject(docker, { image: PYTHON_BASE, language: { ...(LANGUAGES[0] as Language), timeLimitMs: 4000 }, files: projectFiles(LANGUAGES[0] as Language, "def add(a, b):\n    while True:\n        pass\n", SAMPLES.python.testProgram, SAMPLE_DATA), scope: "all" }),
    );
    assert.equal(record.timedOut, true);
    assert.equal(record.allPassed, false);
    assert.match(record.problem ?? "", /was stopped/);
    assert.equal((await docker.run(["ps", "--all", "--quiet", "--filter", "label=otto-sealed-run"])).stdout.trim(), "", "the container of a stopped run is removed");
  } finally {
    study.dispose();
  }
});

test("the writer's run_tests counts a run as the finished item's check does: a program that ends with an error, or reports a test twice, does not pass", async () => {
  const r = await writtenRig({});
  try {
    const db = r.f.study.db;
    const tool = (stdout: string, exitCode: number) => {
      const runner = new FakeRunner((c) => (c.args[0] === "run" ? { stdout, exitCode } : undefined));
      const offer: CodeOffer = { docker: new DockerCli(runner, "docker"), languages: [{ language: "python", image: "otto-check/cd:abc", base: PYTHON_BASE, libraries: [] }] };
      return makeRunTestsTool(offer, { db, job: "practice_writer", subject: "cd" }, new TestRuns());
    };
    const files = { language: "python", solution: "def add(a, b):\n    return a + b\n", testProgram: "print('tests')\n", dataFiles: [] };
    const passed = `${TEST_MARK}\te1\tpass\t3\t3\n${TEST_MARK}\th1\tpass\t5\t5\n`;
    const clean = await tool(passed, 0).run(files);
    assert.equal(clean.isError, false, clean.text);
    assert.match(clean.text, /reported 2 tests, and every one passed/);
    const crashed = await tool(passed, 1).run(files);
    assert.equal(crashed.isError, true);
    assert.match(crashed.text, /ended with exit code 1, so this run does not count/);
    assert.doesNotMatch(crashed.text, /every one passed/);
    const twice = await tool(`${passed}${TEST_MARK}\te1\tpass\t3\t3\n`, 0).run(files);
    assert.equal(twice.isError, true);
    assert.match(twice.text, /e1 was reported more than once/);
  } finally {
    r.dispose();
  }
});

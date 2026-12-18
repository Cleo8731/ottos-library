// The code box's tests (milestone 3, slice 5: PD-26): the language table's file names and steps, the script that writes the files into the
// sealed box, how a run of the test program is read (the marked lines, the user's own output apart, a test that never reported), and the
// editor's keys. Docker is a fake here; the real engine is in code-box-docker.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DockerCli } from "../src/core/containers/docker.ts";
import {
  CODE_TESTS_TIME_LIMIT_MS,
  TEST_MARK,
  dataFileProblem,
  declaredTests,
  dockerFailed,
  projectFiles,
  projectFingerprint,
  projectScript,
  readMarkedLines,
  readTestOutput,
  runProject,
  testContractText,
} from "../src/core/containers/code-tests.ts";
import { LANGUAGES, PYTHON, SCRATCH_DIR, languageById } from "../src/core/containers/languages.ts";
import { sealedRunArgs, type SealedRunResult } from "../src/core/containers/sealed-run.ts";
import { enterEdit, indentEdit } from "../src/renderer/practice/code-editor.ts";
import { FakeRunner } from "./helpers/fake-docker.ts";

const run = (over: Partial<SealedRunResult> = {}): SealedRunResult => ({ stdout: "", stderr: "", exitCode: 0, timedOut: false, outputCut: false, startError: null, durationMs: 700, containerLeftBehind: false, ...over });
const mark = (id: string, status: string, expected = "", got = ""): string => `${TEST_MARK}\t${id}\t${status}\t${expected}\t${got}`;

// ---- The table ---------------------------------------------------------------------------------------------------

test("every language has its own file for the user's code and for the test program, steps that run the test program with the scope, and a line on how it loads the user's file", () => {
  for (const l of LANGUAGES) {
    const p = l.project;
    assert.notEqual(p.userFile, p.testFile, l.id);
    assert.ok(p.steps.includes('"$1"'), `${l.id}: the scope reaches the test program as its argument`);
    assert.ok(p.steps.includes(SCRATCH_DIR), `${l.id}: everything runs from /work`);
    assert.ok(p.loads.length > 20, l.id);
    // A language that runs one file names the test file in its steps; one that builds the two together names both.
    assert.ok(p.steps.includes(p.testFile) || p.steps.includes(p.testFile.replace(/\.java$/, "")), `${l.id}: the steps run the test program`);
    // Nothing a model writes can be part of the steps: they hold no placeholder and only the table's own file names.
    assert.doesNotMatch(p.steps, /\$\{|\$\(/, l.id);
  }
  assert.deepEqual(
    LANGUAGES.map((l) => [l.id, l.project.userFile, l.project.testFile]),
    [
      ["python", "solution.py", "run_tests.py"],
      ["javascript", "solution.ts", "run_tests.ts"],
      ["java", "Solution.java", "RunTests.java"],
      ["c", "solution.c", "run_tests.c"],
      ["cpp", "solution.cpp", "run_tests.cpp"],
      ["go", "solution.go", "run_tests.go"],
      ["rust", "solution.rs", "run_tests.rs"],
      ["r", "solution.R", "run_tests.R"],
      ["ruby", "solution.rb", "run_tests.rb"],
      ["bash", "solution.sh", "run_tests.sh"],
    ],
  );
  // The compiled languages build the two files together: the user's file is never pasted into the test program by the app.
  assert.match(languageById("java")?.project.steps ?? "", /Solution\.java.*RunTests\.java/);
  assert.match(languageById("go")?.project.steps ?? "", /solution\.go.*run_tests\.go/);
});

test("a code box run is sealed like every run, gets the scratch space whatever the language, and reads its script from standard input", () => {
  for (const language of LANGUAGES) {
    const args = sealedRunArgs("otto-run-abc", "otto-check/cd:123", language, { scope: "examples" });
    const one = (name: string): string | undefined => args[args.indexOf(name) + 1];
    assert.equal(one("--network"), "none", language.id);
    assert.ok(args.includes("--read-only") && args.includes("--interactive"), language.id);
    assert.equal(one("--cap-drop"), "ALL", language.id);
    assert.equal(one("--user"), "65534:65534", language.id);
    assert.equal(one("--workdir"), SCRATCH_DIR, `${language.id}: the files and the data files are read from the folder the program runs in`);
    assert.ok(args.some((a) => a.startsWith(`${SCRATCH_DIR}:rw,exec,`)), `${language.id}: it has the scratch space`);
    assert.deepEqual(args.slice(-4), ["otto-check/cd:123", "sh", "-s", "examples"], language.id);
    for (const forbidden of ["-v", "--volume", "--mount", "--privileged", "--device", "-p"]) assert.ok(!args.includes(forbidden), `${language.id} ${forbidden}`);
  }
});

// ---- The script ---------------------------------------------------------------------------------------------------

test("the script writes each file with a quoted here-document, so nothing in a file is read as a command, and ends with the language's steps", () => {
  const nasty = "print('$(rm -rf /)')\n`id`\n$HOME \\n 'quote' \"double\" EOF\nOTTO_END_deadbeef";
  const script = projectScript(PYTHON, projectFiles(PYTHON, nasty, "import solution", [{ name: "data.csv", content: "a,b\n1,2" }]));
  const lines = script.split("\n");
  const heredocs = lines.filter((l) => l.startsWith("cat > "));
  assert.deepEqual(
    heredocs.map((l) => l.replace(/<<'OTTO_END_[0-9a-f]+'$/, "<<END")),
    ["cat > '/work/solution.py' <<END", "cat > '/work/run_tests.py' <<END", "cat > '/work/data.csv' <<END"],
  );
  const end = /<<'(OTTO_END_[0-9a-f]+)'/.exec(heredocs[0] ?? "")?.[1] ?? "";
  assert.ok(end !== "" && !nasty.includes(end) && nasty !== end, "the end marker occurs in no file");
  assert.ok(script.includes(`${nasty}\n${end}\n`), "a file is written exactly as it is");
  assert.ok(script.includes(`a,b\n1,2\n${end}\n`), "a file with no last new line gets one, so the marker is on a line of its own");
  assert.equal(lines.filter((l) => l === end).length, 3);
  assert.equal(lines.at(-2), PYTHON.project.steps);
});

test("a data file's name is a plain name that is not one the code box uses", () => {
  const go = languageById("go");
  assert.ok(go !== null);
  assert.equal(dataFileProblem(go, "cities.csv"), null);
  for (const bad of ["../x.csv", "a/b.csv", "", ".hidden", "a b.csv", "x;y", "solution.go", "run_tests.go", "main", "go"]) assert.notEqual(dataFileProblem(go, bad), null, bad);
  assert.notEqual(dataFileProblem(languageById("java") as never, "classes"), null);
});

test("a run sends the script on standard input, with the scope as the one argument and the code box's own time limit", async () => {
  const runner = new FakeRunner(() => ({ stdout: `${mark("e1", "pass", "3", "3")}\n` }));
  const result = await runProject(new DockerCli(runner, "docker"), { image: "img", language: PYTHON, files: projectFiles(PYTHON, "def f(): pass", "print('x')", []), scope: "all" }, () => "otto-run-x");
  assert.equal(result.exitCode, 0);
  const call = runner.calls[0];
  assert.equal(call?.options.timeoutMs, CODE_TESTS_TIME_LIMIT_MS);
  assert.match(call?.options.input ?? "", /^cat > '\/work\/solution\.py' <<'OTTO_END_/);
  assert.deepEqual(call?.args.slice(-3), ["sh", "-s", "all"]);
});

// ---- Reading a run ---------------------------------------------------------------------------------------------------

test("the marked lines are read by code, and everything else printed is the user's own output, even a line that starts before a mark", () => {
  const stdout = ["hello", "no new line first" + mark("e1", "pass", "3", "3"), "debugging", mark("h1", "fail", "a\\nb", "a\\\\b\\tc"), "done"].join("\n");
  const { reported, userOutput } = readMarkedLines(stdout);
  assert.deepEqual([...reported], [
    ["e1", { passed: true, expected: "3", got: "3" }],
    ["h1", { passed: false, expected: "a\nb", got: "a\\b\tc" }],
  ]);
  assert.equal(userOutput, "hello\nno new line first\ndebugging\ndone");
  // A mark that is not a whole line (no id, or neither pass nor fail) is the user's text.
  const odd = readMarkedLines(`${TEST_MARK} lost\n${TEST_MARK}\tx\tmaybe\t1\t2\n`);
  assert.equal(odd.reported.size, 0);
  assert.match(odd.userOutput, /lost/);
  // Windows line ends do not leave a carriage return in what came.
  assert.equal(readMarkedLines(`${mark("e1", "pass", "1", "1")}\r\n`).reported.get("e1")?.got, "1");
  // A test reported twice counts as its later line: anything the user's code printed came before the test program's own line.
  assert.equal(readMarkedLines(`${mark("e1", "pass", "1", "1")}\n${mark("e1", "fail", "1", "2")}\n`).reported.get("e1")?.passed, false);
  assert.deepEqual(readMarkedLines(`${mark("e1", "pass", "1", "1")}\n${mark("e1", "pass", "1", "1")}\n${mark("e2", "pass", "1", "1")}\n`).repeated, ["e1"], "and is named, so a writer's test program can be sent back");
});

test("the tests are named e1, e2, ... and h1, h2, ...; a run of the examples reads only the example tests, even when the program printed the hidden ones", () => {
  const declared = declaredTests({ exampleTests: ["one", "two"], hiddenTests: ["a big list"] });
  assert.deepEqual(declared.map((t) => [t.id, t.hidden]), [["e1", false], ["e2", false], ["h1", true]]);
  const printed = [mark("e1", "pass", "1", "1"), mark("e2", "fail", "2", "3"), mark("h1", "pass", "x", "x")].join("\n");
  const examples = readTestOutput(PYTHON, declared, "examples", run({ stdout: printed }));
  assert.deepEqual(examples.results.map((r) => r.id), ["e1", "e2"], "a hidden test's line is never read in an examples run");
  assert.equal(examples.allPassed, false);
  assert.deepEqual([examples.results[1]?.expected, examples.results[1]?.got], ["2", "3"]);
  const all = readTestOutput(PYTHON, declared, "all", run({ stdout: [mark("e1", "pass"), mark("e2", "pass"), mark("h1", "pass")].join("\n"), stderr: "warning\n" }));
  assert.equal(all.allPassed, true);
  assert.equal(all.problem, null);
  assert.equal(all.errorOutput, "warning");
});

test("what the user's code printed while a hidden test ran is not shown to them, so a program that prints its input does not show the hidden inputs", () => {
  const declared = declaredTests({ exampleTests: ["one", "two"], hiddenTests: ["a hidden case"] });
  const stdout = ["before", mark("e1", "pass"), "while two ran", mark("e2", "pass"), "input of the hidden case: 30", mark("h1", "pass"), "after the last test"].join("\n");
  const all = readTestOutput(PYTHON, declared, "all", run({ stdout }));
  assert.equal(all.userOutput, "before\nwhile two ran\ninput of the hidden case: 30\nafter the last test", "the record keeps all of it");
  assert.equal(all.shownOutput, "before\nwhile two ran", "the screen shows only what came with the example tests, and not what follows a hidden test");
  // After an example test as the last one (an examples run), the end of the output is shown.
  const examples = readTestOutput(PYTHON, declared, "examples", run({ stdout: ["a", mark("e1", "pass"), "b", mark("e2", "pass"), "done"].join("\n") }));
  assert.equal(examples.shownOutput, "a\nb\ndone");
  const { segments, tail } = readMarkedLines(stdout);
  assert.deepEqual(segments.map((x) => [x.id, x.text]), [["e1", "before"], ["e2", "while two ran"], ["h1", "input of the hidden case: 30"]]);
  assert.equal(tail, "after the last test");
});

test("a test with no line, a stop at the time limit and a program that never got to its tests are each a failed test with a plain reason", () => {
  const declared = declaredTests({ exampleTests: ["one", "two"], hiddenTests: ["h"] });
  const stopped = readTestOutput(PYTHON, declared, "all", run({ stdout: `${mark("e1", "pass")}\nstep\n`, timedOut: true, exitCode: null }));
  assert.equal(stopped.allPassed, false, "a run stopped at the limit never counts as passed");
  assert.deepEqual(stopped.results.map((r) => r.reported), [true, false, false]);
  assert.match(stopped.problem ?? "", /took longer than 60 seconds and was stopped, so 2 tests reported a result/);
  assert.equal(stopped.userOutput, "step");
  const crashed = readTestOutput(PYTHON, declared, "all", run({ stderr: "  File \"solution.py\", line 1\nSyntaxError: invalid syntax\n", exitCode: 1 }));
  assert.match(crashed.problem ?? "", /No test reported a result/);
  assert.match(crashed.errorOutput, /SyntaxError/);
  const half = readTestOutput(PYTHON, declared, "all", run({ stdout: `${mark("e1", "pass")}\n${mark("e2", "pass")}\n`, exitCode: 1 }));
  assert.match(half.problem ?? "", /ended before one test reported a result \(exit code 1\)/);
  assert.equal(half.allPassed, false);
});

test("a failure of Docker itself is not a result: the program could not start, or the engine was lost", () => {
  assert.equal(dockerFailed({ exitCode: null, startError: "ENOENT", stderr: "" }), true);
  assert.equal(dockerFailed({ exitCode: 125, startError: null, stderr: "docker: Error response from daemon: No such image: x\n" }), true);
  assert.equal(dockerFailed({ exitCode: 1, startError: null, stderr: "SyntaxError: invalid syntax" }), false, "the user's own error is a result");
  assert.equal(dockerFailed({ exitCode: 125, startError: null, stderr: "my program printed 125" }), false);
});

test("a fingerprint changes when anything the tests ran changes, whatever the order of the data files", () => {
  const a = projectFingerprint(PYTHON, "sol", "tests", [{ name: "a.csv", content: "1" }, { name: "b.csv", content: "2" }]);
  assert.equal(a, projectFingerprint(PYTHON, "sol", "tests", [{ name: "b.csv", content: "2" }, { name: "a.csv", content: "1" }]));
  for (const other of [projectFingerprint(PYTHON, "sol2", "tests", []), projectFingerprint(PYTHON, "sol", "tests2", []), projectFingerprint(languageById("ruby") as never, "sol", "tests", []), projectFingerprint(PYTHON, "sol", "tests", [{ name: "a.csv", content: "9" }])]) assert.notEqual(a, other);
});

test("the contract the item writer reads names the files, the scope, the marked line and how the tests are named", () => {
  for (const l of LANGUAGES) {
    const text = testContractText(l);
    assert.ok(text.includes(l.project.userFile) && text.includes(l.project.testFile), l.id);
    assert.ok(text.includes(TEST_MARK) && text.includes("`examples`") && text.includes("`all`") && text.includes("e1") && text.includes("h1"), l.id);
  }
});

// ---- The editor's keys --------------------------------------------------------------------------------------------------

test("Tab inserts spaces up to the next stop, Shift+Tab takes them away, and a selection of several lines moves as a block", () => {
  assert.deepEqual(indentEdit({ value: "x", start: 1, end: 1 }, 4, false), { value: "x   ", start: 4, end: 4 });
  assert.deepEqual(indentEdit({ value: "", start: 0, end: 0 }, 4, false), { value: "    ", start: 4, end: 4 });
  assert.deepEqual(indentEdit({ value: "a\n  b", start: 4, end: 4 }, 4, false), { value: "a\n    b", start: 6, end: 6 }, "the stop is counted from the line's start");
  assert.deepEqual(indentEdit({ value: "    x", start: 5, end: 5 }, 4, true), { value: "x", start: 1, end: 1 });
  assert.deepEqual(indentEdit({ value: "  x", start: 3, end: 3 }, 4, true), { value: "x", start: 1, end: 1 }, "fewer spaces than a stop come off whole");
  assert.deepEqual(indentEdit({ value: "ab", start: 0, end: 0 }, 2, true), { value: "ab", start: 0, end: 0 });
  // Several lines: each moves, and the selection still covers them.
  const block = indentEdit({ value: "a\nb\nc", start: 0, end: 3 }, 2, false);
  assert.deepEqual(block, { value: "  a\n  b\nc", start: 2, end: 7 });
  assert.deepEqual(indentEdit({ value: block.value, start: block.start, end: block.end }, 2, true), { value: "a\nb\nc", start: 0, end: 3 });
  // Part of one line is replaced by spaces; a selection that ends at the start of a line leaves that line alone.
  assert.deepEqual(indentEdit({ value: "abc", start: 1, end: 2 }, 4, false), { value: "a   c", start: 4, end: 4 });
  assert.equal(indentEdit({ value: "a\nb\nc", start: 0, end: 2 }, 2, false).value, "  a\nb\nc");
});

test("Enter keeps the line's indentation, and goes one level deeper after a colon or an opening bracket", () => {
  assert.deepEqual(enterEdit({ value: "  x = 1", start: 7, end: 7 }, 4), { value: "  x = 1\n  ", start: 10, end: 10 });
  assert.deepEqual(enterEdit({ value: "def f():", start: 8, end: 8 }, 4), { value: "def f():\n    ", start: 13, end: 13 });
  assert.deepEqual(enterEdit({ value: "if (x) {", start: 8, end: 8 }, 2), { value: "if (x) {\n  ", start: 11, end: 11 });
  assert.deepEqual(enterEdit({ value: "ab", start: 1, end: 1 }, 4), { value: "a\nb", start: 2, end: 2 }, "in the middle of a line the text after stays");
});

// The line under the code editor after Run (M79): its words for each outcome, and how far the page moves to show the result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scrollDelta } from "../src/renderer/scroll-to-show.ts";
import { errorLine, firstLine, seconds, summarizeRun } from "../src/renderer/practice/run-summary.ts";
import type { TestsView } from "../src/shared/practice-item.ts";

function view(passed: boolean[], more: Partial<TestsView> = {}, reported = true): TestsView {
  return {
    scope: "examples",
    tests: passed.map((p, i) => ({ id: `e${i + 1}`, name: `Test ${i + 1}`, hidden: false, reported, passed: p, expected: "", got: "" })),
    passedCount: passed.filter(Boolean).length,
    userOutput: "",
    errorOutput: "",
    problem: null,
    allPassed: passed.length > 0 && passed.every(Boolean),
    durationMs: 4800,
    ...more,
  };
}

test("a run in progress says Running", () => {
  assert.deepEqual(summarizeRun({ running: true, run: view([true]), failure: null }), { tone: "running", text: "Running…", took: null });
});

test("some tests passed: the count and the time", () => {
  const s = summarizeRun({ running: false, run: view([true, true, false]), failure: null });
  assert.deepEqual(s, { tone: "bad", text: "2 of 3 example tests passed", took: "4.8 s" });
});

test("all tests passed", () => {
  const s = summarizeRun({ running: false, run: view([true, true, true]), failure: null });
  assert.deepEqual(s, { tone: "good", text: "All 3 example tests passed", took: "4.8 s" });
});

test("code that did not build: the first line of the error text", () => {
  const run = view([false, false], { errorOutput: "\nSyntaxError: expected ':'\n  more", problem: "No test reported a result." }, false);
  assert.equal(summarizeRun({ running: false, run, failure: null })?.text, "Could not run: SyntaxError: expected ':'");
});

test("a stopped run with no error text: the problem's first line", () => {
  const run = view([false], { problem: "The run took longer than 10 seconds and was stopped, so no test reported a result." }, false);
  assert.match(summarizeRun({ running: false, run, failure: null })?.text ?? "", /^Could not run: The run took longer/);
});

test("a run that could not start: the reason's first line", () => {
  assert.equal(summarizeRun({ running: false, run: null, failure: "Docker is not running.\nStart it and try again." })?.text, "Could not run: Docker is not running.");
});

test("no Run yet: no line", () => {
  assert.equal(summarizeRun({ running: false, run: null, failure: null }), null);
});

test("helpers: first line and seconds", () => {
  assert.equal(firstLine("\n \nfirst\nsecond"), "first");
  assert.equal(seconds(1200), "1.2 s");
  assert.equal(seconds(4800), "4.8 s");
});

test("scrollDelta: a block already in view stays; one below moves up to its bottom; a tall one goes to its top", () => {
  assert.equal(scrollDelta(100, 200, 12, 600), 0);
  assert.equal(scrollDelta(500, 300, 12, 600), 200);
  assert.equal(scrollDelta(-50, 100, 12, 600), -62);
  assert.equal(scrollDelta(300, 900, 12, 600), 288);
});

test("errorLine: a compiler's first line, or Python's last line", () => {
  assert.equal(errorLine("main.cpp:3:5: error: expected ';'\n  3 | int x\n"), "main.cpp:3:5: error: expected ';'");
  assert.equal(errorLine('  File "solution.py", line 3\n    def f(\n         ^\nSyntaxError: invalid syntax\n'), "SyntaxError: invalid syntax");
  assert.equal(errorLine('Traceback (most recent call last):\n  File "solution.py", line 9, in <module>\nNameError: name \'x\' is not defined'), "NameError: name 'x' is not defined");
});

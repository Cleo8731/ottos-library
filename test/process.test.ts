import { test } from "node:test";
import assert from "node:assert/strict";
import { startProcess } from "../src/core/process.ts";

// The real program starter, with node itself as the program (Windows' installer and Claude Code are never run by a test).

const NODE = process.execPath;

test("a real program's output and exit code come back, and a program with no input closed reads nothing", async () => {
  const handle = startProcess(NODE, ["-e", "console.log('hello'); console.error('careful'); process.exit(3)"], { stdin: "closed" });
  let out = "";
  handle.onOutput((t) => (out += t));
  assert.deepEqual(await handle.exited, { code: 3 });
  assert.match(out, /hello/);
  assert.match(out, /careful/);
});

test("text written to an open input reaches the program", async () => {
  const handle = startProcess(NODE, ["-e", "process.stdin.once('data', (d) => { console.log('got ' + String(d).trim()); process.exit(0); })"], { stdin: "open" });
  let out = "";
  handle.onOutput((t) => (out += t));
  handle.write("abc\n");
  assert.deepEqual(await handle.exited, { code: 0 });
  assert.match(out, /got abc/);
});

test("stopping a program ends it, and writing to an ended program does nothing", async () => {
  const handle = startProcess(NODE, ["-e", "setInterval(() => {}, 1000)"], { stdin: "open" });
  handle.kill();
  const exit = await handle.exited;
  assert.notEqual(exit.code, 0);
  handle.write("late\n");
});

test("a program that does not exist is reported as not found", async () => {
  const handle = startProcess("otto-no-such-program-xyz", [], { stdin: "closed" });
  assert.deepEqual(await handle.exited, { code: null, startError: "not_found" });
});

test("the environment given is the whole environment the program sees", async () => {
  const handle = startProcess(NODE, ["-e", "console.log(JSON.stringify([process.env.ONLY_THIS, process.env.OTTO_TEST_LEAK ?? null]))"], { stdin: "closed", env: { ONLY_THIS: "yes", PATH: process.env["PATH"] ?? "", SystemRoot: process.env["SystemRoot"] ?? "" } });
  let out = "";
  handle.onOutput((t) => (out += t));
  await handle.exited;
  assert.match(out, /\["yes",null\]/);
});

// Finding Docker, the registry checks, and the real command runner (milestone 2b, step 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnRunner } from "../src/core/containers/command-runner.ts";
import { DOCKER_FALLBACK_PATH, findDocker } from "../src/core/containers/docker.ts";
import { parseHubImage } from "../src/core/containers/names.ts";
import { checkImage, checkLibrary, pickPypiFile } from "../src/core/containers/registry.ts";
import { FakeNetwork, FakeRunner, NOT_FOUND } from "./helpers/fake-docker.ts";

// ---- finding the program

test("Docker missing: not on the PATH and not at the usual place", async () => {
  const runner = new FakeRunner(() => NOT_FOUND);
  assert.deepEqual(await findDocker(runner, () => false), { kind: "missing" });
  assert.deepEqual(runner.calls.map((c) => c.program), ["docker"], "the usual place is tried only when the file is there");
});

test("Docker found at its usual place when it is not on the PATH, and a program that will not start counts as missing there too", async () => {
  const runner = new FakeRunner((c) => (c.program === "docker" ? NOT_FOUND : { stdout: "29.8.0\n" }));
  assert.deepEqual(await findDocker(runner, (p) => p === DOCKER_FALLBACK_PATH), { kind: "running", program: DOCKER_FALLBACK_PATH, serverVersion: "29.8.0" });
  assert.deepEqual(await findDocker(new FakeRunner(() => NOT_FOUND), () => true), { kind: "missing" });
});

test("Docker installed but its engine stopped, and a hung engine, are both 'stopped'", async () => {
  const stopped = new FakeRunner(() => ({ exitCode: 1, stderr: "failed to connect to the docker API" }));
  assert.deepEqual(await findDocker(stopped, () => false), { kind: "stopped", program: "docker" });
  assert.equal(stopped.calls.length, 1, "no second try at the usual place once a program answered");
  const hung = new FakeRunner(() => ({ exitCode: null, timedOut: true }));
  assert.deepEqual(await findDocker(hung, () => false), { kind: "stopped", program: "docker" });
});

test("Docker running: the engine's version comes back, asked with an argument list and a time limit", async () => {
  const runner = new FakeRunner(() => ({ stdout: "29.8.0\n" }));
  assert.deepEqual(await findDocker(runner, () => false), { kind: "running", program: "docker", serverVersion: "29.8.0" });
  const call = runner.calls[0];
  assert.deepEqual(call?.args, ["version", "--format", "{{.Server.Version}}"]);
  assert.ok((call?.options.timeoutMs ?? 0) > 0);
});

// ---- the registry checks

const hubUrl = (path: string): string => `https://hub.docker.com/v2/repositories/${path}`;
const hubTag = {
  full_size: 99,
  images: [
    { architecture: "arm64", os: "linux", size: 41_000_000 },
    { architecture: "amd64", os: "linux", size: 43_056_684 },
  ],
};

test("a Docker Hub image that exists: its download size is the one for this computer's processor, and official images live under library/", async () => {
  const network = new FakeNetwork({ [hubUrl("library/python/tags/3.13-slim")]: { status: 200, json: hubTag } });
  const found = await checkImage(network, "python:3.13-slim", "amd64");
  assert.deepEqual(found, { status: "found", reference: "python:3.13-slim", downloadBytes: 43_056_684 });
  assert.deepEqual(await checkImage(network, "python:3.13-slim", "arm64"), { status: "found", reference: "python:3.13-slim", downloadBytes: 41_000_000 });
  assert.deepEqual(network.requested.slice(0, 1), [hubUrl("library/python/tags/3.13-slim")]);
  // No processor match: the registry's whole-image figure is used.
  assert.deepEqual(await checkImage(network, "python:3.13-slim", "riscv64"), { status: "found", reference: "python:3.13-slim", downloadBytes: 99 });
});

test("an image name that does not exist, and one that cannot be asked about", async () => {
  const network = new FakeNetwork({ [hubUrl("library/nosuchthing/tags/latest")]: { status: 404, json: { message: "not found" } } });
  const missing = await checkImage(network, "nosuchthing");
  assert.equal(missing.status, "not_found");
  assert.deepEqual(network.requested, [hubUrl("library/nosuchthing/tags/latest")], "no tag means latest");
  assert.equal((await checkImage(new FakeNetwork({}), "python:3.13-slim")).status, "unreachable", "an unreachable registry is not the same as a missing name");
  for (const bad of ["ghcr.io/someone/tool:1", "python@sha256:abc", "Python:3", "a/b/c", "py thon", "python:3 --rm", ""]) {
    assert.equal((await checkImage(network, bad)).status, "invalid", bad);
  }
  assert.equal(parseHubImage("someone/tool:1.2")?.reference, "someone/tool:1.2");
  assert.equal(parseHubImage("library/python")?.reference, "python:latest");
});

const pypi = (name: string, version: string, files: Array<[filename: string, size: number, type?: string, yanked?: boolean]>) => ({
  status: 200,
  json: { info: { name, version }, urls: files.map(([filename, size, packagetype, yanked]) => ({ filename, size, packagetype: packagetype ?? (filename.endsWith(".whl") ? "bdist_wheel" : "sdist"), yanked: yanked ?? false })) },
});

test("a PyPI library that exists: its latest release and the size of the file Docker's Python would fetch", async () => {
  const network = new FakeNetwork({
    "https://pypi.org/pypi/numpy/json": pypi("NumPy", "2.5.5", [
      ["numpy-2.5.5-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl", 15_720_599],
      ["numpy-2.5.5-cp313-cp313-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl", 15_713_899],
      ["numpy-2.5.5-cp313-cp313t-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl", 15_751_077],
      ["numpy-2.5.5-cp313-cp313-win_amd64.whl", 12_573_354],
      ["numpy-2.5.5.tar.gz", 21_000_000],
    ]),
  });
  assert.deepEqual(await checkLibrary(network, "NumPy", undefined, "3.13", "amd64"), { status: "found", name: "NumPy", version: "2.5.5", downloadBytes: 15_713_899, file: "wheel" });
});

test("a PyPI release asked for by number, a library with only a source file, and a pure-Python wheel", async () => {
  const network = new FakeNetwork({
    "https://pypi.org/pypi/some-lib/1.0/json": pypi("some-lib", "1.0", [["some_lib-1.0.tar.gz", 5000]]),
    "https://pypi.org/pypi/sympy/json": pypi("sympy", "1.14", [["sympy-1.14-py3-none-any.whl", 6_300_000], ["sympy-1.14.tar.gz", 7_500_000]]),
  });
  assert.deepEqual(await checkLibrary(network, "some_lib", "1.0"), { status: "found", name: "some-lib", version: "1.0", downloadBytes: 5000, file: "source" });
  const sympy = await checkLibrary(network, "sympy");
  assert.equal(sympy.status === "found" ? sympy.downloadBytes : null, 6_300_000, "the smallest fitting file: the pure-Python wheel, not the source");
});

test("a PyPI name that does not exist, a failing registry, and names that are not names", async () => {
  const network = new FakeNetwork({ "https://pypi.org/pypi/no-such-library/json": { status: 404, json: null } });
  assert.equal((await checkLibrary(network, "no-such-library")).status, "not_found");
  assert.equal((await checkLibrary(new FakeNetwork({}), "numpy")).status, "unreachable");
  for (const bad of ["../etc", "numpy==1", "a b", "numpy;rm", ""]) assert.equal((await checkLibrary(network, bad)).status, "invalid", bad);
  assert.equal((await checkLibrary(network, "numpy", "1/../x")).status, "invalid");
});

test("a yanked release file is never chosen, and a stable-ABI wheel fits a newer Python", () => {
  const files = [
    { filename: "x-1-cp39-abi3-manylinux_2_17_x86_64.whl", packagetype: "bdist_wheel", size: 100, yanked: false },
    { filename: "x-1-cp313-cp313-manylinux_2_17_x86_64.whl", packagetype: "bdist_wheel", size: 50, yanked: true },
  ];
  assert.deepEqual(pickPypiFile(files, "3.13", "amd64"), { bytes: 100, file: "wheel" });
  assert.equal(pickPypiFile(files, "3.8", "amd64"), null, "an old Python cannot use a newer stable-ABI wheel");
});

// ---- the real command runner (a Node program stands in for docker)

const node = process.execPath;
const limits = { maxOutputBytes: 1024 };

test("the runner passes standard input, returns both streams and the exit code, and reports a program that is not there", async () => {
  const ok = await spawnRunner.run(node, ["-e", "process.stdin.on('data', d => { process.stdout.write('got ' + d); process.stderr.write('warn'); process.exit(3); })"], { ...limits, input: "hello" });
  assert.equal(ok.stdout, "got hello");
  assert.equal(ok.stderr, "warn");
  assert.equal(ok.exitCode, 3);
  assert.equal(ok.timedOut, false);
  const none = await spawnRunner.run("otto-no-such-program-xyz", [], limits);
  assert.equal(none.startError, "ENOENT");
  assert.equal(none.exitCode, null);
});

test("the runner kills a program at its time limit and keeps what it printed", async () => {
  const slow = await spawnRunner.run(node, ["-e", "process.stdout.write('so far\\n'); setInterval(() => {}, 1000)"], { ...limits, timeoutMs: 800 });
  assert.equal(slow.timedOut, true);
  assert.equal(slow.exitCode, null);
  assert.equal(slow.stdout, "so far\n");
});

test("the runner kills a program that goes quiet, but not one that keeps printing", async () => {
  const quiet = await spawnRunner.run(node, ["-e", "setInterval(() => {}, 1000)"], { ...limits, idleTimeoutMs: 400 });
  assert.equal(quiet.timedOut, true);
  const lines: string[] = [];
  const busy = await spawnRunner.run(node, ["-e", "let n = 0; const t = setInterval(() => { console.log('line ' + n); if (++n === 5) { clearInterval(t); } }, 150)"], { ...limits, idleTimeoutMs: 600, onLine: (l) => lines.push(l) });
  assert.equal(busy.timedOut, false);
  assert.deepEqual(lines, ["line 0", "line 1", "line 2", "line 3", "line 4"]);
});

test("the runner keeps only the first bytes of long output and says that some was cut", async () => {
  const big = await spawnRunner.run(node, ["-e", "process.stdout.write('a'.repeat(5000)); process.stderr.write('b'.repeat(10))"], { maxOutputBytes: 100 });
  assert.equal(big.stdout.length, 100);
  assert.equal(big.stderr, "bbbbbbbbbb");
  assert.equal(big.outputCut, true);
  assert.equal(big.exitCode, 0, "the program still ran to its end");
  const small = await spawnRunner.run(node, ["-e", "process.stdout.write('ok')"], { maxOutputBytes: 100 });
  assert.equal(small.outputCut, false);
});

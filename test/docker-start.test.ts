// Starting Docker Desktop by itself (docker-start.ts), where the app uses it (the code tool), and the fakes the screenshot tours use.
// Docker, the clock and the programs the app opens are all fakes: nothing is started and nothing waits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dockerCodeChecking } from "../src/core/containers/code-tool.ts";
import { DOCKER_DESKTOP_PATH, DOCKER_START_TIMEOUT_MS, DockerStarter, RECENT_FAILURE_MS, dockerStartTimedOutReason, type DockerStarterDeps } from "../src/core/containers/docker-start.ts";
import { DOCKER_FALLBACK_PATH } from "../src/core/containers/docker.ts";
import { recordContainer } from "../src/core/containers/store.ts";
import { checkingMessage, type DockerStartStatus } from "../src/shared/checking.ts";
import { fakeNoDocker, fakeStoppedDocker, fakeSwitches, refusingLaunch } from "../src/main/fakes.ts";
import { DockerInstaller } from "../src/core/docker-install.ts";
import { findDocker } from "../src/core/containers/docker.ts";
import { FakeRunner, NOT_FOUND } from "./helpers/fake-docker.ts";
import { tempStudy } from "./helpers/temp.ts";

const STOPPED = { exitCode: 1, stderr: "failed to connect to the docker API" };
const RUNNING = { stdout: "29.8.0\n" };

/** A starter whose clock moves only when it sleeps, so a start that never ends takes no real time. `answers` is what each look at the engine finds, in order; the last one repeats. */
function rig(answers: Array<typeof STOPPED | typeof RUNNING | typeof NOT_FOUND>, extra: Partial<DockerStarterDeps> & { launchResult?: () => Promise<boolean> } = {}) {
  let clock = 1_000_000;
  let looks = 0;
  const runner = new FakeRunner(() => answers[Math.min(looks++, answers.length - 1)]);
  const launched: Array<{ program: string; args: readonly string[] }> = [];
  const statuses: DockerStartStatus[] = [];
  const logged: Array<{ kind: string; data: Record<string, unknown> }> = [];
  const { launchResult, ...deps } = extra;
  const starter = new DockerStarter({
    runner,
    launch: async (program, args) => {
      launched.push({ program, args });
      return launchResult === undefined ? true : launchResult();
    },
    fileExists: (p) => p === DOCKER_DESKTOP_PATH,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    onChange: (s) => void statuses.push(s),
    log: (kind, data) => void logged.push({ kind, data }),
    ...deps,
  });
  return { starter, runner, launched, statuses, logged, looks: () => looks };
}

test("when Docker already runs, nothing is started and the status is not touched", async () => {
  const r = rig([RUNNING]);
  assert.deepEqual(await r.starter.ensure(), { kind: "running", program: "docker", serverVersion: "29.8.0" });
  assert.deepEqual(r.launched, []);
  assert.deepEqual(r.starter.status(), { state: "idle" });
  assert.deepEqual(r.statuses, []);
});

test("when Docker is not installed, nothing is started: the answer is that it is missing", async () => {
  const r = rig([NOT_FOUND]);
  assert.deepEqual(await r.starter.ensure(), { kind: "missing" });
  assert.deepEqual(r.launched, []);
  assert.deepEqual(r.statuses, []);
});

test("a stopped Docker Desktop is opened, the engine is looked at every 2 seconds, and the start is logged with its time", async () => {
  // The first look finds it stopped; after the launch, two more looks find it stopped; the next finds it running.
  const r = rig([STOPPED, STOPPED, STOPPED, STOPPED, RUNNING]);
  const state = await r.starter.ensure();
  assert.equal(state.kind, "running");
  assert.deepEqual(r.launched, [{ program: DOCKER_DESKTOP_PATH, args: [] }]);
  assert.deepEqual(
    r.statuses.map((s) => s.state),
    ["starting", "started"],
  );
  const starting = r.statuses[0];
  assert.ok(starting?.state === "starting" && !Number.isNaN(Date.parse(starting.since)));
  assert.deepEqual(r.starter.status(), { state: "started" });
  // Four looks after the launch with a 2 s wait between them: 6 seconds in all.
  assert.deepEqual(r.logged, [{ kind: "docker_started", data: { seconds: 6 } }]);
});

test("without Docker Desktop's own program the Docker command line opens it", async () => {
  const r = rig([STOPPED, RUNNING], { fileExists: () => false });
  await r.starter.ensure();
  assert.deepEqual(r.launched, [{ program: "docker", args: ["desktop", "start", "--detach"] }]);
});

test("an engine that never answers fails the start at the guard, with the words that name the 5 minutes", async () => {
  const r = rig([STOPPED]);
  const state = await r.starter.ensure();
  assert.equal(state.kind, "stopped");
  const status = r.starter.status();
  assert.deepEqual(status, { state: "failed", reason: "Docker Desktop did not finish starting within 5 minutes. Open it from the Start menu and wait until it says it is running, then try again." });
  assert.equal(dockerStartTimedOutReason(), status.state === "failed" ? status.reason : "");
  assert.equal(DOCKER_START_TIMEOUT_MS, 300_000);
  assert.deepEqual(
    r.statuses.map((s) => s.state),
    ["starting", "failed"],
  );
  assert.equal(r.logged[0]?.kind, "docker_start_failed");
  assert.deepEqual(r.logged[0]?.data, { seconds: 300, reason: "timed_out" });
});

test("a program that cannot be launched fails the start at once", async () => {
  const r = rig([STOPPED], { launchResult: async () => false });
  assert.equal((await r.starter.ensure()).kind, "stopped");
  assert.deepEqual(r.starter.status(), { state: "failed", reason: "The app could not start Docker Desktop. Open it from the Start menu, then try again." });
  assert.equal(r.runner.calls.length, 1, "no waiting and no more looks");
  assert.equal(r.logged[0]?.kind, "docker_start_failed");
  assert.equal(r.logged[0]?.data["reason"], "could_not_launch");
});

test("two asks during one start wait for the same start and open Docker Desktop once", async () => {
  const r = rig([STOPPED, STOPPED, RUNNING]);
  const [a, b] = await Promise.all([r.starter.ensure(), r.starter.ensure()]);
  assert.equal(a.kind, "running");
  assert.equal(b, a);
  assert.equal(r.launched.length, 1);
  assert.deepEqual(
    r.statuses.map((s) => s.state),
    ["starting", "started"],
  );
});

test("a later ask that finds Docker running does not change a started status; a failure shown earlier is cleared", async () => {
  const r = rig([STOPPED, RUNNING, RUNNING]);
  await r.starter.ensure();
  assert.deepEqual(r.starter.status(), { state: "started" });
  const count = r.statuses.length;
  await r.starter.ensure();
  assert.deepEqual(r.starter.status(), { state: "started" });
  assert.equal(r.statuses.length, count);

  const failed = rig([STOPPED, RUNNING], { launchResult: async () => false });
  await failed.starter.ensure();
  assert.equal(failed.starter.status().state, "failed");
  await failed.starter.ensure();
  assert.deepEqual(failed.starter.status(), { state: "idle" });
});

test("a caller that reuses a recent failure gets it without waiting for another start; a plain ask starts again", async () => {
  let clock = 5_000_000;
  const r = rig([STOPPED, STOPPED, STOPPED], { launchResult: async () => false, now: () => clock });
  await r.starter.ensure();
  assert.equal(r.launched.length, 1);
  clock += RECENT_FAILURE_MS - 1;
  assert.equal((await r.starter.ensure({ reuseRecentFailure: true })).kind, "stopped");
  assert.equal(r.launched.length, 1, "the failure from a moment ago stands");
  await r.starter.ensure();
  assert.equal(r.launched.length, 2, "a press of a button always tries again");
  clock += RECENT_FAILURE_MS;
  await r.starter.ensure({ reuseRecentFailure: true });
  assert.equal(r.launched.length, 3, "an old failure is tried again");
});

// ---- the code tool uses it

test("the code tool starts Docker when a subject has a recorded container, and never asks Docker when it has none", async () => {
  const study = tempStudy();
  try {
    let ensured = 0;
    const runner = new FakeRunner(() => undefined);
    const checking = dockerCodeChecking(study.db, runner, undefined, async () => {
      ensured++;
      return { kind: "stopped", program: "docker" };
    });
    assert.equal(await checking.offerFor("cd"), null);
    assert.equal(ensured, 0, "no recorded container: Docker is not asked, so nothing is started");
    recordContainer(study.db, { reference: "otto-check/cd:abc123", kind: "checking", recipe: { language: "python", base: "python:3.13-slim", libraries: [] }, sizeBytes: 1 }, "cd", () => new Date("2026-12-06T10:00:00Z"));
    assert.equal(await checking.offerFor("cd"), null, "Docker did not start: no tool, and no throw");
    assert.equal(ensured, 1);
    assert.equal(await checking.engine?.(), "stopped");
    assert.equal(ensured, 2);
    const throwing = dockerCodeChecking(study.db, runner, undefined, async () => {
      throw new Error("boom");
    });
    assert.equal(await throwing.offerFor("cd"), null, "offerFor never throws");
  } finally {
    study.dispose();
  }
});

test("Settings' words for a missing and a stopped Docker Desktop", () => {
  const stateOf = (docker: "missing" | "stopped"): Parameters<typeof checkingMessage>[0] => ({ docker, engineVersion: null, downloadUrl: "https://example.test" });
  const missing = checkingMessage(stateOf("missing"));
  assert.equal(missing.showDownload, true);
  assert.ok(missing.text.endsWith("Docker Desktop is free for personal use."));
  assert.equal(checkingMessage(stateOf("stopped")).text, "Docker Desktop is installed but not running. The app starts it by itself when it needs to run code, or you can start it now.");
});

// ---- the fakes for the tours

test("the Docker fake switches are honoured only for a project run or a screenshot run", () => {
  const env = { OTTO_FAKE_NO_DOCKER: "1", OTTO_FAKE_DOCKER_STOPPED: "1", OTTO_FAKE_WAIT_MS: "50" };
  assert.deepEqual(fakeSwitches(env, false), { noGit: false, signedOut: false, noDocker: true, dockerStopped: true, scheduler: false, usage: null, tools: {}, claudeModels: null, figureTools: null, waitMs: 50 });
  assert.deepEqual(fakeSwitches(env, true), { noGit: false, signedOut: false, noDocker: false, dockerStopped: false, scheduler: false, usage: null, tools: {}, claudeModels: null, figureTools: null, waitMs: 50 });
  assert.equal(fakeSwitches({ ...env, OTTO_SHOTS: "1" }, true).dockerStopped, true);
  assert.deepEqual(fakeSwitches({}, false), { noGit: false, signedOut: false, noDocker: false, dockerStopped: false, scheduler: false, usage: null, tools: {}, claudeModels: null, figureTools: null, waitMs: 4000 });
});

test("the fake missing Docker stays missing until its fake installer works the second time, which needs a restart; then looks reach the real Docker", async () => {
  const real = new FakeRunner(() => RUNNING);
  const fake = fakeNoDocker(real, 5);
  assert.deepEqual(await findDocker(fake.runner, () => true), { kind: "missing" });
  assert.equal(real.calls.length, 0);
  const installer = new DockerInstaller({ start: fake.start, find: () => findDocker(fake.runner, () => false) });
  const first = await installer.install();
  assert.ok(!first.ok && first.why === "failed");
  assert.deepEqual(await findDocker(fake.runner, () => false), { kind: "missing" });
  assert.deepEqual(await installer.install(), { ok: true, restartNeeded: true });
  assert.equal((await findDocker(fake.runner, () => false)).kind, "running");
});

test("the fake stopped Docker shows starting for the fake wait, then the real engine answers and the start ends", async () => {
  const real = new FakeRunner(() => RUNNING);
  const fake = fakeStoppedDocker(real, 30);
  assert.equal((await findDocker(fake.runner, () => false)).kind, "stopped");
  assert.equal(real.calls.length, 0);
  const statuses: DockerStartStatus[] = [];
  const starter = new DockerStarter({ runner: fake.runner, launch: fake.launch, timeoutMs: fake.timeoutMs, pollMs: 5, fileExists: () => true, onChange: (s) => void statuses.push(s) });
  const pending = starter.ensure();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(starter.status().state, "starting");
  await pending;
  assert.equal(starter.status().state, "started");
  assert.deepEqual(
    statuses.map((s) => s.state),
    ["starting", "started"],
  );
});

test("a copy of the app with its calls switched off never opens Docker Desktop: the start fails at once", async () => {
  assert.equal(await refusingLaunch("anything", []), false);
  const starter = new DockerStarter({ runner: new FakeRunner(() => STOPPED), launch: refusingLaunch, fileExists: () => true });
  await starter.ensure();
  assert.deepEqual(starter.status(), { state: "failed", reason: "The app could not start Docker Desktop. Open it from the Start menu, then try again." });
});

test("the program found at the usual place is what the Docker command line fallback opens", async () => {
  const runner = new FakeRunner((c) => (c.program === "docker" ? NOT_FOUND : c.args[0] === "version" ? STOPPED : undefined));
  const launched: string[] = [];
  const starter = new DockerStarter({ runner, launch: async (p) => (launched.push(p), false), fileExists: (p) => p === DOCKER_FALLBACK_PATH });
  await starter.ensure();
  assert.deepEqual(launched, [DOCKER_FALLBACK_PATH]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { GitSetup, chooseStartup } from "../src/core/git-setup.ts";
import type { FindGitResult } from "../src/core/git-program.ts";
import { fakeGit, fakeSignIn, fakeSwitches, refusingStarter } from "../src/main/fakes.ts";
import { fakeStarter } from "./helpers/fake-process.ts";

// The start with no git: the window opens on the setup screen, with its button and its own look for git.

const missing = async (): Promise<FindGitResult> => ({ found: false });
const there = async (): Promise<FindGitResult> => ({ found: true, program: "git" });

test("git missing at the start means the window opens on the setup screen; git found means the app", async () => {
  assert.equal(await chooseStartup(missing), "setup");
  assert.equal(await chooseStartup(there), "app");
});

test("Install Git runs the installer and, when git is found afterwards, tells the app to restart once", async () => {
  let found = 0;
  let after = false;
  const { start } = fakeStarter((p) => setTimeout(() => ((after = true), p.end({ code: 0 })), 1));
  const setup = new GitSetup({ find: async () => (after ? { found: true, program: "git" } : { found: false }), start, onFound: () => void found++ });
  assert.deepEqual(await setup.install(), { ok: true });
  assert.equal(found, 1);
});

test("a failed install answers with the reason and does not restart", async () => {
  let found = 0;
  const { start } = fakeStarter((p) => setTimeout(() => (p.print("Installer failed with exit code: 1603\n"), p.end({ code: 1 })), 1));
  const setup = new GitSetup({ find: missing, start, onFound: () => void found++ });
  const result = await setup.install();
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reason, /1603/);
  assert.equal(found, 0);
});

test("pressing Install Git twice while it runs gives the same run, not a second installer", async () => {
  const { start, started } = fakeStarter((p) => setTimeout(() => p.end({ code: 1 }), 10));
  const setup = new GitSetup({ find: missing, start, onFound: () => undefined });
  const [a, b] = await Promise.all([setup.install(), setup.install()]);
  assert.deepEqual(a, b);
  assert.equal(started.length, 1);
  await setup.install();
  assert.equal(started.length, 2);
});

test("the screen's own look restarts the app when git is there, says so when it is not, and does not look while the install runs", async () => {
  let found = 0;
  const none = new GitSetup({ find: missing, start: fakeStarter().start, onFound: () => void found++ });
  const result = await none.checkAgain();
  assert.ok(!result.ok);
  assert.match(result.ok ? "" : result.reason, /gitforwindows\.org/);
  assert.equal(found, 0);
  const some = new GitSetup({ find: there, start: fakeStarter().start, onFound: () => void found++ });
  assert.deepEqual(await some.checkAgain(), { ok: true });
  assert.equal(found, 1);

  // Git's program is on the disk before its installer is done, so a look during the app's own install finds nothing and restarts nothing.
  let looks = 0;
  const { start } = fakeStarter((p) => setTimeout(() => p.end({ code: 1 }), 10));
  const mid = new GitSetup({ find: async () => (looks++, { found: false }), start, onFound: () => void found++ });
  const installing = mid.install();
  const during = await mid.checkAgain();
  assert.ok(!during.ok);
  assert.equal(looks, 0, "no look while the install runs");
  await installing;
  assert.equal(looks, 1, "the install's own end looks");
  assert.equal(found, 1);
});

test("the fake switches are honoured only for a project run or a screenshot run", () => {
  const env = { OTTO_FAKE_NO_GIT: "1", OTTO_FAKE_SIGNED_OUT: "1", OTTO_FAKE_WAIT_MS: "250" };
  assert.deepEqual(fakeSwitches(env, false), { noGit: true, signedOut: true, noDocker: false, dockerStopped: false, scheduler: false, usage: null, tools: {}, claudeModels: null, figureTools: null, waitMs: 250 });
  assert.deepEqual(fakeSwitches(env, true), { noGit: false, signedOut: false, noDocker: false, dockerStopped: false, scheduler: false, usage: null, tools: {}, claudeModels: null, figureTools: null, waitMs: 250 });
  assert.equal(fakeSwitches({ ...env, OTTO_SHOTS: "1" }, true).noGit, true);
  assert.deepEqual(fakeSwitches({}, false), { noGit: false, signedOut: false, noDocker: false, dockerStopped: false, scheduler: false, usage: null, tools: {}, claudeModels: null, figureTools: null, waitMs: 4000 });
  assert.equal(fakeSwitches({ OTTO_FAKE_WAIT_MS: "soon" }, false).waitMs, 4000);
  // Claude's fixed model list too: an installed app always asks Claude.
  assert.notEqual(fakeSwitches({ OTTO_FAKE_CLAUDE_MODELS: "1" }, false).claudeModels, null);
  assert.equal(fakeSwitches({ OTTO_FAKE_CLAUDE_MODELS: "1" }, true).claudeModels, null);
});

test("the fake installer fails the first time and works the second, and git stays missing until it has worked", async () => {
  const fake = fakeGit(5);
  assert.deepEqual(await fake.find(there), { found: false });
  const setup = new GitSetup({ find: () => fake.find(there), start: fake.start, onFound: () => undefined });
  const first = await setup.install();
  assert.ok(!first.ok);
  assert.deepEqual(await fake.find(there), { found: false });
  assert.deepEqual(await setup.install(), { ok: true });
  assert.deepEqual(await fake.find(there), { found: true, program: "git" });
});

test("the fake sign-in fails the first two times and works the third", async () => {
  const fake = fakeSignIn(5);
  assert.equal((await fake.check()).signedIn, false);
  const first = fake.start("claude", [], { stdin: "open" });
  assert.equal((await first.exited).code, 1);
  assert.equal((await fake.start("claude", [], { stdin: "open" }).exited).code, 1);
  const third = fake.start("claude", [], { stdin: "open" });
  assert.equal((await third.exited).code, 0);
  assert.equal((await fake.check()).signedIn, true);
});

test("a copy of the app with its calls switched off never runs a real installer or sign-in", async () => {
  const handle = refusingStarter("winget", [], { stdin: "closed" });
  let said = "";
  handle.onOutput((t) => (said += t));
  assert.equal((await handle.exited).code, 1);
  assert.match(said, /switched off/);
});

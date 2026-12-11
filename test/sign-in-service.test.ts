import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { SIGN_IN_ARGS, SIGN_IN_TIMEOUT_MS, SignInService, signInUrlOf } from "../src/core/calls/sign-in-service.ts";
import type { SignInStatus } from "../src/core/calls/sign-in.ts";
import type { SignInView } from "../src/shared/sign-in.ts";
import { signInNeedsYou } from "../src/shared/sign-in.ts";
import { fakeStarter, settle, type FakeProcess } from "./helpers/fake-process.ts";

// The Sign in to Claude button: the bundled program's `auth login` with a fake program, and `auth status` looked at again when it ends.

const signedOut: SignInStatus = { signedIn: false, reason: "Claude isn't signed in." };

// A sign-in that is still waiting at the end of a test is ended, so its guard timer does not keep the test process alive.
const everStarted: FakeProcess[][] = [];
afterEach(() => {
  for (const list of everStarted.splice(0)) for (const p of list) p.end({ code: null });
});

/** A service whose check answers from a list (the last answer repeats) and that remembers each view it showed. */
function setup(answers: SignInStatus[], timeoutMs?: number) {
  const { start, started } = fakeStarter();
  everStarted.push(started);
  const views: SignInView[] = [];
  let looks = 0;
  const service = new SignInService({
    start,
    program: "claude.exe",
    env: () => ({ CLAUDE_CONFIG_DIR: "c" }),
    check: async () => answers[Math.min(looks++, answers.length - 1)] as SignInStatus,
    onChange: (v) => views.push(v),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  const proc = (): FakeProcess => started[0] as FakeProcess;
  return { service, started, views, proc, looks: () => looks };
}

const PROMPT = "Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&client_id=abc\nPaste code here if prompted > ";

test("the first look says whether Claude is signed in", async () => {
  const a = setup([{ signedIn: true }]);
  assert.equal(a.service.view().status, "unknown");
  assert.equal((await a.service.checkNow()).status, "signed_in");
  const b = setup([signedOut]);
  const view = await b.service.checkNow();
  assert.equal(view.status, "signed_out");
  assert.match(view.reason ?? "", /signed in/);
  assert.equal(signInNeedsYou(view), true);
  assert.equal(signInNeedsYou(a.service.view()), false);
});

test("a check that throws is signed out with the reason", async () => {
  const service = new SignInService({ start: fakeStarter().start, check: async () => Promise.reject(new Error("no such program")) });
  const view = await service.checkNow();
  assert.equal(view.status, "signed_out");
  assert.match(view.reason ?? "", /no such program/);
});

test("Sign in starts the bundled program's subscription login with the clean environment and an open input", () => {
  const a = setup([signedOut]);
  a.service.start();
  assert.equal(a.proc().command, "claude.exe");
  assert.deepEqual(a.proc().args, ["auth", "login", "--claudeai"]);
  assert.deepEqual([...SIGN_IN_ARGS], ["auth", "login", "--claudeai"]);
  assert.deepEqual(a.proc().options, { env: { CLAUDE_CONFIG_DIR: "c" }, stdin: "open" });
  assert.equal(a.service.view().run, "waiting");
  // A second press while it waits does nothing.
  a.service.start();
  assert.equal(a.started.length, 1);
});

test("the address the program prints is kept, from plain text or from a link around it", () => {
  assert.equal(signInUrlOf(PROMPT), "https://claude.ai/oauth/authorize?code=true&client_id=abc");
  assert.equal(signInUrlOf("visit:\n\x1b]8;;https://claude.ai/x?a=1&b=2\x1b\\https://claude.ai/x?a=1\x1b]8;;\x1b\\\n"), "https://claude.ai/x?a=1&b=2");
  assert.equal(signInUrlOf("Opening browser…"), null);
  const a = setup([signedOut]);
  a.service.start();
  a.proc().print("Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oau");
  assert.equal(a.service.view().url, "https://claude.ai/oau");
});

test("when the program ends well, the sign-in is looked at again and the view says Claude is signed in", async () => {
  const a = setup([{ signedIn: true }]);
  a.service.start();
  a.proc().print(PROMPT);
  a.proc().print("\nLogin successful.\n");
  a.proc().end({ code: 0 });
  await settle();
  const view = a.service.view();
  assert.equal(view.run, "idle");
  assert.equal(view.status, "signed_in");
  assert.deepEqual(view.notice, { ok: true, text: "Signed in to Claude." });
  assert.equal(view.url, null);
  assert.equal(a.looks(), 1);
  // The view went through waiting and finishing on its way.
  assert.ok(a.views.some((v) => v.run === "finishing"));
});

test("when the program fails, the view says what Claude's program said and Claude stays signed out", async () => {
  const a = setup([signedOut]);
  a.service.start();
  a.proc().print(`${PROMPT}\nCouldn't log in: the sign-in page was closed.\n`);
  a.proc().end({ code: 1 });
  await settle();
  const view = a.service.view();
  assert.equal(view.run, "idle");
  assert.equal(view.status, "signed_out");
  assert.equal(view.notice?.ok, false);
  assert.match(view.notice?.text ?? "", /Couldn't log in: the sign-in page was closed\./);
});

test("a program that ends well but leaves Claude signed out says why the check was not satisfied", async () => {
  const a = setup([{ signedIn: false, reason: "Claude is signed in without a claude.ai subscription login." }]);
  a.service.start();
  a.proc().end({ code: 0 });
  await settle();
  assert.equal(a.service.view().notice?.text, "Claude is signed in without a claude.ai subscription login.");
});

test("a program that could not start says so", async () => {
  const a = setup([signedOut]);
  a.service.start();
  a.proc().end({ code: null, startError: "not_found" });
  await settle();
  assert.match(a.service.view().notice?.text ?? "", /could not start Claude/);
});

test("Cancel stops the program while it waits and says so", async () => {
  const a = setup([signedOut]);
  a.service.start();
  a.service.cancel();
  assert.equal(a.proc().stopped, true);
  await settle();
  assert.equal(a.service.view().run, "idle");
  assert.deepEqual(a.service.view().notice, { ok: false, text: "Sign-in cancelled." });
  // Cancel with nothing running does nothing.
  a.service.cancel();
});

test("a sign-in that waits past the guard is stopped and the view says so", async () => {
  const a = setup([signedOut], 20);
  a.service.start();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(a.proc().stopped, true);
  assert.equal(a.service.view().run, "idle");
  assert.match(a.service.view().notice?.text ?? "", /took longer than \d+ minutes?, so the app stopped it/);
  assert.equal(SIGN_IN_TIMEOUT_MS, 10 * 60_000);
});

test("the code box sends the pasted code to the program as a line, and only while it waits", async () => {
  const a = setup([signedOut]);
  a.service.sendCode("early");
  a.service.start();
  a.service.sendCode("  abc123#state  ");
  a.service.sendCode("   ");
  a.service.sendCode("two\nlines");
  assert.deepEqual(a.proc().written, ["abc123#state\n"]);
  a.proc().end({ code: 1 });
  await settle();
  a.service.sendCode("late");
  assert.deepEqual(a.proc().written, ["abc123#state\n"]);
});

test("a second sign-in can start after the first ended", async () => {
  const a = setup([signedOut, { signedIn: true }]);
  a.service.start();
  a.proc().end({ code: 1 });
  await settle();
  a.service.start();
  assert.equal(a.started.length, 2);
  assert.equal(a.service.view().notice, null);
  a.started[1]?.end({ code: 0 });
  await settle();
  assert.equal(a.service.view().status, "signed_in");
});

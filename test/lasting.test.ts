// What outlives a page (src/renderer/lasting.ts): work in progress, its failure and words not yet sent are kept above the pages, under a
// name that says what they are for. A page is drawn here the way the window draws it after the user comes back: fresh, with no state of
// its own, so whatever it shows came from what the app kept.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement, type ReactElement } from "react";
import { startRenderer, type Renderer } from "./helpers/render.ts";

interface Work {
  working: boolean;
  error: string | null;
}

interface Lasting {
  lasting<T>(key: string, initial: T): T;
  setLasting<T>(key: string, next: T | ((now: T) => T), initial: T): void;
  forgetLasting(key: string): void;
  forgetLastingUnder(prefix: string): void;
  useLasting<T>(key: string, initial: T): [T, (next: T) => void];
  workOf(key: string): Work;
  runWork(key: string, call: () => Promise<unknown>): Promise<void>;
  useWork(key: string): Work;
}

let r: Renderer;
let store: Lasting;

before(async () => {
  r = await startRenderer();
  store = await r.load<Lasting>("src/renderer/lasting.ts");
});
after(async () => {
  await r.close();
});

/** A call the test ends when it chooses, like a model call that is still out. */
function openCall(): { call: () => Promise<unknown>; calls: () => number; end: (result: unknown) => void; fail: (error: Error) => void } {
  let calls = 0;
  let end: (result: unknown) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const answer = new Promise<unknown>((resolve, reject) => {
    end = resolve;
    fail = reject;
  });
  return {
    call: () => {
      calls++;
      return answer;
    },
    calls: () => calls,
    end,
    fail,
  };
}

/** A page's button for a piece of work, as a page drawn after the user came back would show it. */
function WorkLine({ name }: { name: string }): ReactElement {
  const work = store.useWork(name);
  return createElement("p", null, work.working ? "working" : (work.error ?? "at rest"));
}

function Draft({ name }: { name: string }): ReactElement {
  const [text] = store.useLasting(name, "");
  return createElement("p", null, text === "" ? "empty" : text);
}

test("work that is still out shows as working on a page drawn later, and a second press starts no second call", async () => {
  const first = openCall();
  const running = store.runWork("test/install", first.call);
  assert.deepEqual(store.workOf("test/install"), { working: true, error: null });
  assert.match(r.html(createElement(WorkLine, { name: "test/install" })), />working</);

  const second = openCall();
  await store.runWork("test/install", second.call);
  assert.equal(second.calls(), 0, "the work is one call, however often its button is pressed");

  first.end({ ok: true });
  await running;
  assert.deepEqual(store.workOf("test/install"), { working: false, error: null });
  assert.match(r.html(createElement(WorkLine, { name: "test/install" })), />at rest</);
});

test("a failure that came while no page showed it is there when its page is drawn", async () => {
  await store.runWork("test/hint/7", () => Promise.resolve({ ok: false, reason: "The hint could not be written." }));
  assert.match(r.html(createElement(WorkLine, { name: "test/hint/7" })), />The hint could not be written\.</);

  const thrown = openCall();
  const running = store.runWork("test/hint/8", thrown.call);
  thrown.fail(new Error("The call was cut off."));
  await running;
  assert.deepEqual(store.workOf("test/hint/8"), { working: false, error: "The call was cut off." });

  // Running it again clears the old words while the new call is out.
  const again = openCall();
  const second = store.runWork("test/hint/7", again.call);
  assert.deepEqual(store.workOf("test/hint/7"), { working: true, error: null });
  again.end(undefined);
  await second;
});

test("work is known by what it is for: one course's work never shows on another's", async () => {
  const one = openCall();
  const running = store.runWork("test/find-tools/cd", one.call);
  assert.match(r.html(createElement(WorkLine, { name: "test/find-tools/cd" })), />working</);
  assert.match(r.html(createElement(WorkLine, { name: "test/find-tools/ma" })), />at rest</);
  one.end(undefined);
  await running;
});

test("words typed but not sent are kept under their name until they are forgotten", () => {
  assert.match(r.html(createElement(Draft, { name: "test/reply/3" })), />empty</);
  store.setLasting("test/reply/3", "Because the rate compounds", "");
  assert.match(r.html(createElement(Draft, { name: "test/reply/3" })), />Because the rate compounds</);
  store.setLasting<string>("test/reply/3", (now) => `${now} monthly`, "");
  assert.equal(store.lasting("test/reply/3", ""), "Because the rate compounds monthly");
  assert.match(r.html(createElement(Draft, { name: "test/reply/4" })), />empty</, "another turn's box starts empty");

  store.forgetLasting("test/reply/3");
  assert.match(r.html(createElement(Draft, { name: "test/reply/3" })), />empty</);
});

test("a form that was sent or thrown away is forgotten with all its parts", () => {
  store.setLasting("test/goal-new/open", true, false);
  store.setLasting("test/goal-new/fields", { name: "Final exam" }, { name: "" });
  store.setLasting("test/goal-new-cd/describe/text", "chapters 9 to 14", "");
  store.setLasting("test/goal-12/describe/text", "kept", "");
  store.forgetLastingUnder("test/goal-new");
  assert.equal(store.lasting("test/goal-new/open", false), false);
  assert.deepEqual(store.lasting("test/goal-new/fields", { name: "" }), { name: "" });
  assert.equal(store.lasting("test/goal-new-cd/describe/text", ""), "");
  assert.equal(store.lasting("test/goal-12/describe/text", ""), "kept", "another goal's words stay");
});

test("a judged answer waits for a page to open it, and what its problem's box kept is forgotten", async () => {
  const judged = await r.load<{ answerJudged: (itemId: number, attemptId: number) => void; resultSeen: (attemptId: number) => void }>("src/renderer/practice/judged.ts");
  store.setLasting("practice-box/5/run", "3 of 4 tests passed", null);
  store.setLasting("practice-item/5/hints", ["Start from the middle"], []);
  store.setLasting("practice-box/55/run", "another problem's run", null);
  judged.answerJudged(5, 91);
  assert.deepEqual(store.lasting("practice/judged-not-seen", []), [{ itemId: 5, attemptId: 91 }]);
  assert.equal(store.lasting("practice-box/5/run", null), null, "the next attempt starts with no old run");
  assert.deepEqual(store.lasting("practice-item/5/hints", []), []);
  assert.equal(store.lasting("practice-box/55/run", null), "another problem's run");
  // A result that is on the page already waits no longer.
  judged.resultSeen(91);
  assert.deepEqual(store.lasting("practice/judged-not-seen", []), []);
  store.forgetLasting("practice-box/55/run");
});

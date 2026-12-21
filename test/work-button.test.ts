// The button that starts a model's work (milestone 4, M3), rendered with no model: at rest it reads like any button, while it works it
// shows the spinner and what is happening and cannot be pressed, each face takes its own width, and a failure stands directly under its
// button with Try again.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test, type TestContext } from "node:test";
import { createElement, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { startRenderer, type Renderer } from "./helpers/render.ts";

type Component<P> = (props: P) => ReactElement;

let r: Renderer;
let WorkButton: Component<{ working: boolean; workingLabel: string; doneLabel?: string; tick?: boolean; failed?: boolean; className?: string; children: string }>;
let WorkError: Component<{ children: string; onRetry?: () => void }>;

before(async () => {
  r = await startRenderer();
  const mod = await r.load<{ WorkButton: typeof WorkButton; WorkError: typeof WorkError }>("src/renderer/WorkButton.tsx");
  WorkButton = mod.WorkButton;
  WorkError = mod.WorkError;
});
after(async () => {
  await r.close();
});

test("at rest the button is its label and can be pressed", () => {
  const html = r.html(createElement(WorkButton, { working: false, workingLabel: "Writing a hint…", className: "primary", children: "Ask for a hint" }));
  assert.match(html, /<button type="button" class="work-button primary" data-state="rest"/);
  assert.match(html, />Ask for a hint<\/button>/);
  assert.doesNotMatch(html, /disabled|work-spinner/);
});

test("while it works it shows the spinner and what is happening, is switched off, and says it is busy", () => {
  const html = r.html(createElement(WorkButton, { working: true, workingLabel: "Writing a hint…", className: "primary", children: "Ask for a hint" }));
  assert.match(html, /data-state="working"/);
  assert.match(html, /disabled=""/, "it cannot be pressed twice");
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /<span class="work-spinner" aria-hidden="true"><\/span>Writing a hint…/);
  assert.doesNotMatch(html, />Ask for a hint</, "only the face that shows is in the page");
});

// Static markup cannot catch a flash between two commits. Give React just the DOM operations a button uses,
// and record every change it makes to data-state, including two in one turn.
function mount(t: TestContext) {
  const states: string[] = [];
  const noop = (): void => {};
  const doc = {
    addEventListener: noop,
    createTextNode: () => ({}),
    createElement: (tagName: string): object => ({
      nodeType: 1, tagName, ownerDocument: doc, namespaceURI: "http://www.w3.org/1999/xhtml",
      addEventListener: noop, appendChild: noop, removeChild: noop, insertBefore: noop, removeAttribute: noop,
      setAttribute(name: string, value: string) {
        if (name === "data-state") states.push(value);
      },
    }),
    createElementNS: (_ns: string, name: string): object => doc.createElement(name),
  };
  const window = { HTMLIFrameElement: class {} };
  Object.assign(globalThis, { window });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = createRoot(doc.createElement("div") as Element);
  return {
    states,
    draw: (element: ReactElement | null) => flushSync(() => root.render(element)),
    close: async () => {
      root.unmount();
      await new Promise<void>((resolve) => setImmediate(resolve));
    },
  };
}

test("success commits the tick directly, failures and moving on skip it, and a new press cancels it", async (t) => {
  const screen = mount(t);
  const { states } = screen;
  const draw = (working: boolean, tick = true, failed = false): void =>
    screen.draw(createElement(WorkButton, { working, tick, failed, workingLabel: "Starting…", children: "Try again" }));
  try {
    draw(false);
    draw(true);
    draw(false);
    assert.deepEqual(states.splice(0), ["rest", "working", "done"]);
    flushSync(() => t.mock.timers.tick(600));
    assert.deepEqual(states.splice(0), ["rest"]);
    draw(true);
    draw(false, true, true);
    draw(false);
    draw(true);
    draw(false, false);
    assert.deepEqual(states.splice(0), ["working", "rest", "working", "rest"]);
    draw(true);
    draw(false);
    draw(true);
    flushSync(() => t.mock.timers.tick(600));
    assert.deepEqual(states, ["working", "done", "working"]);
  } finally {
    await screen.close();
  }
});

test("a successful retry has no rest or tick before its row goes, even across a remount", async (t) => {
  const store = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const failed = await store.readForWork(Promise.resolve({ failed: true }));
  let answer!: () => void;
  const reply = new Promise<void>((resolve) => { answer = resolve; });
  let retry!: () => Promise<void>;
  function Failed(): ReactElement {
    const work = store.useWork("note/retry");
    retry = () => work.run(() => reply);
    return createElement(WorkButton, { working: work.working, workingLabel: "Writing…", children: "Try again" });
  }
  const screen = mount(t);
  const draw = (view: typeof failed) => screen.draw(createElement(store.WorkView, { value: view }, view.failed ? createElement(Failed) : null));
  try {
    draw(failed);
    const pending = flushSync(() => retry());
    screen.draw(null);
    t.mock.timers.tick(0);
    draw(failed);
    answer();
    await pending;
    draw(failed);
    draw(await store.readForWork(Promise.resolve({ failed: false })));
    assert.deepEqual(screen.states, ["rest", "working", "working"]);
  } finally {
    await screen.close();
  }
});

test("a Review action hands its result to the page before releasing the button", async (t) => {
  const store = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  let press!: () => Promise<void>;
  function Review(): ReactElement | null {
    const [done, setDone] = useState(false);
    const actions = store.useActions("test/review", () => {});
    press = () => actions.run(async () => true, setDone);
    return done ? null : createElement(WorkButton, { working: actions.busy, workingLabel: "Sending…", children: "Send", tick: false });
  }
  const screen = mount(t);
  try {
    screen.draw(createElement(Review));
    await flushSync(() => press());
    assert.deepEqual(screen.states, ["rest", "working"]);
  } finally {
    await screen.close();
  }
});

test("the pressed answer stays busy while its judged result opens, then the next attempt starts clear", async (t) => {
  const store = await r.load<typeof import("../src/renderer/lasting.ts")>("src/renderer/lasting.ts");
  const judged = await r.load<typeof import("../src/renderer/practice/judged.ts")>("src/renderer/practice/judged.ts");
  const key = "practice-box/5/busy";
  function Answer(): ReactElement {
    const [busy] = store.useLasting(key, false);
    return createElement(WorkButton, { working: busy, workingLabel: "Checking…", children: "Submit", tick: false });
  }
  const screen = mount(t);
  try {
    screen.draw(createElement(Answer));
    flushSync(() => store.setLasting(key, true, false));
    flushSync(() => judged.answerJudged(5, 91));
    assert.equal(store.lasting(key, false), true);
    screen.draw(null);
    await Promise.resolve();
    assert.deepEqual(screen.states, ["rest", "working"]);
    assert.equal(store.lasting(key, false), false);
  } finally {
    await screen.close();
  }
});

test("at rest the button holds only its own label, so a long working label never widens it", () => {
  const html = r.html(createElement(WorkButton, { working: false, workingLabel: "Opening the conversation…", doneLabel: "Opened", children: "Find what went wrong" }));
  assert.doesNotMatch(html, /data-working|data-done|Opening the conversation|Opened/);
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.doesNotMatch(css, /\.work-button::(before|after)/);
});

test("under reduced motion the spinner does not turn", () => {
  const css = readFileSync("src/renderer/styles.css", "utf8");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.work-spinner\s*\{\s*animation: none;/);
});

test("a failure stands in one line with its Try again, and without one when nothing can be retried", () => {
  const withRetry = r.html(createElement(WorkError, { onRetry: () => undefined, children: "The judge could not be reached." }));
  assert.match(withRetry, /<span class="work-error" role="alert"><span>The judge could not be reached\.<\/span><button type="button" class="quiet small">Try again<\/button><\/span>/);
  const without = r.html(createElement(WorkError, { children: "The judge could not be reached." }));
  assert.doesNotMatch(without, /<button/);
});

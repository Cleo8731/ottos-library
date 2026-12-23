// How a mark after a sentence opens its evidence (src/renderer/evidence/evidence-mark.ts), the same in a note and in a lesson: at a rest
// of the pointer, and kept open by a press.
import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { startRenderer, type Renderer } from "./helpers/render.ts";

type Mark = ReturnType<typeof import("../src/renderer/evidence/evidence-mark.ts").useEvidenceMark>;

let r: Renderer;
let useEvidenceMark: (onReach?: () => void) => Mark;
let root: Root;
/** The marks on the page as they were last drawn, and how often each was reached. */
let marks: Mark[] = [];
let reached: number[] = [];

function Page({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => createElement(One, { key: i, i }));
}
function One({ i }: { i: number }): null {
  marks[i] = useEvidenceMark(() => (reached[i] = (reached[i] ?? 0) + 1));
  return null;
}

const at = (i: number): Mark => marks[i] as Mark;
const open = (): number[] => marks.flatMap((m, i) => (m.open ? [i] : []));
const enter = (i: number): void => flushSync(() => at(i).around.onMouseEnter());
const leave = (i: number): void => flushSync(() => at(i).around.onMouseLeave());
/** A press with the mouse; a click with no pointer (Enter or Space) has a detail of 0. */
const press = (i: number, detail = 1): void => flushSync(() => at(i).button.onClick({ detail } as never));
const pass = (ms: number): void => flushSync(() => mock.timers.tick(ms));

before(async () => {
  r = await startRenderer();
  ({ useEvidenceMark } = await r.load<{ useEvidenceMark: typeof useEvidenceMark }>("src/renderer/evidence/evidence-mark.ts"));
  // Only what React needs of a page to draw parts that put nothing on it.
  const noop = (): void => {};
  const doc = { addEventListener: noop, nodeType: 9 };
  Object.assign(globalThis, { window: { HTMLIFrameElement: class {} } });
  root = createRoot({ nodeType: 1, tagName: "DIV", ownerDocument: doc, namespaceURI: "http://www.w3.org/1999/xhtml", addEventListener: noop } as unknown as Element);
});
beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout"] });
  flushSync(() => root.render(null));
  marks = [];
  reached = [];
  flushSync(() => root.render(createElement(Page, { count: 5 })));
});
after(async () => {
  flushSync(() => root.unmount());
  mock.timers.reset();
  // React ends its own work a moment after the last page is gone, and reads the window as it does.
  await new Promise<void>((resolve) => setImmediate(resolve));
  Reflect.deleteProperty(globalThis, "window");
  await r.close();
});

test("the pointer rests on a mark before its evidence opens, and the evidence is asked for as the pointer comes", () => {
  enter(0);
  assert.deepEqual([reached[0], open()], [1, []]);
  pass(249);
  assert.deepEqual(open(), []);
  pass(1);
  assert.deepEqual(open(), [0]);
});

test("a pointer that passes over a row of marks opens none", () => {
  for (let i = 0; i < 5; i++) {
    enter(i);
    pass(200);
    leave(i);
  }
  pass(1000);
  assert.deepEqual(open(), []);
});

test("what a rest opened closes when the pointer leaves, and stays while the pointer goes into it", () => {
  enter(0);
  pass(250);
  leave(0);
  pass(100);
  flushSync(() => at(0).anchor.onPointerEnter());
  pass(1000);
  assert.deepEqual(open(), [0]);
  flushSync(() => at(0).anchor.onPointerLeave());
  pass(150);
  assert.deepEqual(open(), []);
});

test("a press keeps it open when the pointer leaves, and a second press closes it", () => {
  enter(0);
  pass(250);
  press(0);
  leave(0);
  pass(5000);
  assert.deepEqual(open(), [0]);
  assert.equal(at(0).anchor.takeFocus, false, "a press with the mouse leaves the keyboard where it is");
  press(0);
  assert.deepEqual(open(), []);
  press(0, 0);
  assert.equal(at(0).anchor.takeFocus, true, "Enter or Space puts the keyboard in the panel");
});

test("one is open at a time, and a mark that leaves the page takes its evidence with it", () => {
  press(0);
  enter(1);
  pass(250);
  assert.deepEqual(open(), [1]);
  flushSync(() => root.render(createElement(Page, { count: 1 })));
  marks.length = 1;
  assert.deepEqual(open(), []);
});

// The answer keys (M5): which key presses are taken, where the focus must not be, the keys told to screen readers, the quiz's number keys and the order
// question's Alt+arrow move. The decisions are pure functions, so they run here without a window; the markup is rendered from made-up data.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ComponentType } from "react";
import { questionsOf, type Lesson, type Question } from "../src/shared/lesson.ts";
import type { QuizBody } from "../src/shared/review-session.ts";
import { answerKeyOf, focusKind, shortcutOf, type AnswerKey, type FocusKind, type KeyLike } from "../src/renderer/answer-keys.ts";
import { buildLesson } from "../src/core/teach/lesson-shape.ts";
import { buildCiteIndex } from "../src/renderer/learn/citations.ts";
import { SOURCE_TEXT, goodLesson, noteContext } from "./helpers/lesson-fixtures.ts";
import { startRenderer, type Renderer } from "./helpers/render.ts";

const press = (key: string, held: Partial<KeyLike> = {}): KeyLike => ({ key, ctrlKey: false, altKey: false, metaKey: false, ...held });
const take = (key: string, focus: FocusKind = "plain", held: Partial<KeyLike> = {}, popup = false): AnswerKey | null => answerKeyOf(press(key, held), focus, popup);

test("keys 1 to 9 pick an option, 0 is I don't know, S is Skip and Enter is the main button", () => {
  for (let n = 1; n <= 9; n++) assert.deepEqual(take(String(n)), { kind: "option", number: n });
  assert.deepEqual(take("0"), { kind: "idk" });
  assert.deepEqual(take("s"), { kind: "skip" });
  assert.deepEqual(take("S"), { kind: "skip" });
  assert.deepEqual(take("Enter"), { kind: "main" });
  assert.equal(take("a"), null, "other letters are left alone");
  assert.equal(take("ArrowDown"), null);
  assert.equal(take("!"), null, "Shift+1 is not a number key");
});

test("a number key does nothing while the focus is in a text box, a text area or a drop-down list", () => {
  for (const focus of ["typing", "writing", "choosing"] as const) {
    for (const key of ["1", "5", "0", "s", "S"]) assert.equal(take(key, focus), null, `${key} in ${focus}`);
  }
  // A button and an option may have the focus: the keys still work there.
  for (const focus of ["plain", "pressable"] as const) assert.deepEqual(take("2", focus), { kind: "option", number: 2 });
});

test("Enter types a line in a text area and presses a focused button itself; Ctrl+Enter presses the main button from a text area", () => {
  assert.equal(take("Enter", "writing"), null, "Enter in a text area is a new line");
  assert.equal(take("Enter", "typing"), null, "a one-line box keeps its own Enter");
  assert.equal(take("Enter", "pressable"), null, "a focused button is pressed by the browser, so the main button is not pressed twice");
  assert.deepEqual(take("Enter", "plain"), { kind: "main" }, "an option or the page itself");
  assert.deepEqual(take("Enter", "choosing"), { kind: "main" }, "a drop-down list does nothing with Enter");
  assert.deepEqual(take("Enter", "writing", { ctrlKey: true }), { kind: "main" });
  assert.equal(take("Enter", "typing", { ctrlKey: true }), null, "a one-line box is left to its own handler");
  assert.equal(take("Enter", "pressable", { ctrlKey: true }), null);
});

test("no key fires with Ctrl, Alt or Meta held (apart from Ctrl+Enter), while a pop-up is open, or while a key repeats", () => {
  for (const key of ["1", "0", "s", "Enter"]) {
    assert.equal(take(key, "plain", { altKey: true }), null, `Alt+${key}`);
    assert.equal(take(key, "plain", { metaKey: true }), null, `Meta+${key}`);
    assert.equal(take(key, "plain", {}, true), null, `${key} with a pop-up open`);
    assert.equal(take(key, "plain", { repeat: true }), null, `${key} held down`);
    assert.equal(take(key, "plain", { isComposing: true }), null, `${key} while an input method composes`);
  }
  for (const key of ["1", "0", "s"]) assert.equal(take(key, "plain", { ctrlKey: true }), null, `Ctrl+${key} is the browser's`);
  assert.equal(take("Enter", "plain", { altKey: true, ctrlKey: true }), null);
});

test("focusKind tells a text box from an option, a button and a text area", () => {
  const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, ...extra });
  assert.equal(focusKind(null), "plain");
  assert.equal(focusKind(el("INPUT", { type: "text" })), "typing");
  assert.equal(focusKind(el("INPUT", { type: "number" })), "typing");
  assert.equal(focusKind(el("INPUT", { type: "search" })), "typing");
  assert.equal(focusKind(el("INPUT", { type: "date" })), "typing");
  assert.equal(focusKind(el("INPUT")), "typing", "an input with no type is a text box");
  assert.equal(focusKind(el("INPUT", { type: "radio" })), "plain");
  assert.equal(focusKind(el("INPUT", { type: "checkbox" })), "plain");
  assert.equal(focusKind(el("INPUT", { type: "button" })), "pressable");
  assert.equal(focusKind(el("TEXTAREA")), "writing");
  assert.equal(focusKind(el("DIV", { isContentEditable: true })), "writing");
  assert.equal(focusKind(el("DIV", { getAttribute: (n: string) => (n === "role" ? "textbox" : null) })), "writing");
  assert.equal(focusKind(el("SELECT")), "choosing");
  assert.equal(focusKind(el("BUTTON")), "pressable");
  assert.equal(focusKind(el("SUMMARY")), "pressable");
  assert.equal(focusKind(el("A")), "pressable");
  assert.equal(focusKind(el("LI")), "plain");
  assert.equal(focusKind(el("BODY")), "plain");
});

test("a chip's key is told to screen readers in the words aria-keyshortcuts uses", () => {
  assert.equal(shortcutOf("Enter"), "Enter");
  assert.equal(shortcutOf("Ctrl+Enter"), "Control+Enter");
  assert.equal(shortcutOf("0"), "0");
  assert.equal(shortcutOf("S"), "S");
});

let r: Renderer;
let forms: {
  draftAfterNumber: (body: QuizBody, draft: unknown, n: number) => unknown;
  numberedCount: (body: QuizBody) => number;
  initialDraft: (body: QuizBody) => unknown;
};
let movedOrder: (order: readonly string[], index: number, by: -1 | 1) => string[];
let placedOrder: (order: readonly string[], from: number, to: number) => string[];
let indexWhileDragging: (held: { top: number; height: number }, index: number, rows: readonly { top: number; height: number }[]) => number;
let Question: ComponentType<Record<string, unknown>>;
before(async () => {
  r = await startRenderer();
  forms = await r.load<typeof forms>("src/renderer/review/QuizForms.tsx");
  ({ movedOrder, placedOrder, indexWhileDragging } = await r.load<{ movedOrder: typeof movedOrder; placedOrder: typeof placedOrder; indexWhileDragging: typeof indexWhileDragging }>("src/renderer/learn/OrderList.tsx"));
  Question = (await r.load<{ QuestionBlockView: typeof Question }>("src/renderer/learn/QuestionBlock.tsx")).QuestionBlockView;
});
after(async () => {
  await r.close();
});

const pick: QuizBody = { format: "pick", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "c", text: "C" }] };
const many: QuizBody = { format: "select_all", items: Array.from({ length: 11 }, (_, i) => ({ id: `i${i}`, text: `Item ${i}` })) };

test("a number key picks that option of a choose-one question, and the same key again keeps it", () => {
  const start = forms.initialDraft(pick);
  const one = forms.draftAfterNumber(pick, start, 2);
  assert.deepEqual(one, { kind: "pick", choice: "b" });
  assert.deepEqual(forms.draftAfterNumber(pick, one, 2), { kind: "pick", choice: "b" });
  assert.deepEqual(forms.draftAfterNumber(pick, one, 3), { kind: "pick", choice: "c" });
  assert.deepEqual(forms.draftAfterNumber(pick, one, 4), one, "there is no fourth option, so nothing changes");
});

test("a number key turns an option of a choose-all question on and off, in the question's own order, and only the first 9 are numbered", () => {
  let d = forms.initialDraft(many);
  d = forms.draftAfterNumber(many, d, 3);
  d = forms.draftAfterNumber(many, d, 1);
  assert.deepEqual(d, { kind: "select_all", chosen: ["i0", "i2"] });
  d = forms.draftAfterNumber(many, d, 3);
  assert.deepEqual(d, { kind: "select_all", chosen: ["i0"] });
  assert.equal(forms.numberedCount(many), 9);
  assert.equal(forms.numberedCount(pick), 3);
  assert.equal(forms.numberedCount({ format: "order", pieces: [{ id: "p", text: "P" }] }), 0);
  assert.equal(forms.numberedCount({ format: "match", left: [], right: [] }), 0);
});

test("Alt+Up and Alt+Down swap a step with its neighbour, and a step at an end stays", () => {
  assert.deepEqual(movedOrder(["a", "b", "c"], 1, -1), ["b", "a", "c"]);
  assert.deepEqual(movedOrder(["a", "b", "c"], 1, 1), ["a", "c", "b"]);
  assert.deepEqual(movedOrder(["a", "b", "c"], 0, -1), ["a", "b", "c"]);
  assert.deepEqual(movedOrder(["a", "b", "c"], 2, 1), ["a", "b", "c"]);
});

test("a dragged step is put down at the place it was dragged to, and the others close up", () => {
  assert.deepEqual(placedOrder(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(placedOrder(["a", "b", "c", "d"], 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(placedOrder(["a", "b", "c"], 1, 1), ["a", "b", "c"]);
});

test("a dragged step passes a neighbour once it covers more than half of it, reaches the first and last place, and does not flip back", () => {
  // Three steps 40 pixels tall with 8 between them: their middles are at 20, 68 and 116.
  const rows = [{ top: 0, height: 40 }, { top: 48, height: 40 }, { top: 96, height: 40 }];
  const held = (top: number, height = 40): { top: number; height: number } => ({ top, height });
  assert.equal(indexWhileDragging(held(0), 0, rows), 0, "not moved yet");
  assert.equal(indexWhileDragging(held(27), 0, rows), 0, "its bottom edge is just short of the second step's middle");
  assert.equal(indexWhileDragging(held(29), 0, rows), 1);
  assert.equal(indexWhileDragging(held(80), 0, rows), 2, "past two steps in one move");
  assert.equal(indexWhileDragging(held(60), 2, rows), 1, "and upwards");
  // A step held at the very top or the very bottom of the list takes the first or the last place.
  assert.equal(indexWhileDragging(held(0), 1, rows), 0, "to the first place");
  assert.equal(indexWhileDragging(held(0), 2, rows), 0, "from the last place to the first");
  assert.equal(indexWhileDragging(held(96), 1, rows), 2, "to the last place");
  assert.equal(indexWhileDragging(held(96), 0, rows), 2, "from the first place to the last");
  // A short step dragged past a tall one: after the move the tall step's middle is higher, so the same pointer place keeps the new order.
  const before = [{ top: 0, height: 40 }, { top: 48, height: 100 }];
  assert.equal(indexWhileDragging(held(60), 0, before), 1);
  const afterMove = [{ top: 0, height: 100 }, { top: 108, height: 40 }];
  assert.equal(indexWhileDragging(held(60), 1, afterMove), 1);
  // And the other way: a step just moved down past its neighbour does not jump back up while held at the same place.
  assert.equal(indexWhileDragging(held(29), 1, rows), 1);
});

const cd05 = noteContext("cd-05", "Binary search");
const lesson: Lesson = buildLesson(goodLesson(), { concept: cd05, notes: new Map([["cd-05", cd05]]), readSource: () => SOURCE_TEXT });
const [pickQ, selectQ, orderQ] = questionsOf(lesson) as [Question, Question, Question];
const index = buildCiteIndex(lesson);
const draw = (question: Question, response?: unknown): string => r.html(createElement(Question, { question, response, onAnswer: () => undefined, index }));

test("a lesson question that waits shows a key chip on each option and on its buttons, and no hint line; an answered one shows none", () => {
  const open = draw(pickQ);
  const options = (open.match(/type="radio"/g) ?? []).length;
  assert.equal((open.match(/<kbd class="key-chip" aria-hidden="true">\d<\/kbd><\/label>/g) ?? []).length, options, "one chip for each option");
  assert.match(open, /I don&#x27;t know<kbd class="key-chip" aria-hidden="true">0<\/kbd><\/button>/);
  assert.match(open, /Check<kbd class="key-chip" aria-hidden="true">Enter<\/kbd><\/button>/);
  assert.doesNotMatch(open, /key-hint/, "the chips already name the keys");
  assert.equal((open.match(/aria-keyshortcuts="\d"/g) ?? []).length, options + 1, "each option and I don't know carry their key for screen readers");
  assert.match(open, /aria-keyshortcuts="Enter"[^>]*>Check/);
  assert.ok(open.indexOf("I don&#x27;t know<kbd") < open.indexOf("Check<kbd"), "Check is the last button, at the right end");
  const answered = draw(pickQ, { kind: "idk" });
  assert.doesNotMatch(answered, /key-chip|key-hint/);
  const select = draw(selectQ);
  assert.doesNotMatch(select, /key-hint/);
  const order = draw(orderQ);
  assert.doesNotMatch(order, /key-hint/);
  assert.match(order, /title="Move up \(Alt\+↑\)" aria-keyshortcuts="Alt\+ArrowUp"/, "the keys that move a step are named on the move buttons");
  assert.match(order, /title="Move down \(Alt\+↓\)" aria-keyshortcuts="Alt\+ArrowDown"/);
  assert.match(order, /<li[^>]*tabindex="0"[^>]*class="order-item"|<li[^>]*class="order-item"[^>]*tabindex="0"/, "each step can take the focus, for Alt+arrow");
});

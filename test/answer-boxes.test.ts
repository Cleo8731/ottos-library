// The app's own answer boxes (stage C of "Answers that fit the problem", docs/later.md): a number and its unit, a list of values, and a
// grid shown as a matrix or a table. The box opens with only what the problem gives; the answer is kept as its parts, with its text made
// from them; code compares it part by part with the key read the same way; the writer's choice of box is checked against the key and the
// statement. Every model call is a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerGiven, answerText, describeAnswer, emptyAnswer, fitAnswer, keyAnswer, matrixDivider, shortRecord, splitQuantity, type AnswerEditor, type AnswerRecord, type StructuredEditor } from "../src/shared/answer-record.ts";
import { compareFinal, type FinalAnswerItem } from "../src/core/practice/answer-key.ts";
import { PracticeDoing } from "../src/core/practice/doing.ts";
import { itemContext } from "../src/core/practice/item-context.ts";
import { itemScreen } from "../src/core/practice/item-screen.ts";
import { attemptsOf, itemById, waitingItem } from "../src/core/practice/items.ts";
import { checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { judgePrompt } from "../src/core/practice/judge.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { workOf } from "../src/core/practice/work.ts";
import { goodItem, goodVerdict, writtenRig, type Answer } from "./helpers/practice-fixture.ts";

const number = (unit: "none" | "learner" | "given", givenUnit: string | null = null): StructuredEditor => ({ kind: "number", unit, givenUnit });
const values = (order: "in_order" | "any_order", count: number | null = null, labels: string[] | null = null): StructuredEditor => ({ kind: "values", order, count, labels });
const grid = (look: "matrix" | "table", over: Partial<Extract<AnswerEditor, { kind: "grid" }>> = {}): StructuredEditor => ({ kind: "grid", look, rows: null, columns: null, divider: null, headings: null, given: null, ...over });
/** A record's cells, for a grid's record. */
const cellsOf = (record: AnswerRecord | null): string[][] | undefined => (record?.kind === "grid" ? record.cells : undefined);
const AUGMENTED = "$\\left[\\begin{array}{rrr|r} 1 & 2 & -1 & 4 \\\\ 3 & -1 & 2 & 1 \\end{array}\\right]$";
const TABLE_KEY = "```table\n| Account | Debit | Credit |\n| --- | --- | --- |\n| Cash | 1200 |  |\n| Sales |  | 1200 |\n```";

// ---- The empty box shows only what the problem gives -----------------------------------------------------------------------

test("a box opens empty but for what the problem gives: a learner-set grid is two by two whatever the key is", () => {
  assert.deepEqual(emptyAnswer(number("given", "m/s")), { v: 1, kind: "number", value: "", unit: "m/s" });
  assert.deepEqual(emptyAnswer(number("learner")), { v: 1, kind: "number", value: "", unit: "" });
  assert.deepEqual(emptyAnswer(values("any_order")), { v: 1, kind: "values", values: [""] });
  assert.deepEqual(emptyAnswer(values("in_order", 3)), { v: 1, kind: "values", values: ["", "", ""] });
  assert.deepEqual(emptyAnswer(values("in_order", null, ["x", "y"])), { v: 1, kind: "values", values: ["", ""] });
  assert.deepEqual(emptyAnswer(grid("matrix")), { v: 1, kind: "grid", cells: [["", ""], ["", ""]], divider: null, headings: false });
  assert.deepEqual(emptyAnswer(grid("matrix", { rows: 3, columns: 4, divider: 3 })), { v: 1, kind: "grid", cells: [["", "", "", ""], ["", "", "", ""], ["", "", "", ""]], divider: 3, headings: false });
  assert.deepEqual(cellsOf(emptyAnswer(grid("matrix", { given: [["1", ""], ["", "4"]] }))), [["1", ""], ["", "4"]]);
  const table = emptyAnswer(grid("table", { headings: ["Account", "Debit", "Credit"] }));
  assert.deepEqual(table, { v: 1, kind: "grid", cells: [["Account", "Debit", "Credit"], ["", "", ""], ["", "", ""]], divider: null, headings: true });
});

test("an answer from the window is held to its box: the right kind, the size the problem fixes, and what the problem gives put back", () => {
  assert.equal(fitAnswer({ v: 1, kind: "values", values: ["2"] }, number("none")), null, "another kind of box");
  assert.equal(fitAnswer({ v: 2, kind: "number", value: "2", unit: "" }, number("none")), null, "another version");
  assert.deepEqual(fitAnswer({ v: 1, kind: "number", value: "12.4", unit: "km" }, number("given", "m/s")), { v: 1, kind: "number", value: "12.4", unit: "m/s" });
  assert.deepEqual(fitAnswer({ v: 1, kind: "number", value: "12.4", unit: "km" }, number("none")), { v: 1, kind: "number", value: "12.4", unit: "" });
  assert.equal(fitAnswer({ v: 1, kind: "values", values: ["1", "2"] }, values("in_order", 3)), null, "the problem says three");
  assert.equal(fitAnswer({ v: 1, kind: "grid", cells: [["1", "2"]], divider: null, headings: false }, grid("matrix", { rows: 2, columns: 2 })), null, "a fixed size");
  const given = fitAnswer({ v: 1, kind: "grid", cells: [["9", "2"], ["3", "9"]], divider: 5, headings: false }, grid("matrix", { given: [["1", ""], ["", "4"]] }));
  assert.deepEqual(given, { v: 1, kind: "grid", cells: [["1", "2"], ["3", "4"]], divider: null, headings: false }, "given cells stand, and a line past the edge is dropped");
  const headed = fitAnswer({ v: 1, kind: "grid", cells: [["A", "B"], ["1", "2"]], divider: null, headings: true }, grid("table", { headings: ["Debit", "Credit"] }));
  assert.deepEqual(cellsOf(headed)?.[0], ["Debit", "Credit"]);
});

// ---- The answer as text, as given, and as a model reads it -------------------------------------------------------------------

test("the answer's text is the one form every page draws: a number and unit, values a line each, a matrix in LaTeX, a table as its block", () => {
  assert.equal(answerText({ v: 1, kind: "number", value: " 12.40 ", unit: "m/s" }, number("given", "m/s")), "12.40 m/s");
  assert.equal(answerText({ v: 1, kind: "number", value: "", unit: "m/s" }, number("given", "m/s")), "", "the given unit alone is no answer");
  assert.equal(answerText({ v: 1, kind: "values", values: ["2", "", "-3"] }, values("any_order")), "2\n-3");
  assert.equal(answerText({ v: 1, kind: "values", values: ["2", "3"] }, values("in_order", null, ["x", "y"])), "x: 2\ny: 3");
  assert.equal(answerText({ v: 1, kind: "grid", cells: [["1", "0"], ["0", "$1$"]], divider: null, headings: false }, grid("matrix")), "$\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}$");
  assert.equal(answerText({ v: 1, kind: "grid", cells: [["1", "2", "4"], ["3", "", "1"]], divider: 2, headings: false }, grid("matrix")), "$\\left[\\begin{array}{cc|c} 1 & 2 & 4 \\\\ 3 &  & 1 \\end{array}\\right]$");
  assert.equal(answerText({ v: 1, kind: "grid", cells: [["A", "B"], ["1", ""]], divider: null, headings: true }, grid("table")), "```table\n| A | B |\n| --- | --- |\n| 1 |  |\n```");
  // Cells the problem gives are not the learner's answer.
  const given = grid("matrix", { given: [["1", ""], ["", "4"]] });
  assert.equal(answerGiven({ v: 1, kind: "grid", cells: [["1", ""], ["", "4"]], divider: null, headings: false }, given), false);
  assert.equal(answerGiven({ v: 1, kind: "grid", cells: [["1", "2"], ["", "4"]], divider: null, headings: false }, given), true);
});

test("a model reads every part in its place, with what the app supplied said apart from what the learner typed", () => {
  assert.match(describeAnswer({ v: 1, kind: "number", value: "12.4", unit: "m/s" }, number("given", "m/s")), /the learner typed the value "12\.4"; the unit m\/s stands after the box because the problem states it/);
  assert.match(describeAnswer({ v: 1, kind: "number", value: "18", unit: "" }, number("learner")), /value "18", unit left empty/);
  assert.equal(describeAnswer({ v: 1, kind: "values", values: ["2", "", "3"] }, values("any_order")), "[2 values, typed in the app's list of values, one box each; the order does not matter]\n1. 2\n2. 3");
  assert.equal(describeAnswer({ v: 1, kind: "values", values: ["2", ""] }, values("in_order", null, ["x", "y"])), "[2 values, typed in the app's list of values, one box each; in the order the learner gave them]\nx: 2\ny: (left empty)");
  const matrix = describeAnswer({ v: 1, kind: "grid", cells: [["1", "2", "4"], ["3", "", "1"]], divider: 2, headings: false }, grid("matrix"));
  assert.match(matrix, /^\[A matrix the learner made in the app's matrix box: 2 rows by 3 columns, with a dividing line after column 2; left empty: row 2, column 2\]\n\$\\left\[/);
  assert.match(describeAnswer({ v: 1, kind: "grid", cells: [["A"], ["1"]], divider: null, headings: true }, grid("table")), /A table the learner made with the app's table tool/);
});

test("the bar shows a box's answer in a few words", () => {
  assert.equal(shortRecord({ v: 1, kind: "values", values: ["2", "3", ""] }, values("any_order")), "2, 3");
  assert.equal(shortRecord({ v: 1, kind: "values", values: ["1", "2", "3", "4"] }, values("any_order")), "4 values");
  assert.equal(shortRecord({ v: 1, kind: "grid", cells: [["1", "2", "4"], ["3", "", "1"]], divider: 2, headings: false }, grid("matrix")), "Matrix 2 × 3");
  assert.equal(shortRecord({ v: 1, kind: "grid", cells: [["A", "B"], ["1", "2"], ["3", "4"]], divider: null, headings: true }, grid("table")), "Table 2 × 2");
  assert.equal(shortRecord({ v: 1, kind: "number", value: "4", unit: "" }, number("none")), null, "a number's text is short already");
});

// ---- The key read the same way ------------------------------------------------------------------------------------------

test("the key is read as an answer in the item's box, or not at all", () => {
  assert.deepEqual(splitQuantity("18 km/h"), { value: "18", unit: "km/h" });
  assert.deepEqual(splitQuantity("1,157.63"), { value: "1,157.63", unit: "" });
  assert.deepEqual(splitQuantity("3/4 cup"), { value: "3/4", unit: "cup" });
  assert.equal(splitQuantity("about 4"), null);
  assert.deepEqual(keyAnswer(number("learner"), ["18 km/h"]), { v: 1, kind: "number", value: "18", unit: "km/h" });
  assert.equal(keyAnswer(number("learner"), ["18"]), null, "the unit the learner gives is missing");
  assert.equal(keyAnswer(number("none"), ["18 km/h"]), null, "a unit in a box with none");
  assert.deepEqual(keyAnswer(number("given", "m/s"), ["12.4 m/s"]), { v: 1, kind: "number", value: "12.4", unit: "m/s" });
  assert.equal(keyAnswer(number("given", "m/s"), ["12.4 km/h"]), null);
  assert.deepEqual(keyAnswer(values("in_order"), ["2", "3"]), { v: 1, kind: "values", values: ["2", "3"] });
  assert.equal(keyAnswer(values("in_order", 3), ["2", "3"]), null);
  assert.equal(matrixDivider(AUGMENTED), 3);
  assert.equal(matrixDivider("$\\begin{bmatrix} 1 \\end{bmatrix}$"), null);
  assert.deepEqual(keyAnswer(grid("matrix"), [AUGMENTED]), { v: 1, kind: "grid", cells: [["1", "2", "-1", "4"], ["3", "-1", "2", "1"]], divider: 3, headings: false });
  assert.equal(keyAnswer(grid("matrix", { rows: 3, columns: 4 }), [AUGMENTED]), null, "another size than the box's");
  assert.equal(keyAnswer(grid("matrix"), ["x = " + AUGMENTED]), null, "words around the matrix");
  assert.deepEqual(cellsOf(keyAnswer(grid("table"), [TABLE_KEY])), [["Account", "Debit", "Credit"], ["Cash", "1200", ""], ["Sales", "", "1200"]]);
  assert.equal(keyAnswer(grid("table", { headings: ["Account", "Dr", "Cr"] }), [TABLE_KEY]), null, "other headings than the box's");
});

// ---- Code's sure comparison, part by part --------------------------------------------------------------------------------

const boxed = (editor: StructuredEditor, answerKey: string[], kind: string, several = false): FinalAnswerItem => ({ workspace: "text_box", checks: ["answer_key"], answerKey, answerKind: { kind: kind as never, several, form: null }, answerEditor: editor });
const asText = (editor: StructuredEditor, record: AnswerRecord): string => answerText(record, editor);

test("an answer in a box is compared part by part: right only when every part is the key's, wrong only for one plain number that differs", () => {
  const n = boxed(number("none"), ["0.25"], "number");
  const say = (item: FinalAnswerItem, record: AnswerRecord, shown = false) => compareFinal(item, asText(item.answerEditor as StructuredEditor, record), shown, record);
  assert.equal(say(n, { v: 1, kind: "number", value: ".25", unit: "" }), "right");
  assert.equal(say(n, { v: 1, kind: "number", value: "0.26", unit: "" }), "wrong");
  assert.equal(say(n, { v: 1, kind: "number", value: "0.26", unit: "" }, true), "judge", "work shown: the judge says where it went wrong");
  assert.equal(say(n, { v: 1, kind: "number", value: "1/4", unit: "" }), "judge", "another form is the judge's");
  const q = boxed(number("learner"), ["18 km/h"], "quantity");
  assert.equal(say(q, { v: 1, kind: "number", value: "18", unit: "km/h" }), "right");
  assert.equal(say(q, { v: 1, kind: "number", value: "5", unit: "m/s" }), "judge", "the same speed in other units");
  const pair = boxed(values("in_order"), ["2", "3"], "values_in_order");
  assert.equal(say(pair, { v: 1, kind: "values", values: ["2", "3"] }), "right");
  assert.equal(say(pair, { v: 1, kind: "values", values: ["3", "2"] }), "judge", "order matters");
  const roots = boxed(values("any_order"), ["-2", "2"], "values_any_order");
  assert.equal(say(roots, { v: 1, kind: "values", values: ["2", "-2", ""] }), "right", "any order, and an empty box at the end is no value");
  assert.equal(say(roots, { v: 1, kind: "values", values: ["2"] }), "judge");
  const m = boxed(grid("matrix"), [AUGMENTED], "matrix");
  const cells = [["1", "2", "-1", "4"], ["3", "-1", "2", "1"]];
  assert.equal(say(m, { v: 1, kind: "grid", cells, divider: 3, headings: false }), "right");
  assert.equal(say(m, { v: 1, kind: "grid", cells, divider: null, headings: false }), "judge", "no dividing line: the judge decides");
  assert.equal(say(m, { v: 1, kind: "grid", cells: [["1", "2", "-1", "4"], ["3", "-1", "2", "1"], ["0", "0", "0", "0"]], divider: 3, headings: false }), "judge");
  assert.equal(say(m, { v: 1, kind: "grid", cells: [["1", "2", "-1", "4"], ["3", "-1", "2", "1.0"]], divider: 3, headings: false }), "judge", "1.0 is not 1 to the same places");
  const t = boxed(grid("table"), [TABLE_KEY], "table");
  assert.equal(say(t, { v: 1, kind: "grid", cells: [["Account", "Debit", "Credit"], ["Cash", "1,200", ""], ["Sales", "", "1200"]], divider: null, headings: true }), "right");
  assert.equal(say(t, { v: 1, kind: "grid", cells: [["Account", "Debit", "Credit"], ["Sales", "", "1200"], ["Cash", "1200", ""]], divider: null, headings: true }), "judge", "rows in another order");
});

// ---- The writer's choice of box -----------------------------------------------------------------------------------------

const ctx = (over: Partial<ItemCheckContext> = {}): ItemCheckContext => ({
  spec: { origin: "written", bank: null, name: null, url: null, like: "A problem about the idea.", insight: "Notice the order.", varies: null, modelledOn: null, workspace: "text_box", checks: ["answer_key"] },
  readFrom: null,
  hasSourceSolution: false,
  codeLanguage: null,
  reads: new PageReads(),
  runs: undefined,
  ...over,
});
const out = (over: Answer): ItemOutput => goodItem({ basis: "writer_answer", ...over }) as unknown as ItemOutput;
const problemsOf = (o: ItemOutput, c: ItemCheckContext = ctx()): string => checkItemOutput(o, c).join(" | ");
const SYSTEM = "Write the augmented matrix of the system x + 2y - z = 4 and 3x - y + 2z = 1.";

test("a box is given only what the statement gives, and its key fits it", () => {
  const matrixItem = (editor: unknown, statement = SYSTEM, answerKey = [AUGMENTED]) => out({ statement, answerKey, answerKind: { kind: "matrix", several: false, form: null }, answerEditor: editor });
  assert.equal(problemsOf(matrixItem(grid("matrix"))), "");
  assert.match(problemsOf(matrixItem(grid("matrix", { rows: 2, columns: 4 }))), /answerEditor\.rows and columns: the statement does not state that size/);
  assert.equal(problemsOf(matrixItem(grid("matrix", { rows: 2, columns: 4 }), `${SYSTEM} Give it as a 2 × 4 matrix.`)), "", "a size the statement states");
  assert.match(problemsOf(matrixItem(grid("matrix"), SYSTEM, ["4"])), /answerKey: a matrix box takes one entry, the matrix in LaTeX and nothing else/);
  assert.match(problemsOf(out({ answerKey: ["12"], answerKind: { kind: "number", several: false, form: null }, answerEditor: grid("matrix") }), ctx()), /answerKind: a grid shown as a matrix holds a matrix, so its kind is matrix/);
  // On a disguised rung a grid only where the problem asks for one itself.
  assert.match(problemsOf(matrixItem(grid("matrix"), "Find x, y and z from x + 2y - z = 4, 3x - y + 2z = 1 and x + y + z = 6."), ctx({ rungKind: "disguised" })), /on a disguised rung the box follows from what the problem asks for/);
  assert.equal(problemsOf(matrixItem(grid("matrix")), ctx({ rungKind: "disguised" })), "", "the problem asks for a matrix");
  // Cells the problem gives stand in the key.
  assert.equal(problemsOf(matrixItem(grid("matrix", { given: [["1", "2", "", "4"], ["3", "", "2", "1"]] }))), "");
  assert.match(problemsOf(matrixItem(grid("matrix", { given: [["1", "5", "", "4"], ["3", "", "2", "1"]] }))), /answerEditor\.given: row 1, column 2 gives "5", but the key has "2" there/);
  // A unit, a count and names come from the statement.
  const speed = (editor: unknown, answerKey = ["12.4"], kind = "number") => out({ statement: "A cart covers 62 m in 5 s at a steady pace. Find its speed in m/s.", answerKey, answerKind: { kind, several: false, form: null }, answerEditor: editor });
  assert.equal(problemsOf(speed(number("given", "m/s"))), "");
  const saved = ctx({ savedStatement: "Give the cart’s speed in m\u200B/s." });
  assert.equal(problemsOf(speed(number("given", "m/s")), saved), "");
  assert.match(problemsOf(speed(number("given", "m/s")), ctx({ savedStatement: "Give the speed in knots." })), /is not in the statement/);
  assert.match(problemsOf(speed(number("given", "km/h"))), /answerEditor\.givenUnit: "km\/h" is not in the statement/);
  assert.match(problemsOf(speed(number("learner"))), /answerKind: a number box with unit learner holds a quantity/);
  assert.match(problemsOf(speed(number("learner"), ["12.4 m/s"], "quantity")), /^$/);
  const roots = (editor: unknown, statement = "Find every real solution of x^2 - 4 = 0.") => out({ statement, answerKey: ["-2", "2"], answerKind: { kind: "values_any_order", several: false, form: null }, answerEditor: editor });
  assert.equal(problemsOf(roots(values("any_order"))), "");
  assert.match(problemsOf(roots(values("any_order", 2))), /answerEditor\.count: the statement does not say there are 2 values/);
  assert.equal(problemsOf(roots(values("any_order", 2), "Find both real solutions of x^2 - 4 = 0.")), "");
  // How to answer, in its own box under the problem, counts as what the problem says.
  assert.equal(problemsOf(out({ ...roots(values("any_order", 2)), handIn: "Give both solutions, one in each box." })), "");
  assert.match(problemsOf(roots(values("in_order"))), /answerKind: a list of values with order in_order is of the kind values_in_order/);
  const point = out({ statement: "Where do y = x + 1 and y = 2x - 1 meet? Give x and y.", answerKey: ["2", "3"], answerKind: { kind: "values_in_order", several: false, form: null }, answerEditor: values("in_order", null, ["x", "y"]) });
  assert.equal(problemsOf(point), "", "a values box in order takes one entry for each value");
  assert.match(problemsOf(out({ ...point, answerEditor: values("in_order", null, ["p", "q"]) })), /answerEditor\.labels: "p" is not in the statement/);
  // Only an item that asks for a final answer has a box.
  assert.match(problemsOf(out({ answerEditor: number("none") }), ctx({ spec: { ...ctx().spec, checks: ["judge"] } })), /answerEditor: this item asks for no final answer/);
  assert.equal(problemsOf(out({ answerKey: ["4"], answerEditor: { kind: "text" } })), "", "the plain box needs nothing more");
});

test("number, values, grid and drawing boxes show their own shape and take no example", () => {
  for (const answerEditor of [number("learner"), values("in_order"), grid("matrix"), grid("table"), { kind: "drawing", on: null }]) {
    assert.match(problemsOf(out({ answerEditor, answerKey: ["5"], answerExample: "7" })), /answerExample: only the plain and formula boxes take an example/);
  }
});

// ---- Saving, submitting and judging an answer in a box -----------------------------------------------------------------

test("a formula example is separate from the answer and the judge accepts another clear form", async () => {
  const r = await writtenRig();
  try {
    const db = r.f.study.db;
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const item = waitingItem(db, entry.id)!;
    const content = {
      ...item.content, statement: "Find the equation of the line with slope 2 through the origin.",
      checks: ["answer_key"], answerKey: ["$y=2x$"], answerKind: { kind: "expression", several: false, form: null },
      answerEditor: { kind: "formula" }, answerExample: "y=5x+7",
    };
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify(content), item.id);
    const d = new PracticeDoing({ db, studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
    const screen = itemScreen(db, entry, itemById(db, item.id)!);
    assert.deepEqual([screen.answerExample, screen.work.finalAnswer, screen.work.finalRecord], ["y=5x+7", "", null]);
    d.saveWork(item.id, { finalRecord: emptyAnswer({ kind: "formula" }) });
    assert.deepEqual(await d.submit(item.id), { ok: false, reason: "Give your final answer first, on the Final answer tab.", saved: false });
    d.saveWork(item.id, { finalRecord: { v: 1, kind: "formula", latex: "2x-y=0" } });
    const prompt = judgePrompt(itemContext(db, item.id)!, "judge");
    assert.match(prompt, /example from a different problem as a help, never a requirement of form\. Accept any clear way.*\ny=5x\+7/);
    assert.match(prompt, /THE LEARNER'S FINAL ANSWER\n\[A formula .*\]\n\$2x-y=0\$/);
    assert.doesNotMatch(judgePrompt(itemContext(db, item.id)!, "reference_only"), /y=5x\+7/);
  } finally {
    r.dispose();
  }
});

test("an answer in a box is saved as its parts with its text made from them, is compared by code, and reaches the judge described", async () => {
  const r = await writtenRig({ judge: () => goodVerdict() });
  try {
    const db = r.f.study.db;
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const item = waitingItem(db, entry.id)!;
    const editor = grid("matrix");
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, statement: SYSTEM, workspace: "text_box", checks: ["answer_key"], answerKey: [AUGMENTED], answerKind: { kind: "matrix", several: false, form: null }, answerEditor: editor }), item.id);
    const d = new PracticeDoing({ db, studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
    const screen = itemScreen(db, entry, itemById(db, item.id)!);
    assert.deepEqual([screen.answerEditor, screen.work.finalRecord], [editor, null]);
    assert.deepEqual(d.saveWork(item.id, { finalRecord: { v: 1, kind: "values", values: ["1"] } }), { ok: false, reason: "That answer could not be read." });
    const cells = [["1", "2", "-1", "4"], ["3", "-1", "2", ""]];
    assert.deepEqual(d.saveWork(item.id, { finalRecord: { v: 1, kind: "grid", cells, divider: 3, headings: false }, finalAnswer: "ignored" }), { ok: true });
    const saved = workOf(db, item.id)!;
    assert.equal(saved.finalAnswer, "$\\left[\\begin{array}{ccc|c} 1 & 2 & -1 & 4 \\\\ 3 & -1 & 2 &  \\end{array}\\right]$");
    assert.match(judgePrompt(itemContext(db, item.id)!, "judge"), /THE LEARNER'S FINAL ANSWER\n\[A matrix the learner made in the app's matrix box: 2 rows by 4 columns, with a dividing line after column 3; left empty: row 2, column 4\]/);
    d.saveWork(item.id, { finalRecord: { v: 1, kind: "grid", cells: [["1", "2", "-1", "4"], ["3", "-1", "2", "1"]], divider: 3, headings: false } });
    const result = await d.submit(item.id);
    assert.equal(result.ok, true);
    assert.equal(r.calls.filter((c) => c === "judge").length, 0, "code was sure: no judge");
    const attempt = attemptsOf(db, entry.id).at(-1)!;
    assert.equal(attempt.countedAs, "pass");
    assert.deepEqual((attempt.work as { finalRecord?: AnswerRecord }).finalRecord?.kind, "grid", "the attempt keeps the parts");
  } finally {
    r.dispose();
  }
});

test("Submit refuses an answer that holds only what the problem gives", async () => {
  const r = await writtenRig({ judge: () => goodVerdict() });
  try {
    const db = r.f.study.db;
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const item = waitingItem(db, entry.id)!;
    const editor = grid("matrix", { given: [["3", ""], ["", "2"]] });
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, workspace: "text_box", checks: ["answer_key"], answerKey: ["$\\begin{bmatrix} 3 & -1 \\\\ -5 & 2 \\end{bmatrix}$"], answerKind: { kind: "matrix", several: false, form: null }, answerEditor: editor }), item.id);
    const d = new PracticeDoing({ db, studyDir: r.f.study.dir, clock: () => r.f.now.value, call: { query: r.model, tempRoot: r.f.study.dir }, writer: r.writer });
    d.saveWork(item.id, { finalRecord: { v: 1, kind: "grid", cells: [["3", ""], ["", "2"]], divider: null, headings: false } });
    assert.equal(workOf(db, item.id)!.finalAnswer, "", "only what the problem gives is no answer, so it has no text");
    assert.deepEqual(await d.submit(item.id), { ok: false, reason: "Give your final answer first, on the Final answer tab.", saved: false });
    d.saveWork(item.id, { finalRecord: { v: 1, kind: "grid", cells: [["3", "-1"], ["-5", "2"]], divider: null, headings: false } });
    assert.equal((await d.submit(item.id)).ok, true);
  } finally {
    r.dispose();
  }
});

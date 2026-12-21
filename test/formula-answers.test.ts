// Formula answers and the tools brought forward (stage D of "Answers that fit the problem", docs/later.md): a final answer built in the
// formula box and kept as its LaTeX; the writer's choice of that box; the Symbols picker's groups that a problem names coming first, and
// the IPA's letters and marks; and Use as final answer, which takes the answer from the typed work into Final answer. Every model call is
// a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerGiven, answerText, describeAnswer, emptyAnswer, fitAnswer, keyAnswer, onlyFormula, shortRecord, type AnswerRecord, type StructuredEditor } from "../src/shared/answer-record.ts";
import { compareFinal, sameLatex, type FinalAnswerItem } from "../src/core/practice/answer-key.ts";
import { pickedFromWork, recordFromWork } from "../src/shared/final-from-work.ts";
import { combines, findSymbols, shownSymbol, SYMBOL_GROUP_NAMES, SYMBOL_GROUPS } from "../src/shared/symbols.ts";
import { itemScreen } from "../src/core/practice/item-screen.ts";
import { itemById, waitingItem } from "../src/core/practice/items.ts";
import { checkItemOutput, type ItemCheckContext, type ItemOutput } from "../src/core/practice/item-writer.ts";
import { PageReads } from "../src/core/practice/shapes.ts";
import { entryByKey } from "../src/core/practice/store.ts";
import { goodItem, goodVerdict, writtenRig, type Answer } from "./helpers/practice-fixture.ts";

const FORMULA: StructuredEditor = { kind: "formula" };
const formula = (latex: string): AnswerRecord => ({ v: 1, kind: "formula", latex });

// ---- The formula box ------------------------------------------------------------------------------------------------------

test("a formula answer is kept as its LaTeX: empty at first, drawn between $ signs, and described for a model", () => {
  assert.deepEqual(emptyAnswer(FORMULA), formula(""));
  assert.equal(answerGiven(formula(""), FORMULA), false);
  assert.equal(answerGiven(formula("$ $"), FORMULA), false, "$ signs alone are no formula");
  assert.equal(answerGiven(formula("x^2"), FORMULA), true);
  assert.equal(answerText(formula("3x^2 \\sin x"), FORMULA), "$3x^2 \\sin x$");
  assert.equal(answerText(formula(""), FORMULA), "");
  assert.match(describeAnswer(formula("x^2"), FORMULA), /^\[A formula the learner built in the app's formula box, given here in LaTeX as the box wrote it\]\n\$x\^2\$$/);
  assert.equal(shortRecord(formula("x^2"), FORMULA), null, "the bar draws the formula itself");
  assert.deepEqual(fitAnswer({ v: 1, kind: "formula", latex: "x" }, FORMULA), formula("x"));
  assert.equal(fitAnswer({ v: 1, kind: "formula", latex: 4 }, FORMULA), null);
  assert.equal(fitAnswer({ v: 1, kind: "number", value: "4", unit: "" }, FORMULA), null);
});

test("a formula key is one formula and nothing else", () => {
  assert.equal(onlyFormula("$x^2 - 1$"), "x^2 - 1");
  assert.equal(onlyFormula("$$x^2 - 1$$"), "x^2 - 1");
  assert.equal(onlyFormula("x^2 - 1"), "x^2 - 1");
  assert.equal(onlyFormula("so $x^2$"), null, "words around it");
  assert.equal(onlyFormula("$a$ and $b$"), null, "two formulas");
  assert.equal(onlyFormula("$a$\n$b$"), null, "several lines");
  assert.deepEqual(keyAnswer(FORMULA, ["$3x^2 \\sin x + x^3 \\cos x$"]), formula("3x^2 \\sin x + x^3 \\cos x"));
  assert.equal(keyAnswer(FORMULA, ["$a$", "$b$"]), null, "one entry only");
});

test("code passes a formula only when its LaTeX is the key's but for spacing; any other form is the judge's", () => {
  assert.equal(sameLatex("3x^2\\sin x + x^3\\cos x", "3x^{2} \\sin x+x^{3}\\cos x"), true);
  assert.equal(sameLatex("\\left(x+1\\right)^2", "(x + 1)^2"), true, "sized brackets are brackets");
  assert.equal(sameLatex("x^3\\cos x + 3x^2\\sin x", "3x^2\\sin x + x^3\\cos x"), false);
  const item: FinalAnswerItem = { workspace: "text_box", checks: ["answer_key"], answerKey: ["$3x^2 \\sin x + x^3 \\cos x$"], answerKind: { kind: "expression", several: false, form: null }, answerEditor: FORMULA };
  const say = (record: AnswerRecord, shown = false) => compareFinal(item, answerText(record, FORMULA), shown, record);
  assert.equal(say(formula("3x^{2}\\sin x+x^{3}\\cos x")), "right");
  assert.equal(say(formula("x^3\\cos x + 3x^2\\sin x")), "judge", "the same in another order: the judge decides");
  assert.equal(say(formula("3x^2\\cos x")), "judge", "never wrong by code: only a model decides two formulas differ");
});

// ---- The writer's choice of the formula box ---------------------------------------------------------------------------------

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

test("the formula box holds an expression, and its key is one formula", () => {
  const derivative = (over: Answer = {}) => out({ statement: "Differentiate $f(x) = x^3 \\sin x$ with respect to $x$.", answerKey: ["$3x^2 \\sin x + x^3 \\cos x$"], answerKind: { kind: "expression", several: false, form: null }, answerEditor: FORMULA, answerExample: "5x^4 + 7", ...over });
  assert.equal(problemsOf(derivative()), "");
  assert.match(problemsOf(derivative({ answerExample: null })), /answerExample: give a different problem/);
  assert.match(problemsOf(derivative({ answerExample: "$5x^4 + 7$" })), /without dollar signs or line breaks/);
  assert.match(problemsOf(derivative({ answerExample: "5x^2 + 7" })), /value from the answer key/);
  assert.match(problemsOf(derivative({ answerKind: { kind: "number", several: false, form: null } })), /answerKind: the formula box holds an expression or an equation, so its kind is expression/);
  assert.match(problemsOf(derivative({ answerKey: ["The derivative is $3x^2 \\sin x + x^3 \\cos x$"] })), /answerKey: a formula box takes one entry, the formula in LaTeX between \$ signs and nothing else/);
  assert.match(problemsOf(derivative(), ctx({ spec: { ...ctx().spec, checks: ["judge"] } })), /answerEditor: this item asks for no final answer/);
});

test("the writer may name only the picker's own groups for a problem's symbols", () => {
  const ipa = (symbols: unknown) => out({ statement: "Give the broad IPA transcription of the word *thought*.", answerKey: ["/θɔt/"], answerKind: { kind: "text", several: true, form: null }, symbols });
  assert.equal(problemsOf(ipa(["IPA consonants", "IPA vowels"])), "");
  assert.equal(problemsOf(ipa(null)), "");
});

// ---- The Symbols picker ---------------------------------------------------------------------------------------------------

test("the groups a problem names come first in the picker, and no group is ever left out", () => {
  const names = (first: string[] = []) => findSymbols("", first).map((g) => g.name);
  assert.deepEqual(names(), SYMBOL_GROUP_NAMES);
  const ipaFirst = names(["IPA vowels", "IPA marks"]);
  assert.deepEqual(ipaFirst.slice(0, 2), ["IPA vowels", "IPA marks"]);
  assert.deepEqual([...ipaFirst].sort(), [...SYMBOL_GROUP_NAMES].sort(), "every group is still there");
  assert.deepEqual(names(["No such group"]), SYMBOL_GROUP_NAMES, "a name the picker does not have changes nothing");
  // A search keeps the same order.
  assert.deepEqual(findSymbols("schwa", ["IPA vowels"]).map((g) => g.name), ["IPA vowels"]);
});

test("the IPA's letters and marks are in the picker, a mark that combines with its letter shown on a dotted circle", () => {
  const all = SYMBOL_GROUPS.flatMap((g) => g.symbols);
  const find = (name: string) => all.find((s) => s.names.includes(name));
  assert.equal(find("schwa")?.char, "ə");
  assert.equal(find("velar nasal")?.char, "ŋ");
  assert.equal(find("primary stress")?.char, "ˈ");
  const nasal = find("nasalized")!;
  assert.equal(combines(nasal), true);
  assert.equal(shownSymbol(nasal), "\u25CC\u0303");
  assert.equal(combines(find("schwa")!), false);
  assert.equal(shownSymbol(find("schwa")!), "ə");
  // A letter the IPA shares with another group (θ, β, æ) stands in both, but never twice in one group.
  for (const g of SYMBOL_GROUPS) {
    const chars = g.symbols.map((s) => s.char);
    assert.deepEqual(chars.filter((c, i) => chars.indexOf(c) !== i), [], g.name);
  }
  assert.ok(findSymbols("theta").some((g) => g.name === "IPA consonants") && findSymbols("theta").some((g) => g.name === "Greek letters"));
});

// ---- Use as final answer --------------------------------------------------------------------------------------------------

test("Use as final answer takes the selection, else the table or formula at the cursor, else the cursor's line or the nearest above it", () => {
  const work = "Use the product rule.\nSo $f'(x) = 3x^2 \\sin x + x^3 \\cos x$\n\n";
  assert.equal(pickedFromWork(work, 22, 24), "So");
  assert.equal(pickedFromWork(work, 30, 30), "$f'(x) = 3x^2 \\sin x + x^3 \\cos x$", "the formula the cursor is in");
  assert.equal(pickedFromWork(work, work.length, work.length), "So $f'(x) = 3x^2 \\sin x + x^3 \\cos x$", "the nearest line above that holds something");
  assert.equal(pickedFromWork(work, 3, 3), "Use the product rule.");
  const table = "Totals:\n```table\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```\nDone.";
  assert.equal(pickedFromWork(table, 20, 20), "```table\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```");
  assert.equal(pickedFromWork("\n\n", 1, 1), null);
});

test("what Use as final answer takes is read into the problem's box, or refused when it does not fit", () => {
  assert.deepEqual(recordFromWork(FORMULA, "So $f'(x) = 3x^2$."), formula("f'(x) = 3x^2"), "the one formula in a line of words");
  assert.deepEqual(recordFromWork(FORMULA, "3x^2 \\sin x"), formula("3x^2 \\sin x"), "a formula typed without $ signs");
  assert.equal(recordFromWork(FORMULA, "Use the product rule on each part."), null, "words");
  assert.equal(recordFromWork(FORMULA, "$a$ and $b$"), null, "two formulas");
  const anyOrder: StructuredEditor = { kind: "values", order: "any_order", count: null, labels: null };
  assert.deepEqual(recordFromWork(anyOrder, "x = 2 or x = -3"), { v: 1, kind: "values", values: ["2", "-3"] });
  assert.deepEqual(recordFromWork(anyOrder, "x = 2\nx = -3"), { v: 1, kind: "values", values: ["2", "-3"] });
  assert.deepEqual(recordFromWork({ kind: "values", order: "in_order", count: null, labels: ["x", "y"] }, "(2, 3)"), { v: 1, kind: "values", values: ["2", "3"] });
  assert.equal(recordFromWork({ kind: "values", order: "in_order", count: null, labels: ["x", "y"] }, "2, 3, 4"), null, "three values for two places");
  // Named values go in the places their names give, never by where they stand; a name that is no place's leaves the box as it is.
  const market: StructuredEditor = { kind: "values", order: "in_order", count: 2, labels: ["Price", "Quantity"] };
  assert.deepEqual(recordFromWork(market, "Quantity = 10, Price = 1000"), { v: 1, kind: "values", values: ["1000", "10"] });
  assert.equal(recordFromWork(market, "P = 10, Q = 1000"), null, "names that are not the box's");
  // A comma that groups a number's thousands parts nothing; one with a space after it parts values.
  assert.deepEqual(recordFromWork(market, "Price = 10, Quantity = 1,000"), { v: 1, kind: "values", values: ["10", "1,000"] });
  assert.deepEqual(recordFromWork(anyOrder, "1,000"), { v: 1, kind: "values", values: ["1,000"] });
  assert.deepEqual(recordFromWork(anyOrder, "2,3,5"), { v: 1, kind: "values", values: ["2", "3", "5"] });
  const speed: StructuredEditor = { kind: "number", unit: "given", givenUnit: "m/s" };
  assert.deepEqual(recordFromWork(speed, "v = 12.4 m/s"), { v: 1, kind: "number", value: "12.4", unit: "m/s" });
  assert.equal(recordFromWork(speed, "12.4 km/h"), null, "another unit than the box's");
  const matrix: StructuredEditor = { kind: "grid", look: "matrix", rows: null, columns: null, divider: null, headings: null, given: null };
  assert.deepEqual(recordFromWork(matrix, "So $A = \\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}$"), { v: 1, kind: "grid", cells: [["1", "2"], ["3", "4"]], divider: null, headings: false });
  const given: StructuredEditor = { ...matrix, given: [["1", ""], ["", "4"]] } as StructuredEditor;
  const fitted = recordFromWork(given, "$\\begin{bmatrix} 9 & 2 \\\\ 3 & 4 \\end{bmatrix}$");
  assert.deepEqual(fitted?.kind === "grid" ? fitted.cells : null, [["1", "2"], ["3", "4"]], "the cells the problem gives stand as it gives them");
});

// ---- The item screen ------------------------------------------------------------------------------------------------------

test("the item screen carries the problem's symbol groups and its formula box", async () => {
  const r = await writtenRig({ judge: () => goodVerdict() });
  try {
    const db = r.f.study.db;
    const entry = entryByKey(db, "cd", "two-pointers")!;
    const item = waitingItem(db, entry.id)!;
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, workspace: "text_box", checks: ["answer_key"], answerKey: ["$2x$"], answerKind: { kind: "expression", several: false, form: null }, answerEditor: FORMULA, symbols: ["Greek letters"] }), item.id);
    const screen = itemScreen(db, entry, itemById(db, item.id)!);
    assert.deepEqual([screen.answerEditor, screen.symbols], [FORMULA, ["Greek letters"]]);
    db.prepare("UPDATE practice_items SET content = ? WHERE id = ?").run(JSON.stringify({ ...item.content, workspace: "text_box" }), item.id);
    assert.deepEqual(itemScreen(db, entry, itemById(db, item.id)!).symbols, [], "an item written before the field");
  } finally {
    r.dispose();
  }
});

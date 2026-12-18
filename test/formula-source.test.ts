// Formula's window: where it writes in the text box, what it opens on, and the LaTeX it hands back (formula-source.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { formulaAround } from "../src/shared/markdown-dollars.ts";
import { formulaSpot, fromMathfield } from "../src/renderer/practice/formula-source.ts";

/** The text after the window writes `tex` at the spot it read. */
const written = (text: string, start: number, end: number, tex: string): string => {
  const s = formulaSpot(text, start, end);
  return text.slice(0, s.start) + s.before + tex + s.after + text.slice(s.end);
};

test("the formula around the cursor: its place, its $ signs and its LaTeX, and none in plain words or money", () => {
  const text = "So $x^2 + 1$ and $$\\frac{a}{b}$$ cost $5 or $6.";
  assert.deepEqual(formulaAround(text, text.indexOf("x^2") + 1), { start: 3, end: 12, open: "$", close: "$", tex: "x^2 + 1" });
  assert.deepEqual(formulaAround(text, text.indexOf("x^2")), { start: 3, end: 12, open: "$", close: "$", tex: "x^2 + 1" }, "right after the opening sign");
  const display = formulaAround(text, text.indexOf("frac"));
  assert.deepEqual(display && [display.open, display.close, display.tex], ["$$", "$$", "\\frac{a}{b}"]);
  assert.equal(formulaAround(text, 1), null);
  assert.equal(formulaAround(text, text.indexOf("$5") + 1), null, "money is no formula");
});

test("Formula's window opens on the formula the cursor is in and writes over it, its $ signs kept", () => {
  const text = "Then $x^2+1$ is it";
  const at = text.indexOf("x^2") + 2;
  assert.equal(formulaSpot(text, at, at).tex, "x^2+1");
  assert.equal(written(text, at, at, "x^2+2"), "Then $x^2+2$ is it");
  const display = "A $$\\sum_i i$$ B";
  const inside = display.indexOf("sum");
  assert.equal(written(display, inside, inside, "\\sum_k k"), "A $$\\sum_k k$$ B");
});

test("Formula's window opens on the selection and keeps its spaces outside the $ signs, or writes a new formula at the cursor", () => {
  const text = "The root is  x^2 here";
  const start = text.indexOf(" x^2");
  const end = start + " x^2 ".length;
  assert.equal(formulaSpot(text, start, end).tex, "x^2");
  assert.equal(written(text, start, end, "x^{2}"), "The root is  $x^{2}$ here");
  assert.equal(written("Total: ", 7, 7, "\\pi r^2"), "Total: $\\pi r^2$");
});

test("a new formula never touches a formula, a backslash or a digit beside it, so both still read as formulas", () => {
  const after = "$x^2+1$";
  assert.equal(written(after, after.length, after.length, "y"), "$x^2+1$ $y$");
  assert.equal(written("$y$", 0, 0, "x"), "$x$ $y$");
  assert.equal(written("2 apples", 0, 0, "\\frac12"), "$\\frac12$ 2 apples");
  assert.equal(written("a\\", 2, 2, "x"), "a\\ $x$");
});

test("MathLive's LaTeX is made ready for KaTeX: an empty slot is left empty and its sized fences are KaTeX's", () => {
  assert.equal(fromMathfield("\\frac{\\placeholder{}}{2}"), "\\frac{}{2}");
  assert.equal(fromMathfield("x^{\\placeholder[exp]{}}"), "x^{}");
  assert.equal(fromMathfield("\\mleft(a+b\\mright)^2 "), "\\left(a+b\\right)^2");
  assert.equal(fromMathfield("\\mathrm{e}^{i\\pi}"), "\\mathrm{e}^{i\\pi}");
});

// How a final answer is shown when there is no room for all of it (shared/final-answer.ts): in the bar at the bottom of a practice
// problem while another tab is open, and whether the result screen gives it lines of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { matrixSizes, shortAnswer, standsAsBlock } from "../src/shared/final-answer.ts";

test("a short answer stands as it is; a matrix or a table is named with its size; several lines show the first and an ellipsis", () => {
  assert.equal(shortAnswer(" 12.4 m/s "), "12.4 m/s");
  assert.equal(shortAnswer("$\\begin{bmatrix} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\end{bmatrix}$"), "Matrix 2 × 3");
  assert.equal(shortAnswer("$\\left[\\begin{array}{rrr|r} 1 & 2 & -1 & 4 \\\\ 3 & -1 & 2 & 1 \\end{array}\\right]$"), "Matrix 2 × 4", "an augmented matrix");
  assert.equal(shortAnswer("$A = \\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}$, $B = \\begin{pmatrix} 3 \\end{pmatrix}$"), "2 matrices");
  assert.equal(shortAnswer("```table\n| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n```"), "Table 3 × 2");
  assert.equal(shortAnswer("x = 2\ny = 3"), "x = 2 …");
  assert.equal(shortAnswer("$$\nx^2\n$$"), "3 lines", "a first line that cannot be drawn alone");
  assert.equal(shortAnswer("$x =\n 2$"), "2 lines", "a formula left open on the first line");
});

test("a matrix's size counts its rows and its widest row", () => {
  assert.deepEqual(matrixSizes("\\begin{bmatrix} 1 & 2 \\\\ 3 \\\\ \\end{bmatrix}"), [{ rows: 2, cols: 2 }]);
  assert.deepEqual(matrixSizes("no matrix"), []);
});

test("an answer of several lines, a matrix, a table or a display formula stands on lines of its own; a short one sits in the sentence", () => {
  assert.equal(standsAsBlock("1157.63"), false);
  assert.equal(standsAsBlock("$x^2$"), false);
  assert.equal(standsAsBlock("x = 2\ny = 3"), true);
  assert.equal(standsAsBlock("$\\begin{bmatrix} 1 \\end{bmatrix}$"), true);
  assert.equal(standsAsBlock("$$x$$"), true);
});

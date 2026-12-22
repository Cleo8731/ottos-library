import { test } from "node:test";
import assert from "node:assert/strict";
import { SNIPPET_CLOSE as C, SNIPPET_OPEN as O } from "../src/shared/notes.ts";
import { snippetWords } from "../src/renderer/library/snippet-words.ts";

test("a formula in a search result reads as plain characters", () => {
  assert.equal(snippetWords("takes O(\\log n) steps"), "takes O(log n) steps");
  assert.equal(snippetWords("only about \\log_2 n times"), "only about log₂ n times");
  assert.equal(snippetWords("moves only about \\frac{K}{n+1} keys"), "moves only about K/(n+1) keys");
  assert.equal(snippetWords("a rate \\lambda \\leq 10^{6}, x_1 \\ne 0"), "a rate λ ≤ 10⁶, x₁ ≠ 0");
  assert.equal(snippetWords("PV = \\frac{\\text{coupon}}{(1+r)^{n}}"), "PV = coupon/((1+r)^n)");
  assert.equal(snippetWords("an area of r^{2}"), "an area of r²");
  assert.equal(snippetWords("\\mathbf{v} \\cdot \\text{mass} = 1{,}000"), "v · mass = 1,000");
});

test("the marks round a matched word stay, on a command's own name too", () => {
  assert.equal(snippetWords(`k = \\${O}log${C}_2 n`), `k = ${O}log${C}₂ n`);
  assert.equal(snippetWords(`the ${O}range${C} has 2^3 items`), `the ${O}range${C} has 2³ items`);
});

test("a formula cut off by the snippet's end leaves no braces, and text that is no formula stays as it is", () => {
  assert.equal(snippetWords("about \\log n = \\frac{K}{n"), "about log n = K/n");
  for (const plain of ["an item called row_2 in a {set}", "split on \\n and \\t", "print(f\"{name}_{i}\")", "C:\\temp\\file_2"]) assert.equal(snippetWords(plain), plain);
});

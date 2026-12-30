// The rules by which the find bar compares words (renderer/find/find-text.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { PageText } from "../src/renderer/find/find-text.ts";

/** The words of the page each match covers, from texts that stand right after one another. "|" stands for a new block, "~" for the room in a formula. */
function found(page: readonly string[], query: string): string[] {
  const text = new PageText();
  const pieces: string[] = [];
  for (const part of page) {
    if (part === "|") text.break();
    else if (part === "~") text.gap();
    else {
      text.add(part);
      pieces.push(part);
    }
  }
  return text.find(query).map(({ from, to }) => {
    if (from.piece === to.piece) return pieces[from.piece]?.slice(from.offset, to.offset) ?? "";
    return [pieces[from.piece]?.slice(from.offset), ...pieces.slice(from.piece + 1, to.piece), pieces[to.piece]?.slice(0, to.offset)].join("");
  });
}

test("capital letters, accents, quotes and dashes do not matter", () => {
  assert.deepEqual(found(["Matrix, matrix, MATRIX"], "matrix"), ["Matrix", "matrix", "MATRIX"]);
  assert.deepEqual(found(["Erdős and Rényi"], "erdos"), ["Erdős"]);
  assert.deepEqual(found(["Erdos"], "Erdős"), ["Erdos"]);
  assert.deepEqual(found(["it doesn’t – “ever”"], `doesn't - "ever"`), ["doesn’t – “ever”"]);
  assert.deepEqual(found(["the ﬁnite field"], "finite"), ["ﬁnite"]);
});

test("a match runs on through bold words and links, but not from one paragraph into the next", () => {
  assert.deepEqual(found(["a ", "null", " space"], "null space"), ["null space"]);
  assert.deepEqual(found(["ends in null", "|", "space begins"], "null space"), []);
});

test("every run of spaces is one space, also a line's end and a space that cannot break", () => {
  assert.deepEqual(found(["row\n   space"], "row space"), ["row\n   space"]);
  assert.deepEqual(found(["row ", " space"], "row  space "), ["row  space"]);
  assert.deepEqual(found(["Theorem\u00a03"], "theorem 3"), ["Theorem\u00a03"]);
});

test("a formula is found with the spaces it is drawn with, and without them", () => {
  const formula = ["A", "x", "~", "=", "~", "b"];
  assert.deepEqual(found(formula, "Ax = b"), ["Ax=b"]);
  assert.deepEqual(found(formula, "ax=b"), ["Ax=b"]);
  // What takes no room in a formula does not part its signs.
  assert.deepEqual(found(["x", "\u200b", "2"], "x2"), ["x\u200b2"]);
});

test("the spaces beside a sign do not matter, whichever side wrote them", () => {
  assert.deepEqual(found(["When Ax = b has a solution"], "ax=b"), ["Ax = b"]);
  assert.deepEqual(found(["low=0; low = 1"], "low = "), ["low=", "low ="]);
  assert.deepEqual(found(["dp[i,j] and dp[i, j]"], "dp[i, j]"), ["dp[i,j]", "dp[i, j]"]);
  // Between two words a space still counts.
  assert.deepEqual(found(["therapist"], "the rapist"), []);
  assert.deepEqual(found(["the rapist"], "therapist"), []);
  // A sign is no other sign: what is not equal is not found as equal.
  assert.deepEqual(found(["a ≠ b"], "a = b"), []);
});

test("a word in a small box of its own still ends its line", () => {
  assert.deepEqual(found(["The equation Ax = ", "~", "b", "~"], "Ax = b"), ["Ax = b"]);
});

test("signs with a meaning in a pattern are only signs", () => {
  assert.deepEqual(found(["f(n) = O(n^2) [1] a.b"], "O(n^2)"), ["O(n^2)"]);
  assert.deepEqual(found(["dp[i-1] and dp[i]"], "dp[i-1]"), ["dp[i-1]"]);
  assert.deepEqual(found(["axb a.b"], "a.b"), ["a.b"]);
  assert.deepEqual(found(["C:\\temp a|b {x} $5 a/b"], "a|b {x} $5 a/b"), ["a|b {x} $5 a/b"]);
});

test("nothing to look for finds nothing", () => {
  assert.deepEqual(found(["some words"], ""), []);
  assert.deepEqual(found(["some words"], "   "), []);
});

test("a sign outside the first plane keeps the places right", () => {
  assert.deepEqual(found(["😀 the 𝑥 axis"], "x axis"), ["𝑥 axis"]);
});

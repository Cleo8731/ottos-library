// Arrow keys inside a group (the user, 2026-12-04): which item the focus moves to. The listener itself needs a window, so only the
// pure choice of the next item runs here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextArrowIndex } from "../src/renderer/arrow-nav.ts";

const FIVE = ["a", "b", "c", "d", "e"];

test("a vertical group moves with Down and Up", () => {
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowDown", "vertical"), 3);
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowUp", "vertical"), 1);
});

test("a horizontal group moves with Right and Left", () => {
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowRight", "horizontal"), 3);
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowLeft", "horizontal"), 1);
});

test("a group ignores the arrows of the other direction", () => {
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowRight", "vertical"), null);
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowLeft", "vertical"), null);
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowDown", "horizontal"), null);
  assert.equal(nextArrowIndex(FIVE, 2, "ArrowUp", "horizontal"), null);
});

test("Home and End go to the first and last item, in either direction of group", () => {
  assert.equal(nextArrowIndex(FIVE, 2, "Home", "vertical"), 0);
  assert.equal(nextArrowIndex(FIVE, 2, "End", "vertical"), 4);
  assert.equal(nextArrowIndex(FIVE, 3, "Home", "horizontal"), 0);
  assert.equal(nextArrowIndex(FIVE, 1, "End", "horizontal"), 4);
});

test("there is no wrapping: at an end the same index comes back", () => {
  assert.equal(nextArrowIndex(FIVE, 4, "ArrowDown", "vertical"), 4);
  assert.equal(nextArrowIndex(FIVE, 0, "ArrowUp", "vertical"), 0);
  assert.equal(nextArrowIndex(FIVE, 4, "ArrowRight", "horizontal"), 4);
  assert.equal(nextArrowIndex(FIVE, 0, "ArrowLeft", "horizontal"), 0);
});

test("other keys are not taken", () => {
  for (const key of ["a", "1", "Enter", " ", "Tab", "PageDown", "Escape"]) assert.equal(nextArrowIndex(FIVE, 2, key, "vertical"), null);
});

test("a focus that is not on an item, or an empty group, takes nothing", () => {
  assert.equal(nextArrowIndex(FIVE, -1, "ArrowDown", "vertical"), null);
  assert.equal(nextArrowIndex(FIVE, 5, "ArrowDown", "vertical"), null);
  assert.equal(nextArrowIndex([], 0, "Home", "vertical"), null);
});

test("a group of one item stays on it", () => {
  assert.equal(nextArrowIndex(["only"], 0, "ArrowDown", "vertical"), 0);
  assert.equal(nextArrowIndex(["only"], 0, "End", "vertical"), 0);
});

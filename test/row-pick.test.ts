// Changing many rows of a table together (the user, 2026-12-24): which rows a drag or a Shift press reaches, and what a painted row of
// tick boxes makes of a file's uses.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withUse, type MaterialUse } from "../src/shared/materials.ts";
import { startRenderer } from "./helpers/render.ts";

test("a reach takes every row between its two ends, in either direction", async () => {
  const r = await startRenderer();
  try {
    const { rangeOf } = await r.load<{ rangeOf: (order: readonly string[], from: string, to: string) => string[] }>("src/renderer/table-drag.ts");
    const order = ["a", "b", "c", "d"];
    assert.deepEqual(rangeOf(order, "b", "d"), ["b", "c", "d"]);
    assert.deepEqual(rangeOf(order, "c", "a"), ["a", "b", "c"]);
    assert.deepEqual(rangeOf(order, "b", "b"), ["b"]);
    assert.deepEqual(rangeOf(order, "gone", "c"), ["c"], "the row it started from is folded away");
  } finally {
    await r.close();
  }
});

test("a file is taught from or it is extra reading, never both, and its other uses stay", () => {
  const sheet: MaterialUse[] = ["teach", "problems", "solutions"];
  assert.deepEqual(withUse(sheet, "gaps", true), ["gaps", "problems", "solutions"]);
  assert.deepEqual(withUse(withUse(sheet, "gaps", true), "teach", true), sheet);
  assert.deepEqual(withUse(sheet, "teach", false), ["problems", "solutions"]);
  assert.deepEqual(withUse([], "facts", true), ["facts"]);
});

test("a drag along a row ticks every box it passes; of the two that cannot stand together, the one it began nearest to wins", async () => {
  const r = await startRenderer();
  try {
    const { paintedUses } = await r.load<{ paintedUses: (uses: readonly MaterialUse[], columns: readonly string[], ticked: boolean) => MaterialUse[] }>("src/renderer/materials/UsesTable.tsx");
    assert.deepEqual(paintedUses([], ["teach", "gaps", "problems"], true), ["teach", "problems"], "from Teach from it, to the right");
    assert.deepEqual(paintedUses([], ["problems", "gaps", "teach"], true), ["gaps", "problems"], "from Problems, to the left");
    assert.deepEqual(paintedUses(["teach", "problems", "facts"], ["teach", "gaps", "problems"], false), ["facts"]);
  } finally {
    await r.close();
  }
});

// Chemistry in formulas (KaTeX's mhchem extension): every Markdown text that draws formulas loads math-ties.ts, which loads the
// extension, so \ce{...} draws a formula or a reaction in a problem, a lesson, a note and a learner's answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import katex from "katex";
import "../src/renderer/math-ties.ts";

test("a chemical formula and a reaction are drawn, not refused as an unknown command", () => {
  const water = katex.renderToString("\\ce{H2O}", { throwOnError: true });
  assert.match(water, /class="katex"/);
  const reaction = katex.renderToString("\\ce{2H2 + O2 -> 2H2O}", { throwOnError: true });
  assert.match(reaction, /class="katex"/);
});

// A name beside its tick box or round button may wrap, and the box then stands on the name's first line (the user, 2026-12-22). One rule in
// styles.css says so for every label that is a box and a name; the plan's tables have their own, because there the box is in another cell.
// The picture shows the result; here it is held that no page takes a label out of the rule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const renderer = join(import.meta.dirname, "../src/renderer");
const sheets = readdirSync(renderer, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));
/** Every rule of the app's stylesheets, without its comments: the selector and what it sets. */
const rules = sheets.flatMap((file) =>
  [...readFileSync(join(renderer, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ file, selector: (m[1] ?? "").trim().replace(/\s+/g, " "), sets: m[2] ?? "" })),
);
const shared = rules.find((r) => r.sets.includes("margin-top: calc((1lh - 18px) / 2)"));
const labels = [...(shared?.selector.match(/^:is\( ?(.*?) ?\) >/)?.[1] ?? "").split(",")].map((s) => s.trim()).filter((s) => s !== "");

test("one rule puts a box on the first line of its name, for every kind of label", () => {
  assert.ok(shared !== undefined, "the rule is in the stylesheets");
  assert.match(shared.file, /^styles\.css$/);
  assert.match(shared.sets, /align-self: start/);
  for (const label of [".tick-row", ".choice-card", ".mode-option", ".addition-tick", ".practice-filter-choice", ".choice-card"]) assert.ok(labels.includes(label), label);
});

test("no page centres such a label or gives its box a place of its own", () => {
  for (const { file, selector, sets } of rules) {
    for (const one of selector.split(",").map((s) => s.trim())) {
      const label = labels.find((l) => one === l || one.endsWith(` ${l}`));
      if (label !== undefined) assert.doesNotMatch(sets, /align-items: center/, `${file}: ${one}`);
      const box = labels.find((l) => new RegExp(`${l.replace(/[.\\>]/g, "\\$&")} (> )?input$`).test(one));
      if (box !== undefined) assert.doesNotMatch(sets, /margin/, `${file}: ${one}`);
    }
  }
});

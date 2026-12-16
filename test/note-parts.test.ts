import { test } from "node:test";
import assert from "node:assert/strict";
import { noteParts } from "../src/renderer/library/note-parts.ts";

const NOTE = [
  "A trie stores words letter by letter, so words that share a beginning share a path.",
  "",
  "**Why it matters.** Lookups take as long as the word, not the dictionary.",
  "",
  "**Definition.** A tree whose edges carry letters. ⟦c1⟧",
  "",
  "**Example (made-up example).** Insert *car* and *cat*:",
  "",
  "$$",
  "\\text{steps} = 3",
  "",
  "**Traps.** not a part inside a formula",
  "$$",
  "",
  "```text",
  "**Definition.** not a part inside code",
  "```",
  "",
  "**Key insight.** Shared beginnings are stored once.",
  "",
  "**Traps.**",
  "- Thinking it is fast for every word. Correction: it is as slow as the longest word.",
  "- **Example.** inside a list opens nothing",
].join("\n");

test("a note's text splits at each paragraph that opens a part, with the text before the first as its Overview", () => {
  const parts = noteParts(NOTE);
  assert.deepEqual(
    parts.map((p) => p.name),
    ["Overview", "Why it matters", "Definition", "Example", "Key insight", "Traps"],
  );
  assert.deepEqual(
    parts.map((p) => p.anchor),
    ["note-part-overview", "note-part-why-it-matters", "note-part-definition", "note-part-example", "note-part-key-insight", "note-part-traps"],
  );
  // A part keeps everything up to the next one: the example its formula and code, the traps their list.
  assert.match(parts[3]?.text ?? "", /\$\$[\s\S]*```text[\s\S]*```$/);
  assert.match(parts[5]?.text ?? "", /^\*\*Traps\.\*\*\n- Thinking[\s\S]*inside a list opens nothing$/);
  assert.equal(parts.map((p) => p.text).join("\n\n"), NOTE);
});

test("a note that opens with a part has no Overview, and a second part of one name gets its own anchor", () => {
  const parts = noteParts("**Definition.** One.\n\n**Example.** Two.\n\n**Example.** Three.");
  assert.deepEqual(
    parts.map((p) => [p.name, p.anchor]),
    [
      ["Definition", "note-part-definition"],
      ["Example", "note-part-example"],
      ["Example", "note-part-example-2"],
    ],
  );
});

test("bold words that are not a part's name, or that do not start a paragraph, open nothing", () => {
  const body = "**Row reduction** turns a matrix into steps.\nIts **Definition.** comes later in the line.\n\nA plain paragraph.";
  assert.deepEqual(
    noteParts(body).map((p) => p.name),
    ["Overview"],
  );
});

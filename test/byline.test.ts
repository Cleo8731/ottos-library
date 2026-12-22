// The "Written by Opus 5.5 · 2 Dec 2026" line (src/shared/byline.ts): which words it says for a model, the user, the user's own source,
// and an item whose writer was never recorded (it never names a model it does not know).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_MODELS_KNOWN, CODEX_MODELS_KNOWN } from "../src/core/calls/models.ts";
import { referenceByline } from "../src/core/practice/items.ts";
import { MODEL_NAMES, bylineFromJson, bylineText, modelByline, modelName, noteByline } from "../src/shared/byline.ts";

import { textWriter } from "../src/shared/notes.ts";

const AT = "2026-12-02T10:30:00.000Z";

test("a model's text names the model as Settings > Models does, with the day", () => {
  assert.equal(bylineText(modelByline({ model: "claude-opus-5-5", at: AT }, null), "en-GB"), "Written by Opus 5.5 · 2 Dec 2026");
  assert.equal(bylineText(modelByline({ model: "gpt-6.1-terra", at: AT }, null), "en-GB"), "Written by GPT-6.1 Terra · 2 Dec 2026");
});

test("every model Settings lists has the same name here", () => {
  for (const m of [...CLAUDE_MODELS_KNOWN, ...CODEX_MODELS_KNOWN]) assert.equal(MODEL_NAMES[m.id], m.label, m.id);
  assert.equal(Object.keys(MODEL_NAMES).length, CLAUDE_MODELS_KNOWN.length + CODEX_MODELS_KNOWN.length, "no name for a model Settings does not list");
});

test("a model the app does not list keeps the id that was recorded, and is never given another name", () => {
  assert.equal(modelName("some-future-model"), "some-future-model");
  assert.equal(bylineText(modelByline({ model: "some-future-model", at: AT }, null), "en-GB"), "Written by some-future-model · 2 Dec 2026");
});

test("a text with no recorded writer says only the day it was kept, and with no day says nothing", () => {
  assert.equal(bylineText(modelByline(null, AT), "en-GB"), "Written on 2 Dec 2026");
  assert.equal(bylineText(modelByline(null, null), "en-GB"), null);
  assert.equal(bylineText(modelByline({}, null), "en-GB"), null);
  assert.equal(bylineText(modelByline({ model: "", at: AT }, null), "en-GB"), "Written on 2 Dec 2026", "an empty model is no record");
});

test("a tag that is missing or cannot be read counts as no record, never as a model", () => {
  assert.equal(bylineFromJson(null, null).by, "unknown");
  assert.equal(bylineFromJson("{not json", AT).by, "unknown");
  assert.equal(bylineFromJson("{}", null).by, "unknown");
  assert.deepEqual(bylineFromJson(JSON.stringify({ model: "claude-opus-5-5", effort: "high", at: AT }), null), { by: "model", model: "claude-opus-5-5", at: AT });
  assert.deepEqual(bylineFromJson(JSON.stringify({ model: "claude-opus-5-5" }), AT), { by: "model", model: "claude-opus-5-5", at: AT }, "the row's own time stands in for a tag with none");
});

test("a note's file says who wrote it: a model, or the user", () => {
  assert.equal(bylineText(noteByline({ by: "claude-sonnet-5-5", effort: "high", at: AT }), "en-GB"), "Written by Sonnet 5.5 · 2 Dec 2026");
  assert.equal(bylineText(noteByline({ by: "the user", at: AT }), "en-GB"), "Written by you · 2 Dec 2026");
});

test("a reference taken from the user's own file says so in the words the app already uses", () => {
  assert.equal(bylineText({ by: "source" }), "The reference is the source's own.");
});

test("a note written anew names its new writer; formulas added to it, or a word the user changed, do not", () => {
  const author = { by: "claude-opus-5-5", effort: "xhigh", at: AT };
  const later = "2026-12-22T10:30:00.000Z";
  const anew = { by: "claude-opus-5-6", effort: "xhigh", at: later, meaningChanged: true };
  const formulas = { by: "claude-haiku-5-5", effort: "low", at: "2026-12-23T10:30:00.000Z", meaningChanged: false };
  const byUser = { by: "the user", at: "2026-12-24T10:30:00.000Z", meaningChanged: true };
  assert.deepEqual(textWriter({ author, revised: [formulas, byUser] }), author);
  assert.deepEqual(textWriter({ author, revised: [anew, formulas, byUser] }), { by: "claude-opus-5-6", effort: "xhigh", at: later });
  assert.equal(bylineText(noteByline(textWriter({ author, revised: [anew] })), "en-GB"), "Written by Opus 5.6 · 22 Dec 2026");
});

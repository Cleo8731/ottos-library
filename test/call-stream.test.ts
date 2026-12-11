// A field of the model's answer streamed as it is written (the probing conversation shows its explanation word by word,
// RD-37): reading one string field out of JSON that is still arriving, and the call layer passing it on when asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import { runModelCall } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { partialStringField } from "../src/core/calls/partial-json.ts";
import { fakeQuery, resultOk, toolInputStream } from "./helpers/fake-query.ts";
import { tempStudy } from "./helpers/temp.ts";

test("a string field is read out of JSON that is still being written", () => {
  assert.equal(partialStringField('{"explanation":"Binary sea', "explanation"), "Binary sea");
  assert.equal(partialStringField('{"explanation":"Line one\\nLine \\"two\\" \\u00e9', "explanation"), 'Line one\nLine "two" é');
  assert.equal(partialStringField('{"explanation":"cut in an escape\\', "explanation"), "cut in an escape", "an escape that is not whole yet is left out");
  assert.equal(partialStringField('{"explanation":"cut in a unicode escape \\u00', "explanation"), "cut in a unicode escape ");
  assert.equal(partialStringField('{"citations":[{"explanation":"nested"}],"explanation":"outer"}', "explanation"), "outer", "only the outermost object's field counts");
  assert.equal(partialStringField('{"other":"explanation","explanation":"x"}', "explanation"), "x", "a value equal to the field's name is not the field");
  assert.equal(partialStringField('{"expl', "explanation"), null);
  assert.equal(partialStringField('{"explanation":', "explanation"), null);
  assert.equal(partialStringField('{"explanation":"done","next":{}}', "explanation"), "done");
});

test("a call streams one text field as the model writes it, and only when it asks to", async () => {
  const shape = defineShape({ name: "say_it", description: "Say it.", schema: z.object({ explanation: z.string(), n: z.number() }) });
  const input = { explanation: "Halving a range again and again.", n: 3 };
  const json = JSON.stringify(input);
  const pieces = [json.slice(0, 22), json.slice(22, 36), json.slice(36)];
  const query = fakeQuery(async (ctx) => {
    await ctx.callTool(input);
    return [...toolInputStream("mcp__ottos__say_it", pieces), resultOk()];
  });
  const s = tempStudy();
  try {
    const seen: string[] = [];
    const streamed = await runModelCall({ db: s.db, query, tempRoot: s.dir }, { job: "probe", system: "s", prompt: "p", shape, stream: { field: "explanation", onText: (t) => seen.push(t) } });
    assert.ok(streamed.ok);
    assert.equal(query.seen[0]?.options.includePartialMessages, true);
    assert.deepEqual(seen.at(-1), "Halving a range again and again.");
    assert.ok(seen.length >= 2 && seen.every((t, i) => i === 0 || t.length >= (seen[i - 1] as string).length), "the text only grows");
    const plain = await runModelCall({ db: s.db, query, tempRoot: s.dir }, { job: "probe", system: "s", prompt: "p", shape });
    assert.ok(plain.ok);
    assert.equal(query.seen[1]?.options.includePartialMessages, undefined, "partial messages are asked for only when a field is streamed");
  } finally {
    s.dispose();
  }
});


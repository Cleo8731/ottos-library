import { test } from "node:test";
import assert from "node:assert/strict";
import * as z from "zod/v4";
import { runModelCall } from "../src/core/calls/call.ts";
import { defineAppTool } from "../src/core/calls/app-tools.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { logError, logEvent } from "../src/core/events.ts";
import { problemsIn, problemsText } from "../src/core/problem-report.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { tempStudy } from "./helpers/temp.ts";

const shape = defineShape({
  name: "give_answer",
  description: "Give the sum.",
  schema: z.object({ sum: z.number().int().describe("2 + 3.") }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});

test("the report lists a refused answer with its reason and the rewrite's time, a tool's no, a failed call, a failure event and an error", async () => {
  const study = tempStudy();
  try {
    // Each reading of the clock is one minute later.
    let minute = 0;
    const clock = (): Date => new Date(Date.parse("2026-12-13T10:00:00Z") + 60_000 * minute++);
    const lookup = defineAppTool({ name: "look_up", description: "Looks a word up.", fields: { word: z.string() }, run: async () => ({ text: "no such word", isError: true }) });
    const rewritten = fakeQuery(async ({ callTool, callAppTool }) => {
      await callAppTool("look_up", { word: "heap" });
      await callTool({ sum: 6 });
      await callTool({ sum: 5 });
      return [resultOk()];
    });
    await runModelCall({ db: study.db, clock, query: rewritten, tempRoot: study.dir }, { job: "teacher", system: "Add.", prompt: "2 + 3", shape, tools: [lookup] });
    const refused = fakeQuery(async ({ callTool }) => {
      await callTool({ sum: 6 });
      await callTool({ sum: 7 });
      return [resultOk()];
    });
    await runModelCall({ db: study.db, clock, query: refused, tempRoot: study.dir }, { job: "teacher", system: "Add.", prompt: "2 + 3", shape });
    logEvent(study.db, "lesson_written", { lessonId: 1 }, clock);
    logEvent(study.db, "lesson_failed", { noteId: "n1", reason: "the usage limit" }, clock);
    logError(study.db, "handler otto:get-note", new Error("no such note"), clock);

    const text = problemsText(problemsIn(study.db));
    assert.match(text, /model call 1 \(teacher, .*\): the tool look_up told the model no\n {4}no such word\n {4}input: \{"word":"heap"\}/);
    assert.match(text, /model call 1 .*: answer 1 was refused, [\d.]+ min into the call \(9 characters\); the next answer came 1\.0 min later and was accepted\n {4}sum: must be 5, not 6/);
    assert.match(text, /model call 2 .*: answer 2 was refused, .*; no further answer came\n {4}sum: must be 5, not 7/);
    assert.match(text, /model call 2 .*: ended as "refused_shape" after [\d.]+ min and 2 answers/);
    assert.match(text, /lesson_failed\n {4}noteId: n1\n {4}reason: the usage limit/);
    assert.match(text, /error in handler otto:get-note: no such note\n {4}Error: no such note/);
    assert.doesNotMatch(text, /lesson_written/);

    const times = problemsIn(study.db).map((p) => p.at);
    assert.deepEqual(times, [...times].sort(), "oldest first");
    assert.equal(problemsText(problemsIn(study.db, "2027-01-01")), "Nothing went wrong in this time.");
  } finally {
    study.dispose();
  }
});

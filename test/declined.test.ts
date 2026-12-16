// A model that will not do a job (call outcome "declined"): how a Claude call learns of it, the sentence the pages show,
// and that nothing sends a declined request again by itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import * as z from "zod/v4";
import { noAnswerWords, runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { failureHoldsWriting } from "../src/core/practice/items.ts";
import { questionFailures } from "../src/core/review/plan.ts";
import { LessonService } from "../src/core/teach/lessons.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import type { LearnEvent } from "../src/shared/learn.ts";
import { assistantText, fakeQuery, resultError, resultOk } from "./helpers/fake-query.ts";
import { goodLesson, simpleLesson, writeFixtureNotes } from "./helpers/lesson-fixtures.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting.",
  schema: z.object({ greeting: z.string().min(1) }),
});
const request = { job: "teacher", system: "You answer briefly.", prompt: "Greet me.", shape } as const;

const NOW = new Date("2026-12-16T20:15:00Z");
const at = (study: TempStudy, fake: ReturnType<typeof fakeQuery>): CallDeps => ({ db: study.db, clock: () => NOW, query: fake, tempRoot: study.dir });
const savedOutcome = (study: TempStudy): unknown => study.db.prepare("SELECT outcome FROM model_calls ORDER BY id DESC LIMIT 1").get()?.["outcome"];
const asMessage = (m: unknown): SDKMessage => m as SDKMessage;

// Claude Code's own error when the safety check stops a call.
const POLICY_ERROR =
  "API Error: Claude Code is unable to respond to this request, which appears to violate our Usage Policy (https://www.anthropic.com/legal/aup). Please double press esc to edit your last message or start a new session for Claude Code to assist with a different task.";
const WHERE = "The same model will most likely decline it again. To go ahead, choose another model for Lesson writing in Settings > LLM, under Models by job.";

test("every Claude call offers the decline tool and says when it may be used", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(async ({ callTool }) => (await callTool({ greeting: "hi" }), [resultOk()]));
    const result = await runModelCall(at(study, fake), request);
    assert.ok(result.ok);
    const options = fake.seen[0]?.options;
    assert.equal(options?.allowedTools?.at(-1), "mcp__ottos__decline");
    assert.match(String(options?.systemPrompt), /call the decline tool instead/);
    assert.match(String(options?.systemPrompt), /Never decline because the task is hard, long or unclear/);
  } finally {
    study.dispose();
  }
});

test("a model that calls the decline tool ends the call as declined, with its reason in the sentence the pages show", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(async ({ callAppTool }) => {
      const reply = await callAppTool("decline", { why: "This asks how to make a dangerous toxin" });
      assert.equal(reply.isError, false);
      return [assistantText("I will not write this."), resultOk()];
    });
    const result = await runModelCall(at(study, fake), request);
    assert.ok(!result.ok);
    assert.equal(result.outcome, "declined");
    assert.deepEqual(result.declined, { by: "model", why: "This asks how to make a dangerous toxin", category: null });
    assert.equal(result.reason, `Opus 5.5 declined to do this: "This asks how to make a dangerous toxin." ${WHERE}`);
    assert.equal(savedOutcome(study), "declined");
    assert.equal(fake.seen.length, 1);
  } finally {
    study.dispose();
  }
});

test("a call Claude's safety check stops is declined, not an error, so no job starts it again by itself", async () => {
  const study = tempStudy();
  try {
    const stop = asMessage({ type: "system", subtype: "model_refusal_no_fallback", api_refusal_category: "bio", api_refusal_explanation: "The request touches on dangerous biology" });
    const fake = fakeQuery(async () => [stop, resultError(POLICY_ERROR)]);
    const result = await runModelCall(at(study, fake), request);
    assert.ok(!result.ok);
    assert.equal(result.outcome, "declined");
    assert.deepEqual(result.declined, { by: "check", why: "The request touches on dangerous biology", category: "bio" });
    assert.equal(result.reason, `Claude's safety check stopped Opus 5.5 while it answered (it flagged biology). It said: "The request touches on dangerous biology." ${WHERE}`);
    assert.equal(savedOutcome(study), "declined");

    // A Claude Code that sends the stop only as its error text comes to the same outcome, with no reason to show.
    const older = fakeQuery(async () => [resultError(POLICY_ERROR)]);
    const plain = await runModelCall(at(study, older), request);
    assert.ok(!plain.ok);
    assert.equal(plain.outcome, "declined");
    assert.equal(plain.reason, `Claude's safety check stopped Opus 5.5 while it answered. ${WHERE}`);
  } finally {
    study.dispose();
  }
});

test("an answer another model gave after the check stopped the first is kept, credited to the model that wrote it, and logged", async () => {
  const study = tempStudy();
  try {
    const fallback = asMessage({ type: "system", subtype: "model_refusal_fallback", direction: "retry", original_model: "claude-opus-5-5", fallback_model: "claude-sonnet-5-5", api_refusal_category: "cyber" });
    const fake = fakeQuery(async ({ callTool }) => {
      await callTool({ greeting: "hi" });
      return [fallback, resultOk({ "claude-sonnet-5-5": { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } })];
    });
    const result = await runModelCall(at(study, fake), request);
    assert.ok(result.ok);
    assert.equal(result.author.model, "claude-sonnet-5-5");
    const event = study.db.prepare("SELECT data FROM events WHERE kind = 'model_refusal_fallback'").get() as { data: string } | undefined;
    assert.deepEqual(JSON.parse(event?.data ?? "{}"), { job: "teacher", callId: result.callId, from: "claude-opus-5-5", to: "claude-sonnet-5-5", category: "cyber" });
  } finally {
    study.dispose();
  }
});

test("a model that writes text instead of answering is told apart from an answer the checks refused", async () => {
  const study = tempStudy();
  try {
    const silent = fakeQuery(async () => [assistantText("I would rather not."), resultOk()]);
    const result = await runModelCall(at(study, silent), request);
    assert.ok(!result.ok);
    assert.equal(result.outcome, "refused_shape");
    assert.equal(noAnswerWords(result), 'The model gave no answer and wrote instead: "I would rather not."');
    assert.equal(noAnswerWords({ outcome: "refused_shape", reason: "the output was refused twice: greeting: too short" }), null);
  } finally {
    study.dispose();
  }
});

test("a declined Review question or Practice item waits for Try again on later days; other failures wait only for the day", () => {
  const study = tempStudy();
  try {
    const add = study.db.prepare("INSERT INTO review_question_failures (note_id, study_day, failed_at, outcome, message) VALUES (?, ?, ?, ?, ?)");
    add.run("cd-01", "2026-12-10", "2026-12-10T10:00:00.000Z", "declined", "declined");
    add.run("cd-02", "2026-12-10", "2026-12-10T10:00:00.000Z", "timeout", "too long");
    add.run("cd-03", "2026-12-16", "2026-12-16T10:00:00.000Z", "timeout", "too long");
    assert.deepEqual([...questionFailures(study.db, "2026-12-16").keys()].sort(), ["cd-01", "cd-03"]);

    const failure = (studyDay: string, outcome: string) => ({ entryId: 1, studyDay, outcome, message: "" });
    assert.equal(failureHoldsWriting(failure("2026-12-10", "declined"), "2026-12-16"), true);
    assert.equal(failureHoldsWriting(failure("2026-12-10", "timeout"), "2026-12-16"), false);
    assert.equal(failureHoldsWriting(failure("2026-12-16", "timeout"), "2026-12-16"), true);
    assert.equal(failureHoldsWriting(undefined, "2026-12-16"), false);
  } finally {
    study.dispose();
  }
});

test("a lesson the model declined is not written ahead again; the user's own ask still tries it, and a lesson written clears it", async () => {
  const study = tempStudy();
  try {
    const store = await NoteStore.open(study.dir, study.db, () => NOW);
    await writeFixtureNotes(study.dir, store);
    // The first call declines; the next ones answer with these lessons in turn (cd-05's, then cd-01's).
    const answers: unknown[] = [goodLesson(), simpleLesson("cd-01")];
    let calls = 0;
    const fake = fakeQuery(async ({ callTool, callAppTool }) => {
      calls += 1;
      if (calls === 1) return (await callAppTool("decline", { why: "I will not teach this" }), [resultOk()]);
      await callTool(answers.shift() as Record<string, unknown>);
      return [resultOk()];
    });
    const events: LearnEvent[] = [];
    const service = new LessonService({ db: study.db, studyDir: study.dir, notes: store, clock: () => NOW, tempRoot: study.dir, query: fake, onEvent: (e) => events.push(e) });
    const statuses = (): string[] => service.list().entries.map((e) => `${e.id}:${e.status}`);
    const declines = (): unknown[] => study.db.prepare("SELECT note_id FROM lesson_declines").all().map((r) => r["note_id"]);

    await service.prepareAhead();
    assert.equal(fake.seen.length, 1);
    assert.deepEqual(declines(), ["cd-01"]);
    const failed = events.find((e) => e.kind === "failed");
    assert.equal(failed?.kind === "failed" ? failed.message : "", `Opus 5.5 declined to do this: "I will not teach this." ${WHERE}`);

    // The next run passes over it and writes the one after.
    await service.prepareAhead();
    assert.equal(fake.seen.length, 2);
    assert.deepEqual(statuses(), ["cd-01:none", "cd-05:written", "cd-09:none"]);
    await service.prepareAhead();
    assert.equal(fake.seen.length, 2, "nothing more is sent by itself");

    // Write lesson is the user's own ask, so it is sent; the lesson written takes the decline away.
    assert.deepEqual(await service.write("cd-01"), { ok: true });
    assert.equal(fake.seen.length, 3);
    assert.deepEqual(declines(), []);
  } finally {
    study.dispose();
  }
});

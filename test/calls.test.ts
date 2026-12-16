import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import * as z from "zod/v4";
import { runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { defineAppTool } from "../src/core/calls/app-tools.ts";
import { JOBS } from "../src/core/calls/jobs.ts";
import { authorTag } from "../src/core/calls/author.ts";
import { cleanEnv } from "../src/core/calls/env.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { checkSignIn } from "../src/core/calls/sign-in.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { apiRetry, assistantText, fakeQuery, rateLimitRejected, resultError, resultOk } from "./helpers/fake-query.ts";
import { tempStudy, tempStudyDir, type TempStudy } from "./helpers/temp.ts";

// A small shape: a greeting and a sum, where the sum must be right.
const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting and the sum.",
  schema: z.object({
    greeting: z.string().min(1).describe("A short greeting."),
    sum: z.number().int().describe("2 + 3."),
  }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});

const GOOD = { greeting: "hello", sum: 5 };
const request = { job: "teacher", system: "You answer briefly.", prompt: "Greet me and add 2 and 3.", shape } as const;

const NOW = new Date("2026-11-24T20:15:00Z");
const at = (study: TempStudy, fake: ReturnType<typeof fakeQuery>, extra: Partial<CallDeps> = {}): CallDeps => ({
  db: study.db,
  clock: () => NOW,
  query: fake,
  tempRoot: study.dir,
  ...extra,
});

interface Row {
  job: string;
  model: string;
  effort: string;
  started_at: string;
  ended_at: string;
  study_day: string;
  input: string;
  output: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  models_used: string;
  attempts: number;
  outcome: string;
  error: string | null;
  tries: string;
  tool_problems: string;
}
const rows = (study: TempStudy) => study.db.prepare("SELECT * FROM model_calls ORDER BY id").all() as unknown as Row[];

test("a good answer is returned, tagged with its writer, and logged in full", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(async ({ callTool }) => {
      const reply = await callTool(GOOD);
      assert.equal(reply.isError, false);
      return [assistantText("done"), resultOk({ "claude-opus-5-5": { inputTokens: 120, outputTokens: 30, cacheReadInputTokens: 400, cacheCreationInputTokens: 50 } })];
    });
    const result = await runModelCall(at(study, fake), request);

    assert.ok(result.ok);
    assert.deepEqual(result.value, GOOD);
    assert.deepEqual(result.author, { model: "claude-opus-5-5", effort: "high", at: NOW.toISOString() });

    const [row] = rows(study);
    assert.ok(row);
    assert.equal(row.job, "teacher");
    assert.equal(row.model, "claude-opus-5-5");
    assert.equal(row.effort, "high");
    assert.equal(row.started_at, NOW.toISOString());
    assert.equal(row.ended_at, NOW.toISOString());
    assert.equal(row.study_day, studyDayOf(NOW));
    assert.equal(row.outcome, "ok");
    assert.equal(row.attempts, 1);
    assert.equal(row.error, null);
    assert.deepEqual(JSON.parse(row.output ?? ""), GOOD);
    const input = JSON.parse(row.input) as { system: string; prompt: string };
    assert.match(input.system, /You answer briefly\./);
    assert.match(input.system, /give_answer/);
    assert.equal(input.prompt, request.prompt);
    assert.deepEqual([row.input_tokens, row.output_tokens, row.cache_read_tokens, row.cache_write_tokens], [120, 30, 400, 50]);
    assert.equal(row.models_used, "claude-opus-5-5");
    assert.equal(result.callId, 1);
  } finally {
    study.dispose();
  }
});

test("the call runs in the app's own clean setup, on its job's model and effort", async () => {
  const study = tempStudy();
  try {
    let folderDuringCall = "";
    const fake = fakeQuery(async ({ callTool, options }) => {
      folderDuringCall = options.cwd ?? "";
      assert.ok(existsSync(folderDuringCall));
      await callTool(GOOD);
      return [resultOk()];
    });
    await runModelCall(at(study, fake), { ...request, job: "course_planner" });

    const options = fake.seen[0]?.options;
    assert.ok(options);
    assert.equal(options.model, "claude-fable-5-2");
    assert.equal(options.effort, "high");
    assert.deepEqual(options.settingSources, []);
    assert.deepEqual(options.tools, []);
    assert.equal(options.strictMcpConfig, true);
    assert.equal(options.persistSession, false);
    assert.deepEqual(options.allowedTools, ["mcp__ottos__give_answer", "mcp__ottos__decline"]);
    assert.ok(folderDuringCall.startsWith(study.dir), "the working folder is under the temp root");
    assert.equal(existsSync(folderDuringCall), false, "the working folder is removed after the call");
    assert.equal(fake.closed, 1);
  } finally {
    study.dispose();
  }
});

test("the job table gives each job its model and effort", () => {
  assert.deepEqual([JOBS.course_planner.model, JOBS.course_planner.effort], ["claude-fable-5-2", "high"]);
  for (const job of ["teacher", "note_writer"] as const) assert.deepEqual([JOBS[job].model, JOBS[job].effort], ["claude-opus-5-5", "high"]);
  assert.deepEqual(JOBS.research_subagent, { model: "claude-sonnet-5-5", effort: "high" });
  assert.equal(authorTag(JOBS.research_subagent, () => NOW).model, "claude-sonnet-5-5");
});

test("a bad shape goes back for one rewrite, and the rewrite is accepted", async () => {
  const study = tempStudy();
  try {
    let firstReply = "";
    const fake = fakeQuery(async ({ callTool }) => {
      const first = await callTool({ greeting: "hello" }); // the sum is missing
      assert.equal(first.isError, true);
      firstReply = first.text;
      const second = await callTool(GOOD);
      assert.equal(second.isError, false);
      return [resultOk()];
    });
    // A clock that moves a minute at each reading, so each answer has a time of its own.
    let minute = 0;
    const result = await runModelCall(at(study, fake, { clock: () => new Date(NOW.getTime() + 60_000 * minute++) }), request);

    assert.ok(result.ok);
    assert.deepEqual(result.value, GOOD);
    assert.match(firstReply, /Refused/);
    assert.match(firstReply, /sum/);
    const [row] = rows(study);
    assert.equal(row?.outcome, "ok");
    assert.equal(row?.attempts, 2);
    // The log keeps why the first answer was refused, the refused answer itself, and when each answer came.
    const tries = JSON.parse(row?.tries ?? "") as { at: string; chars: number; problems: string[]; answer?: string }[];
    assert.equal(tries.length, 2);
    assert.match(tries[0]?.problems.join(" ") ?? "", /sum/);
    assert.deepEqual(JSON.parse(tries[0]?.answer ?? ""), { greeting: "hello" });
    assert.deepEqual(tries[1]?.problems, []);
    assert.equal(tries[1]?.answer, undefined, "the accepted answer is the call's output, not kept twice");
    assert.equal(tries[1]?.chars, JSON.stringify(GOOD).length);
    assert.ok((row?.started_at ?? "") < (tries[0]?.at ?? "") && (tries[0]?.at ?? "") < (tries[1]?.at ?? "") && (tries[1]?.at ?? "") < (row?.ended_at ?? ""));
  } finally {
    study.dispose();
  }
});

test("a rule the schema cannot say (extraChecks) also sends the answer back", async () => {
  const study = tempStudy();
  try {
    let reply = "";
    const fake = fakeQuery(async ({ callTool }) => {
      reply = (await callTool({ greeting: "hello", sum: 6 })).text;
      await callTool(GOOD);
      return [resultOk()];
    });
    const result = await runModelCall(at(study, fake), request);
    assert.ok(result.ok);
    assert.match(reply, /sum: must be 5, not 6/);
  } finally {
    study.dispose();
  }
});

test("a second bad shape is a refusal: nothing is returned and the log says why", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(async ({ callTool }) => {
      await callTool({ greeting: "hello", sum: 6 });
      const second = await callTool({ greeting: "hi", sum: 7 });
      assert.equal(second.isError, false, "the second refusal ends the turn instead of asking again");
      // A third call, if the model made one, is not counted.
      await callTool(GOOD);
      return [resultOk()];
    });
    const result = await runModelCall(at(study, fake), request);

    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.outcome, "refused_shape");
    assert.match(result.reason, /refused twice/);
    const [row] = rows(study);
    assert.equal(row?.outcome, "refused_shape");
    assert.equal(row?.attempts, 2);
    assert.match(row?.error ?? "", /sum: must be 5, not 7/);
    assert.deepEqual(JSON.parse(row?.output ?? ""), { greeting: "hi", sum: 7 }, "the last input the model gave is kept");
    const tries = JSON.parse(row?.tries ?? "") as { problems: string[]; answer?: string }[];
    assert.deepEqual(tries.map((t) => t.problems), [["sum: must be 5, not 6"], ["sum: must be 5, not 7"]], "each answer's own problems are kept");
    assert.deepEqual(JSON.parse(tries[0]?.answer ?? ""), { greeting: "hello", sum: 6 });
  } finally {
    study.dispose();
  }
});

test("a model that never calls the tool is a refusal, and its text is logged", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(async () => [assistantText("Hello! The sum is five."), resultOk()]);
    const result = await runModelCall(at(study, fake), request);
    assert.equal(result.ok, false);
    const [row] = rows(study);
    assert.equal(row?.outcome, "refused_shape");
    assert.equal(row?.attempts, 0);
    assert.equal(row?.output, "Hello! The sum is five.");
    assert.match(row?.error ?? "", /did not give its answer through the give_answer tool/);
  } finally {
    study.dispose();
  }
});

test("signed out is named from the SDK's error kind", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(async () => [assistantText("Not logged in", "authentication_failed"), resultError("Not logged in · Please run /login")]);
    const result = await runModelCall(at(study, fake), request);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.outcome, "signed_out");
    assert.equal(result.outage?.why, "signed_out");
    assert.match(describeOutage(result.outage!), /signed out/);
    // The sentence points to the button, not to a terminal (the installed app has no `claude` on the PATH).
    assert.equal(describeOutage(result.outage!), "Claude is signed out. Press Sign in to Claude on Home (or in Settings > LLM), then try again.");
    assert.equal(rows(study)[0]?.outcome, "signed_out");
  } finally {
    study.dispose();
  }
});

test("the plan's usage limit is named, with its reset time when the SDK gives one", async () => {
  const study = tempStudy();
  try {
    const resetsAt = Math.floor(new Date("2026-11-24T23:00:00Z").getTime() / 1000);
    const fake = fakeQuery(async () => [rateLimitRejected(resetsAt), assistantText("limit", "rate_limit"), resultError("usage limit reached")]);
    const result = await runModelCall(at(study, fake), request);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.outcome, "usage_limit");
    assert.equal(result.outage?.resetsAt, "2026-11-24T23:00:00.000Z");
    assert.match(describeOutage(result.outage!), /usage limit/);

    // Without a reset time the screen says it is not known.
    const noTime = await runModelCall(at(study, fakeQuery(async () => [rateLimitRejected(), assistantText("limit", "rate_limit"), resultError("usage limit reached")])), request);
    assert.equal(noTime.ok, false);
    if (noTime.ok) return;
    assert.equal(noTime.outage?.resetsAt, undefined);
    assert.match(describeOutage(noTime.outage!), /does not know when/);
  } finally {
    study.dispose();
  }
});

test("an account problem, and Claude being unreachable, are named", async () => {
  const study = tempStudy();
  try {
    const account = await runModelCall(at(study, fakeQuery(async () => [assistantText("x", "billing_error"), resultError("billing")])), request);
    assert.equal(account.ok ? "ok" : account.outcome, "account_problem");

    const retried = await runModelCall(at(study, fakeQuery(async () => [apiRetry(), assistantText("x", "overloaded"), resultError("overloaded")])), request);
    assert.equal(retried.ok ? "ok" : retried.outcome, "unreachable");

    const ended = await runModelCall(at(study, fakeQuery(async () => [])), request); // the process ended with no result
    assert.equal(ended.ok ? "ok" : ended.outcome, "unreachable");

    assert.deepEqual(
      rows(study).map((r) => r.outcome),
      ["account_problem", "unreachable", "unreachable"],
    );
  } finally {
    study.dispose();
  }
});

test("any other failure is logged as an error with the SDK's text", async () => {
  const study = tempStudy();
  try {
    const result = await runModelCall(at(study, fakeQuery(async () => [resultError("something odd happened")])), request);
    assert.equal(result.ok, false);
    const [row] = rows(study);
    assert.equal(row?.outcome, "error");
    assert.equal(row?.error, "something odd happened");
  } finally {
    study.dispose();
  }
});

test("a call that runs too long is stopped and logged as a timeout", async () => {
  const study = tempStudy();
  try {
    const fake = fakeQuery(
      ({ options }) =>
        new Promise((_, reject) => {
          options.abortController?.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const result = await runModelCall(at(study, fake, { timeoutMs: 30 }), request);
    assert.equal(result.ok ? "ok" : result.outcome, "timeout");
    assert.equal(rows(study)[0]?.outcome, "timeout");
  } finally {
    study.dispose();
  }
});

test("every call is a row, in order, whatever its outcome", async () => {
  const study = tempStudy();
  try {
    await runModelCall(at(study, fakeQuery(async ({ callTool }) => (await callTool(GOOD), [resultOk()]))), request);
    await runModelCall(at(study, fakeQuery(async () => [resultError("nope")])), { ...request, job: "note_writer" });
    assert.deepEqual(
      rows(study).map((r) => [r.job, r.outcome]),
      [
        ["teacher", "ok"],
        ["note_writer", "error"],
      ],
    );
  } finally {
    study.dispose();
  }
});

test("the model process gets this computer's environment without its Claude variables, keeping the login folder", () => {
  const env = cleanEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDECODE: "1", CLAUDE_CODE_OAUTH_TOKEN: "t", CLAUDE_CONFIG_DIR: "c" });
  assert.equal(env["PATH"], "p");
  assert.equal(env["CLAUDE_CONFIG_DIR"], "c");
  for (const name of ["ANTHROPIC_API_KEY", "CLAUDECODE", "CLAUDE_CODE_OAUTH_TOKEN"]) assert.equal(env[name], undefined);
});

test("the sign-in check accepts a claude.ai login and says why not otherwise", async () => {
  const says = (out: string) => async () => ({ stdout: out });
  assert.deepEqual(await checkSignIn(says('{"loggedIn":true,"authMethod":"claude.ai"}'), "claude"), { signedIn: true });
  const out = await checkSignIn(says('{"loggedIn":false}'), "claude");
  assert.equal(out.signedIn, false);
  assert.equal(out.signedIn ? "" : out.reason, "Claude isn't signed in.");
  assert.doesNotMatch(out.signedIn ? "" : out.reason, /terminal|claude auth login/);
  const other = await checkSignIn(says('{"loggedIn":true,"authMethod":"api_key"}'), "claude");
  assert.equal(other.signedIn, false);
  const broken = await checkSignIn(async () => Promise.reject(new Error("no such program")), "claude");
  assert.equal(broken.signedIn, false);
});

test("the temp study helper removes its folder", () => {
  const { dir, remove } = tempStudyDir();
  assert.ok(existsSync(dir));
  remove();
  assert.equal(existsSync(dir), false);
});

test("an input that breaks the schema's own limits still reaches our check, so it is counted and logged", async () => {
  const study = tempStudy();
  try {
    let reply = "";
    const fake = fakeQuery(async ({ callTool }) => {
      reply = (await callTool({ greeting: "", sum: "five" })).text; // too short, and the wrong type
      await callTool(GOOD);
      return [resultOk()];
    });
    const result = await runModelCall(at(study, fake), request);
    assert.ok(result.ok);
    assert.match(reply, /^Refused/);
    assert.match(reply, /greeting/);
    assert.match(reply, /sum/);
    assert.equal(rows(study)[0]?.attempts, 2);
  } finally {
    study.dispose();
  }
});

test("a call may add web search and the app's own tools, and nothing else", async () => {
  const study = tempStudy();
  try {
    const looked: string[] = [];
    const lookup = defineAppTool({
      name: "look_up",
      description: "Looks a word up.",
      fields: { word: z.string() },
      run: async ({ word }) => {
        looked.push(word);
        return word === "bad" ? { text: "no such word", isError: true } : { text: `the meaning of ${word}` };
      },
    });
    const fake = fakeQuery(async ({ callTool, callAppTool }) => {
      const good = await callAppTool("look_up", { word: "heap" });
      assert.deepEqual(good, { text: "the meaning of heap", isError: false });
      const bad = await callAppTool("look_up", { word: "bad" });
      assert.equal(bad.isError, true);
      await callTool(GOOD);
      return [resultOk()];
    });
    const result = await runModelCall(at(study, fake), { ...request, webSearch: true, tools: [lookup] });
    assert.ok(result.ok);
    assert.deepEqual(looked, ["heap", "bad"]);
    // The tool call that was told no is in the log; the one that worked is not.
    assert.deepEqual(JSON.parse(rows(study)[0]?.tool_problems ?? ""), [{ at: "2026-11-24T20:15:00.000Z", tool: "look_up", input: { word: "bad" }, message: "no such word" }]);

    const options = fake.seen[0]?.options;
    assert.deepEqual(options?.tools, ["WebSearch"]);
    assert.deepEqual(options?.allowedTools, ["mcp__ottos__give_answer", "mcp__ottos__look_up", "WebSearch", "mcp__ottos__decline"]);
    assert.deepEqual(options?.settingSources, []);
    assert.equal(options?.strictMcpConfig, true);

    // Without the request's say-so there is no web search and no extra tool.
    const plain = fakeQuery(async ({ callTool }) => (await callTool(GOOD), [resultOk()]));
    await runModelCall(at(study, plain), request);
    assert.deepEqual(plain.seen[0]?.options.tools, []);
    assert.deepEqual(plain.seen[0]?.options.allowedTools, ["mcp__ottos__give_answer", "mcp__ottos__decline"]);
  } finally {
    study.dispose();
  }
});

test("a tool that throws tells the model, and the call goes on", async () => {
  const study = tempStudy();
  try {
    const broken = defineAppTool({
      name: "broken",
      description: "Always fails.",
      fields: {},
      run: async () => {
        throw new Error("disk is full");
      },
    });
    const fake = fakeQuery(async ({ callTool, callAppTool }) => {
      const reply = await callAppTool("broken", {});
      assert.equal(reply.isError, true);
      assert.match(reply.text, /disk is full/);
      await callTool(GOOD);
      return [resultOk()];
    });
    const result = await runModelCall(at(study, fake), { ...request, tools: [broken] });
    assert.ok(result.ok);
    const problems = JSON.parse(rows(study)[0]?.tool_problems ?? "") as { tool: string; message: string }[];
    assert.equal(problems.length, 1);
    assert.equal(problems[0]?.tool, "broken");
    assert.match(problems[0]?.message ?? "", /the tool failed: disk is full/);
  } finally {
    study.dispose();
  }
});

test("a job's own time limit is used, and the call counts the tools the model used", async () => {
  const study = tempStudy();
  try {
    // A fake that reports a WebSearch use among its messages.
    const fake = fakeQuery(async ({ callTool }) => {
      await callTool(GOOD);
      return [
        { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", name: "WebSearch", id: "t1", input: {} }] } } as never,
        resultOk(),
      ];
    });
    const result = await runModelCall(at(study, fake), { ...request, job: "note_writer" });
    assert.ok(result.ok);
    assert.equal(result.toolUses["WebSearch"], 1);
    assert.ok((JOBS.note_writer as { timeoutMs?: number }).timeoutMs !== undefined, "the note writer has its own limit");
  } finally {
    study.dispose();
  }
});

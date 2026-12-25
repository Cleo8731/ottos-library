// The three providers: the default provider and each job's stand-in model on it, a call to Gemini through a stand-in for the
// Antigravity command-line tool, and the usage readings of ChatGPT's and Gemini's plans. No test starts Codex or Antigravity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as z from "zod/v4";
import { runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { agyArgs, agyInput, agySettings, type GeminiBackend, type GeminiEvent } from "../src/core/calls/gemini-backend.ts";
import { readGeminiTurn, toolNameOf } from "../src/core/calls/gemini-call.ts";
import { defaultSetting, JOBS, limitOf, SETTINGS_JOBS } from "../src/core/calls/jobs.ts";
import { agySlug, CODEX_MODELS_KNOWN, effortOn, GEMINI_MODELS_KNOWN, latestModel, parseAgyModels, providerOf } from "../src/core/calls/models.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { FRESH_MS, PlanUsage } from "../src/core/calls/plan-usage.ts";
import { defaultProvider, resetSetting, resolveSetting, saveSetting, setDefaultProvider, SettingRefused, settingsView } from "../src/core/calls/settings.ts";
import { windowsFromAgy, windowsFromCodex } from "../src/core/calls/tool-usage.ts";
import type { ToolTurnInput } from "../src/core/calls/tool-call.ts";
import type { ToolStatus } from "../src/core/calls/tool-process.ts";
import { usageState } from "../src/core/calls/usage-view.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

test("a model's id tells its provider, and Antigravity's list is read into models with their efforts", () => {
  assert.equal(providerOf("claude-opus-5-5"), "claude");
  assert.equal(providerOf("gemini-4-neon"), "gemini");
  assert.equal(providerOf("gpt-6.2-sol"), "codex");
  // As `agy models` printed it on 2026-12-10 (a free plan: Hydrogen only), with another maker's model that is left out.
  const text = "Fetching available models...\ngemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)\ngemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)\ngemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\ngemini-pro-orchestrator\tOrchestrator (Carbon)\n";
  assert.deepEqual(parseAgyModels(text), [{ id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "gemini", efforts: ["low", "medium", "high", "xhigh"] }]);
  assert.deepEqual(parseAgyModels("authentication required"), []);
  assert.equal(agySlug("gemini-4-neon", "high"), "gemini-4-neon-high");
});

test("each of Claude's models has a stand-in on the other providers: the newest of its family, at the nearest effort", () => {
  assert.equal(latestModel(CODEX_MODELS_KNOWN, "astra")?.id, "gpt-6.2-astra");
  assert.equal(latestModel(CODEX_MODELS_KNOWN, "sol")?.id, "gpt-6.2-sol");
  assert.equal(latestModel(CODEX_MODELS_KNOWN, "terra")?.id, "gpt-6.1-terra");
  assert.equal(latestModel(CODEX_MODELS_KNOWN, "nova"), undefined);
  // The job table's own defaults are all Claude's, which the stand-ins rest on.
  for (const job of Object.keys(JOBS) as (keyof typeof JOBS)[]) assert.equal(providerOf(JOBS[job].model), "claude", job);
  // Fable -> Astra / Neon; Opus -> Sol / Neon; Sonnet -> Terra / Hydrogen; Haiku -> Terra / Hydrogen (the user, 2026-12-10).
  const on = (job: keyof typeof JOBS) => [defaultSetting(job).model, defaultSetting(job, "codex").model, defaultSetting(job, "gemini").model];
  assert.deepEqual(on("timetable_reader"), ["claude-fable-5-2", "gpt-6.2-astra", "gemini-4-neon"]);
  // Course and Practice planning, and file sorting, run on Opus with Claude, and elsewhere on the family that stands in for Fable.
  for (const job of ["course_planner", "practice_planner", "file_sorter"] as const) assert.deepEqual(on(job), ["claude-opus-5-5", "gpt-6.2-astra", "gemini-4-neon"]);
  assert.deepEqual(on("teacher"), ["claude-opus-5-5", "gpt-6.2-sol", "gemini-4-neon"]);
  assert.deepEqual(on("pdf_reader"), ["claude-sonnet-5-5", "gpt-6.1-terra", "gemini-4-hydrogen"]);
  assert.deepEqual(on("goal_scope"), ["claude-haiku-5-5", "gpt-6.1-terra", "gemini-4-hydrogen"]);
  // The effort and the time limit are the job's own.
  assert.deepEqual(defaultSetting("course_planner", "gemini"), { model: "gemini-4-neon", effort: "high", timeoutMs: 10_800_000 });
  assert.deepEqual(defaultSetting("goal_scope", "codex"), { model: "gpt-6.1-terra", effort: "high" });
  // A level the stand-in does not offer becomes the highest one below it.
  const neon = GEMINI_MODELS_KNOWN.find((m) => m.id === "gemini-4-neon");
  assert.ok(neon !== undefined);
  assert.equal(effortOn(neon, "max"), "xhigh");
  assert.equal(effortOn(neon, "medium"), "medium");
});

test("the default provider moves every job; a job set to one of its models keeps the choice, and any other choice goes", () => {
  const study = tempStudy();
  try {
    assert.equal(defaultProvider(study.db), "claude");
    saveSetting(study.db, "teacher", "gpt-6-luna", "low");
    saveSetting(study.db, "note_writer", "claude-sonnet-5-5", "low");
    saveSetting(study.db, "probe", "gpt-6.2-sol", "high");
    setDefaultProvider(study.db, "codex");
    assert.equal(defaultProvider(study.db), "codex");
    // Every job without a choice runs on ChatGPT's model for it.
    assert.deepEqual(resolveSetting(study.db, "course_planner"), { model: "gpt-6.2-astra", effort: "high", provider: "codex", timeoutMs: 10_800_000 });
    // A choice of one of ChatGPT's models is kept; a choice of Claude's model moves with the rest.
    assert.equal(resolveSetting(study.db, "teacher").model, "gpt-6-luna");
    assert.equal(resolveSetting(study.db, "note_writer").model, "gpt-6.2-sol");
    // A kept choice that is now the default is no choice any more.
    assert.deepEqual(study.db.prepare("SELECT job FROM model_settings ORDER BY job").all().map((r) => r["job"]), ["teacher"]);
    for (const job of settingsView(study.db)) assert.equal(providerOf(job.model), "codex", job.job);
    assert.deepEqual(settingsView(study.db).filter((j) => j.model !== j.defaultModel || j.effort !== j.defaultEffort).map((j) => j.job), ["teacher"]);
    // "Default" on a job is the provider's model for it, and choosing that model again is no choice.
    saveSetting(study.db, "teacher", "gpt-6.2-sol", "high");
    assert.equal(study.db.prepare("SELECT COUNT(*) AS n FROM model_settings").get()?.["n"], 0);

    // A real limit of the chosen model for a job is said with that job: only Claude shows a conversation's reply as it is written.
    assert.deepEqual(settingsView(study.db).filter((j) => j.limit !== null).map((j) => [j.job, j.limit?.tag]), [["probe", "Replies arrive whole"]]);
    assert.match(limitOf("probe", "codex")?.about ?? "", /^ChatGPT's models give each reply whole/);
    saveSetting(study.db, "probe", "claude-opus-5-5", "high");
    assert.ok(settingsView(study.db).every((j) => j.limit === null), "a limit goes with the job's own model, not with the default provider");
    resetSetting(study.db, "probe");

    setDefaultProvider(study.db, "gemini");
    for (const job of SETTINGS_JOBS) assert.equal(resolveSetting(study.db, job).provider, "gemini", job);
    assert.match(settingsView(study.db).find((j) => j.job === "probe")?.limit?.about ?? "", /^Gemini's models give each reply whole/);
    setDefaultProvider(study.db, "claude");
    assert.equal(resolveSetting(study.db, "pdf_reader").model, "claude-sonnet-5-5");
    assert.throws(() => setDefaultProvider(study.db, "mistral"), SettingRefused);
  } finally {
    study.dispose();
  }
});

// ---- A call to Gemini ----------------------------------------------------------------------

const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting and the sum.",
  schema: z.object({ greeting: z.string().min(1).max(40).describe("A short greeting."), sum: z.number().int().describe("2 + 3.") }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});
const request = { job: "note_writer", system: "You answer briefly.", prompt: "Greet me and add 2 and 3.", shape } as const;
const NOW = new Date("2026-12-10T20:15:00Z");

const result = (fields: Record<string, unknown>): GeminiEvent => ({
  event: "result",
  result: { conversation_id: "11111111-2222-4333-8444-555555555555", status: "SUCCESS", response: "", duration_seconds: 4.5, num_turns: 1, usage: { input_tokens: 10400, output_tokens: 600, thinking_tokens: 500, cache_read_tokens: 8100, total_tokens: 11000 }, ...fields },
});
const toolStep = (name: string, parameters: Record<string, unknown> = {}): GeminiEvent => ({ event: "step_update", step_update: { step_index: 4, state: "DONE", step_type: "tool", tool_name: name, tool_info: { name, parameters, output: "" } } });

interface FakeGemini extends GeminiBackend {
  seen: ToolTurnInput[];
  forgotten: string[];
  /** What the call's working folder held when the turn started: its settings and its tool server file. */
  files: { settings: boolean; mcp: string | null }[];
}

/** A stand-in for the Antigravity tool: each turn gives the events of `turns`, in order. */
function fakeGemini(turns: GeminiEvent[][], status: ToolStatus = { ok: true }): FakeGemini {
  let n = 0;
  const fake: FakeGemini = {
    seen: [],
    forgotten: [],
    files: [],
    status: async () => status,
    models: async () => [...GEMINI_MODELS_KNOWN],
    usage: async () => "",
    run(inv) {
      fake.seen.push(inv);
      const mcp = join(inv.cwd, ".agents", "mcp_config.json");
      fake.files.push({ settings: existsSync(join(inv.cwd, "run-settings.json")), mcp: existsSync(mcp) ? readFileSync(mcp, "utf8") : null });
      const events = turns[n++] ?? [];
      return (async function* () {
        yield* events;
      })();
    },
    forget: async (id) => void fake.forgotten.push(id),
  };
  return fake;
}

function onGemini(study: TempStudy, fake: FakeGemini): CallDeps {
  setDefaultProvider(study.db, "gemini");
  return { db: study.db, clock: () => NOW, gemini: fake, tempRoot: study.dir };
}

test("a job on Gemini runs through the tool with its model and effort; the answer, the usage and the provider are logged, and the saved conversation is deleted", async () => {
  const study = tempStudy();
  try {
    const fake = fakeGemini([[toolStep("read_url"), toolStep("mcp_ottos_save_page"), toolStep("call_mcp_tool", { ServerName: "ottos", ToolName: "search_sources" }), result({ structured_output: { greeting: "hello", sum: 5 }, response: '{"greeting":"hello","sum":5}\n' })]]);
    const out = await runModelCall(onGemini(study, fake), request);
    assert.ok(out.ok);
    assert.deepEqual(out.value, { greeting: "hello", sum: 5 });
    assert.deepEqual(out.author, { model: "gemini-4-neon", effort: "high", at: NOW.toISOString() });
    assert.deepEqual(out.toolUses, { WebSearch: 1, mcp__ottos__save_page: 1, mcp__ottos__search_sources: 1 });
    const seen = fake.seen[0];
    assert.equal(seen?.model, "gemini-4-neon");
    assert.equal(seen?.effort, "high");
    // The standing instructions and the request go in as one message.
    assert.match(seen?.prompt ?? "", /^You answer briefly\./);
    assert.match(seen?.prompt ?? "", /read no file but the pictures this request or a tool's reply names\. Do not search the web and do not open web pages\./);
    assert.match(seen?.prompt ?? "", /Greet me and add 2 and 3\.$/);
    assert.deepEqual(fake.forgotten, ["11111111-2222-4333-8444-555555555555"]);
    const row = study.db.prepare("SELECT * FROM model_calls").get() as Record<string, unknown>;
    assert.deepEqual([row["job"], row["model"], row["effort"], row["provider"], row["outcome"], row["attempts"]], ["note_writer", "gemini-4-neon", "high", "gemini", "ok", 1]);
    assert.deepEqual([row["input_tokens"], row["output_tokens"], row["cache_read_tokens"]], [10400, 600, 8100]);
    assert.ok(!existsSync(seen?.cwd ?? ""), "the call's working folder is removed");
  } finally {
    study.dispose();
  }
});

test("a refused answer goes back to Gemini once, and a failure is told in the tool's words as the same outages as Claude's", async () => {
  const study = tempStudy();
  try {
    const twice = fakeGemini([[result({ structured_output: { greeting: "hi", sum: 6 } })], [result({ response: '```json\n{"greeting":"hi","sum":5}\n```' })]]);
    const out = await runModelCall(onGemini(study, twice), request);
    assert.ok(out.ok, "the second answer, given as text in a fence, is read");
    assert.equal(twice.seen.length, 2);
    assert.match(twice.seen[1]?.prompt ?? "", /the app refused the answer[\s\S]*sum: must be 5, not 6/);

    const limited = await runModelCall(onGemini(study, fakeGemini([[result({ status: "ERROR", error: { message: "RESOURCE_EXHAUSTED: quota exceeded for this model" } })]])), request);
    assert.ok(!limited.ok);
    assert.equal(limited.outcome, "usage_limit");
    assert.match(describeOutage(limited.outage as NonNullable<typeof limited.outage>), /your Google plan's usage limit for Gemini/);

    const missing = await runModelCall(onGemini(study, fakeGemini([], { ok: false, notInstalled: true, detail: "Antigravity is not installed" })), request);
    assert.ok(!missing.ok);
    assert.equal(missing.outcome, "signed_out");
    assert.match(describeOutage(missing.outage as NonNullable<typeof missing.outage>), /Antigravity is not installed on this computer.*choose another model for this job in Settings/);
    const signedOut = await runModelCall(onGemini(study, fakeGemini([], { ok: false, notInstalled: false, detail: "authentication required" })), request);
    assert.match(describeOutage((signedOut as { outage: NonNullable<typeof limited.outage> }).outage), /Antigravity is not signed in with your Google account.*`agy login`/);
  } finally {
    study.dispose();
  }
});

test("the run's command line and settings: the prompt on standard input, the answer's schema, and only what the request needs allowed", () => {
  const inv = { model: "gemini-4-hydrogen", effort: "medium", images: [] as string[], toolPictureFiles: false, webSearch: false, cwd: "C:/t/call" };
  const args = agyArgs(inv, "C:/t/call/answer-schema.json", "C:/t/call/run-settings.json");
  assert.deepEqual(args.slice(0, 4), ["--input-format", "stream-json", "--output-format", "stream-json"]);
  assert.equal(args[args.indexOf("--model") + 1], "gemini-4-hydrogen-medium");
  assert.equal(args[args.indexOf("--json-schema") + 1], "C:/t/call/answer-schema.json");
  assert.equal(args[args.indexOf("--settings") + 1], "C:/t/call/run-settings.json");
  assert.ok(args.includes("--disable-slash-commands") && args.includes("--sandbox"));
  assert.ok(!args.some((a) => a === "-p" || a === "--print" || a === "--dangerously-skip-permissions"));
  assert.deepEqual(JSON.parse(agyInput('say "hi"\nplease')), { event: "user", message: { content: 'say "hi"\nplease' } });
  assert.ok(agyInput("x").endsWith("\n"));
  // With no tools, no pictures and no web search, nothing is allowed.
  assert.deepEqual(agySettings(inv), { permissions: { allow: [], deny: ["command(*)", "write_file(*)", "download_url(*)", "execute_url(*)", "read_file(*)", "read_url(*)"] }, trustedWorkspaces: ["C:/t/call"] });
  // The app's tools, pictures to open and web search each allow one thing; commands and file writes are always refused.
  const open = agySettings({ ...inv, images: ["C:/t/call/page-1.png"], webSearch: true, mcpUrl: "http://127.0.0.1:5/abc/mcp" }) as { permissions: { allow: string[]; deny: string[] } };
  assert.deepEqual(open.permissions.allow, ["mcp(ottos/*)", "read_file(*)", "read_url(*)"]);
  assert.deepEqual(open.permissions.deny, ["command(*)", "write_file(*)", "download_url(*)", "execute_url(*)"]);
  // A call whose tools write their replies' pictures into its folder may read that folder, and no other file.
  const tools = agySettings({ ...inv, cwd: "C:\\t\\call", toolPictureFiles: true, mcpUrl: "http://127.0.0.1:5/abc/mcp" }) as { permissions: { allow: string[]; deny: string[] } };
  assert.deepEqual(tools.permissions.allow, ["mcp(ottos/*)", "read_file(C:/t/call)"]);
  assert.ok(!tools.permissions.deny.includes("read_file(*)") && !tools.permissions.allow.includes("read_file(*)"));
});

test("a turn's events: tools are counted by the names Claude's have, and a turn with no result has no answer", async () => {
  assert.equal(toolNameOf("mcp_ottos_read_source", undefined), "mcp__ottos__read_source");
  assert.equal(toolNameOf("call_mcp_tool", { ToolName: "save_page" }), "mcp__ottos__save_page");
  assert.equal(toolNameOf("search_web", undefined), "WebSearch");
  assert.equal(toolNameOf("view_file", undefined), "view_file");
  const events = async function* (list: GeminiEvent[]) {
    yield* list;
  };
  const none = await readGeminiTurn(events([{ event: "init", init: { cwd: "x", tools: [] } }]), {});
  assert.equal(none.answer, undefined);
  assert.equal(none.error, undefined);
  const failed = await readGeminiTurn(events([result({ status: "ERROR", response: "", error: "authentication required" })]), {});
  assert.equal(failed.error, "authentication required");
});

// ---- The usage of ChatGPT's and Gemini's plans ----------------------------------------------

test("Codex's rate limits and Antigravity's quota are read into the app's windows", () => {
  const at = "2026-12-10T20:00:00.000Z";
  // The shape Codex answered `account/rateLimits/read` with on 2026-12-10 (one weekly window), with made-up numbers.
  const codex = { rateLimits: { limitId: "codex", primary: { usedPercent: 35, windowDurationMins: 10080, resetsAt: 1797500000 }, secondary: null } };
  assert.deepEqual(windowsFromCodex(codex, at), [{ id: "codex:weekly", label: "weekly window", kind: "weekly", family: null, provider: "codex", percent: 35, resetsAt: new Date(1797500000 * 1000).toISOString(), at }]);
  const both = windowsFromCodex({ rateLimits: { primary: { usedPercent: 91, windowDurationMins: 300, resetsAt: null }, secondary: { usedPercent: 40, windowDurationMins: 10080 } } }, at);
  assert.deepEqual(both.map((w) => [w.id, w.label, w.kind, w.percent, w.resetsAt]), [["codex:five_hour", "5-hour window", "five_hour", 91, null], ["codex:weekly", "weekly window", "weekly", 40, null]]);
  assert.deepEqual(windowsFromCodex({}, at), []);
  // The shape `agy usage --json` printed on 2026-12-10, with made-up numbers: what is left of each window, as a fraction.
  const agy = JSON.stringify({
    status: "SUCCESS",
    command: { name: "usage", data: { groups: [{ name: "Gemini Models", buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction: 0.7512345, reset_time: "2026-12-18T06:00:00Z" }, { id: "gemini-5h", window: "5h", remaining_fraction: 0.4, reset_time: "2026-12-11T11:00:00Z" }] }] } },
  });
  assert.deepEqual(windowsFromAgy(agy, at).map((w) => [w.id, w.label, w.kind, w.percent, w.resetsAt, w.provider]), [
    ["gemini:weekly", "weekly window", "weekly", 24.9, "2026-12-18T06:00:00.000Z", "gemini"],
    ["gemini:five_hour", "5-hour window", "five_hour", 60, "2026-12-11T11:00:00.000Z", "gemini"],
  ]);
  assert.deepEqual(windowsFromAgy("authentication required", at), []);
});

test("the usage stop holds a job by its own provider's plan, at the user's percents, and never by another plan's", async () => {
  const study = tempStudy();
  try {
    const clock = { value: new Date("2026-12-10T20:00:00.000Z") };
    const reset = "2026-12-11T01:00:00.000Z";
    const used = { codex: 50, gemini: 95 };
    let reads = 0;
    const usage = new PlanUsage({
      db: study.db,
      clock: () => clock.value,
      reader: async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 10, resets_at: reset }, seven_day: { utilization: 10, resets_at: reset } } }),
      toolReaders: {
        codex: async (at) => {
          reads += 1;
          return [{ id: "codex:weekly", label: "weekly window", kind: "weekly", family: null, provider: "codex", percent: used.codex, resetsAt: reset, at }];
        },
        gemini: async (at) => [{ id: "gemini:five_hour", label: "5-hour window", kind: "five_hour", family: null, provider: "gemini", percent: used.gemini, resetsAt: reset, at }],
      },
    });
    assert.deepEqual(usage.providersInUse(), ["claude"]);
    assert.equal(await usage.stopFor("gpt-6.2-sol"), null, "ChatGPT's weekly window is under 97%");
    assert.equal(await usage.stopFor("claude-opus-5-5"), null, "Gemini's full window does not hold a Claude job");
    const held = await usage.stopFor("gemini-4-neon");
    assert.equal(held?.window.id, "gemini:five_hour");
    assert.equal(held?.until, reset);
    assert.match(usage.describe(held as NonNullable<typeof held>, "lesson"), /^Your Gemini usage is at 95% of the 5-hour window\. The app stops starting new work at 90%, to leave room for what is running and for your own use of Gemini\./);
    // A reading is trusted for a minute, then read again.
    assert.equal(reads, 1);
    await usage.stopFor("gpt-6.2-sol");
    assert.equal(reads, 1);
    used.codex = 97;
    clock.value = new Date(clock.value.getTime() + FRESH_MS + 1);
    assert.equal((await usage.stopFor("gpt-6.2-sol"))?.window.id, "codex:weekly");
    assert.equal(reads, 2);
    // Settings shows the windows of the providers a job is set to, each with its provider.
    setDefaultProvider(study.db, "codex");
    assert.deepEqual(usage.providersInUse(), ["codex"]);
    assert.deepEqual(usageState(usage).windows.map((w) => [w.provider, w.label, w.percent]), [["codex", "weekly window", 97]]);
    // Resume now passes the window that is over, until it resets.
    assert.equal(await usage.goOn(), 1);
    assert.equal(usage.stopNow("gpt-6.2-sol"), null);
  } finally {
    study.dispose();
  }
});

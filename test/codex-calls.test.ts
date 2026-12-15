import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import * as z from "zod/v4";
import { runModelCall, type CallDeps } from "../src/core/calls/call.ts";
import { defineAppTool } from "../src/core/calls/app-tools.ts";
import { codexArgs } from "../src/core/calls/codex-backend.ts";
import { codexOutageOf } from "../src/core/calls/codex-call.ts";
import { codexSchema } from "../src/core/calls/codex-schema.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { answers, completed, failedTurn, fakeCodex, say } from "./helpers/fake-codex.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { tempStudy, type TempStudy } from "./helpers/temp.ts";

// A small shape: a greeting, a sum that must be right, and a note the model may leave out.
const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting and the sum.",
  schema: z.object({
    greeting: z.string().min(1).max(40).describe("A short greeting."),
    sum: z.number().int().describe("2 + 3."),
    note: z.string().optional().describe("An optional note."),
  }),
  extraChecks: (v) => (v.sum === 5 ? [] : [`sum: must be 5, not ${v.sum}`]),
});

const GOOD = { greeting: "hello", sum: 5 };
const request = { job: "note_writer", system: "You answer briefly.", prompt: "Greet me and add 2 and 3.", shape } as const;
const NOW = new Date("2026-11-24T20:15:00Z");

/** A study whose note writer is set to Codex's Terra at high effort, with a fake Codex to call. */
function onCodex(study: TempStudy, fake: ReturnType<typeof fakeCodex>, extra: Partial<CallDeps> = {}): CallDeps {
  saveSetting(study.db, "note_writer", "gpt-6.1-terra", "high");
  return { db: study.db, clock: () => NOW, codex: fake, tempRoot: study.dir, ...extra };
}

interface Row {
  job: string;
  model: string;
  effort: string;
  provider: string;
  outcome: string;
  attempts: number;
  error: string | null;
  input: string;
  output: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  models_used: string;
  tries: string;
  tool_problems: string;
}
const rows = (study: TempStudy) => study.db.prepare("SELECT * FROM model_calls ORDER BY id").all() as unknown as Row[];

test("a job set to Codex runs on Codex with its model and effort, and the call is logged with its provider", async () => {
  const study = tempStudy();
  try {
    const fake = fakeCodex(async () => answers(GOOD));
    const result = await runModelCall(onCodex(study, fake), request);

    assert.ok(result.ok);
    assert.deepEqual(result.value, GOOD);
    assert.deepEqual(result.author, { model: "gpt-6.1-terra", effort: "high", at: NOW.toISOString() });
    const seen = fake.seen[0];
    assert.ok(seen);
    assert.equal(seen.model, "gpt-6.1-terra");
    assert.equal(seen.effort, "high");
    assert.equal(seen.webSearch, false);
    assert.equal(seen.mcpUrl, undefined, "a call with no app tools starts no tool server");
    assert.match(seen.prompt, /You answer briefly\./);
    assert.match(seen.prompt, /Greet me and add 2 and 3\./);
    assert.match(seen.prompt, /final message: one JSON object/);

    const [row] = rows(study);
    assert.ok(row);
    assert.deepEqual([row.job, row.model, row.effort, row.provider, row.outcome, row.attempts, row.error], ["note_writer", "gpt-6.1-terra", "high", "codex", "ok", 1, null]);
    assert.deepEqual(JSON.parse(row.output ?? ""), GOOD);
    // Codex counts cached tokens inside its input tokens; the log keeps them apart.
    assert.deepEqual([row.input_tokens, row.cache_read_tokens, row.output_tokens], [600, 400, 50]);
    assert.equal(row.models_used, "gpt-6.1-terra");
    assert.equal(fake.statusChecks, 1);
  } finally {
    study.dispose();
  }
});

test("each job goes to the provider its setting names, and a change takes effect on the next call", async () => {
  const study = tempStudy();
  try {
    const codex = fakeCodex(async () => answers(GOOD));
    const claude = fakeQuery(async ({ callTool }) => {
      await callTool(GOOD);
      return [resultOk()];
    });
    const deps: CallDeps = { db: study.db, clock: () => NOW, codex, query: claude, tempRoot: study.dir };

    // The defaults are Claude's; here scanned page reading has been moved to Codex.
    saveSetting(study.db, "pdf_reader", "gpt-6.1-terra", "high");
    assert.ok((await runModelCall(deps, { ...request, job: "teacher" })).ok);
    assert.equal(claude.seen[0]?.options.model, "claude-opus-5-5");
    assert.equal(codex.seen.length, 0);
    assert.ok((await runModelCall(deps, { ...request, job: "pdf_reader" })).ok);
    assert.equal(codex.seen[0]?.model, "gpt-6.1-terra");
    assert.equal(codex.seen[0]?.effort, "high");

    // The user moves lesson writing to Codex and scanned page reading to Claude.
    saveSetting(study.db, "teacher", "gpt-6.2-sol", "medium");
    saveSetting(study.db, "pdf_reader", "claude-sonnet-5-5", "medium");
    assert.ok((await runModelCall(deps, { ...request, job: "teacher" })).ok);
    assert.equal(codex.seen[1]?.model, "gpt-6.2-sol");
    assert.equal(codex.seen[1]?.effort, "medium");
    assert.ok((await runModelCall(deps, { ...request, job: "pdf_reader" })).ok);
    assert.equal(claude.seen[1]?.options.model, "claude-sonnet-5-5");
    assert.deepEqual(rows(study).map((r) => [r.job, r.provider]), [["teacher", "claude"], ["pdf_reader", "codex"], ["teacher", "codex"], ["pdf_reader", "claude"]]);
  } finally {
    study.dispose();
  }
});

test("a null for a field the shape leaves out is dropped before the shape is checked", async () => {
  const study = tempStudy();
  try {
    const fake = fakeCodex(async () => answers({ ...GOOD, note: null }));
    const result = await runModelCall(onCodex(study, fake), request);
    assert.ok(result.ok);
    assert.deepEqual(result.value, GOOD);
    // The schema Codex got lists every field as required, and the optional one may be null.
    const schema = fake.seen[0]?.schema as { required: string[]; additionalProperties: boolean; properties: Record<string, { anyOf?: unknown[]; description?: string }> };
    assert.deepEqual(schema.required, ["greeting", "sum", "note"]);
    assert.equal(schema.additionalProperties, false);
    assert.equal(schema.properties["note"]?.anyOf?.length, 2);
    assert.match(schema.properties["greeting"]?.description ?? "", /at most 40 characters/);
  } finally {
    study.dispose();
  }
});

test("a bad answer is sent back once, with the problems and the refused answer, and the rewrite is accepted", async () => {
  const study = tempStudy();
  try {
    const fake = fakeCodex(async ({ turn }) => answers(turn === 1 ? { greeting: "hello", sum: 6 } : GOOD, { input_tokens: 100, cached_input_tokens: 0, output_tokens: 10 }));
    const result = await runModelCall(onCodex(study, fake), request);

    assert.ok(result.ok);
    assert.deepEqual(result.value, GOOD);
    assert.equal(fake.seen.length, 2);
    const second = fake.seen[1]?.prompt ?? "";
    assert.match(second, /Greet me and add 2 and 3\./, "the rewrite carries the request");
    assert.match(second, /sum: must be 5, not 6/, "and the problem");
    assert.match(second, /"sum":6/, "and the refused answer");
    const [row] = rows(study);
    assert.equal(row?.attempts, 2);
    assert.equal(row?.input_tokens, 200, "the log counts both turns");
    const tries = JSON.parse(row?.tries ?? "") as { problems: string[]; answer?: string }[];
    assert.deepEqual(tries.map((t) => t.problems), [["sum: must be 5, not 6"], []], "the log keeps why the first answer was refused");
    assert.match(tries[0]?.answer ?? "", /"sum":6/);
  } finally {
    study.dispose();
  }
});

test("a second bad answer is a refusal; an answer that is not JSON counts as a bad answer", async () => {
  const study = tempStudy();
  try {
    const fake = fakeCodex(async ({ turn }) => (turn === 1 ? [say("Sure! The sum is five."), completed()] : answers({ greeting: "", sum: 5 })));
    const result = await runModelCall(onCodex(study, fake), request);
    assert.ok(!result.ok);
    assert.equal(result.outcome, "refused_shape");
    assert.match(result.reason, /refused twice/);
    assert.match(result.reason, /greeting/);
    assert.match(fake.seen[1]?.prompt ?? "", /not one JSON object/);
    assert.equal(rows(study)[0]?.outcome, "refused_shape");
    const tries = JSON.parse(rows(study)[0]?.tries ?? "") as { problems: string[]; answer?: string }[];
    assert.equal(tries.length, 2);
    assert.equal(tries[0]?.answer, "Sure! The sum is five.", "an answer that is not JSON is kept as its text");
    assert.match(tries[1]?.problems.join(" ") ?? "", /greeting/);
    assert.equal(fake.seen.length, 2, "never a third try");
  } finally {
    study.dispose();
  }
});

test("the app's tools reach Codex through a local tool server that lives for the call", async () => {
  const study = tempStudy();
  try {
    const lookup = defineAppTool({
      name: "look_up",
      description: "Looks a word up.",
      fields: { word: z.string() },
      run: async ({ word }) => (word === "boom" ? Promise.reject(new Error("it broke")) : { text: `Definition of ${word}.`, ...(word === "none" ? { isError: true } : {}) }),
    });
    let address = "";
    const fake = fakeCodex(async ({ inv, callTool }) => {
      address = inv.mcpUrl ?? "";
      assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/mcp$/);
      assert.deepEqual(await callTool("look_up", { word: "hash" }), { text: "Definition of hash.", isError: false });
      assert.deepEqual(await callTool("look_up", { word: "none" }), { text: "Definition of none.", isError: true });
      const failed = await callTool("look_up", { word: "boom" });
      assert.equal(failed.isError, true);
      assert.match(failed.text, /look_up tool failed: it broke/);
      return [{ type: "item.completed", item: { type: "mcp_tool_call", server: "ottos", tool: "look_up" } }, { type: "item.completed", item: { type: "web_search", query: "x" } }, ...answers(GOOD)];
    });
    const result = await runModelCall(onCodex(study, fake), { ...request, tools: [lookup], webSearch: true });
    assert.ok(result.ok);
    assert.deepEqual(result.toolUses, { mcp__ottos__look_up: 1, WebSearch: 1 });
    const problems = JSON.parse(rows(study)[0]?.tool_problems ?? "") as { tool: string; input: unknown; message: string }[];
    assert.deepEqual(problems.map((p) => [p.tool, p.input, p.message]), [
      ["look_up", { word: "none" }, "Definition of none."],
      ["look_up", { word: "boom" }, "the tool failed: it broke"],
    ]);
    assert.equal(fake.seen[0]?.webSearch, true);
    // The server is gone once the call is over.
    await assert.rejects(fetch(address, { method: "POST" }));
  } finally {
    study.dispose();
  }
});

test("pictures are written to the call's folder for Codex", async () => {
  const study = tempStudy();
  try {
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
    let folder = "";
    const fake = fakeCodex(async ({ inv, images }) => {
      folder = inv.cwd;
      assert.deepEqual(images.map((b) => [...b]), [[...png], [...png]]);
      assert.deepEqual(inv.images.map((f) => f.endsWith(".png")), [true, true]);
      return answers(GOOD);
    });
    const deps = onCodex(study, fake);
    const ok = await runModelCall(deps, { ...request, attachments: [{ kind: "images", images: [{ data: png, mediaType: "image/png" }, { data: png, mediaType: "image/png" }], label: "scan.pdf, pages 1 to 2" }] });
    assert.ok(ok.ok);
    assert.ok(folder.startsWith(study.dir));
    assert.equal(existsSync(folder), false, "the working folder is removed after the call");
    assert.deepEqual(JSON.parse(rows(study)[0]?.input ?? "{}").attachments, ["scan.pdf, pages 1 to 2"]);

  } finally {
    study.dispose();
  }
});

test("a PDF goes to Codex as a picture of each page, and a file read as text goes before the request", async () => {
  const study = tempStudy();
  try {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const pdf = await doc.save();
    const fake = fakeCodex(async ({ inv }) => {
      assert.deepEqual(inv.images.map((f) => f.endsWith(".jpg")), [true, true], "both pages are pictures");
      return answers(GOOD);
    });
    const result = await runModelCall(onCodex(study, fake), {
      ...request,
      attachments: [
        { kind: "pdf", data: pdf, label: "work.pdf" },
        { kind: "text", text: 'THE FILE "costs.xlsx"\nSheet: Sheet1\nA1: 5', label: "costs.xlsx, as text" },
      ],
    });
    assert.ok(result.ok);
    const prompt = fake.seen[0]?.prompt ?? "";
    assert.ok(prompt.indexOf('THE FILE "costs.xlsx"') >= 0 && prompt.indexOf('THE FILE "costs.xlsx"') < prompt.indexOf("Greet me and add 2 and 3."), "the file's text comes before the request");
    assert.deepEqual(JSON.parse(rows(study)[0]?.input ?? "{}").attachments, ["work.pdf", "costs.xlsx, as text"]);
  } finally {
    study.dispose();
  }
});

test("a usage limit is reported as Codex's own, naming ChatGPT, with the reset time when Codex gives one", async () => {
  const study = tempStudy();
  try {
    const when = new Date(Date.now() + 3 * 3_600_000);
    const stamp = `${when.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}`;
    const fake = fakeCodex(async () => [failedTurn(`You've hit your usage limit. Upgrade to Pro, or try again at ${stamp}.`)]);
    const result = await runModelCall(onCodex(study, fake), request);
    assert.ok(!result.ok);
    assert.equal(result.outcome, "usage_limit");
    assert.equal(result.outage?.why, "usage_limit");
    assert.equal(result.outage?.provider, "codex");
    assert.ok(result.outage?.resetsAt !== undefined, "the reset time was read from the message");
    const sentence = describeOutage(result.outage as NonNullable<typeof result.outage>);
    assert.match(sentence, /ChatGPT plan's usage limit for Codex/);
    assert.equal(rows(study)[0]?.outcome, "usage_limit");

    const noTime = codexOutageOf("You've hit your usage limit.");
    assert.equal(noTime?.resetsAt, undefined);
    assert.match(describeOutage(noTime as NonNullable<typeof noTime>), /does not know when it resets/);
  } finally {
    study.dispose();
  }
});

test("Codex that is missing or signed out ends the call at once with one plain sentence that points to Settings", async () => {
  const study = tempStudy();
  try {
    const fake = fakeCodex(async () => answers(GOOD), { ok: false, notInstalled: true, detail: "Codex is not installed" });
    const missing = await runModelCall(onCodex(study, fake), request);
    assert.ok(!missing.ok);
    assert.equal(missing.outcome, "signed_out");
    assert.match(describeOutage(missing.outage as NonNullable<typeof missing.outage>), /Codex is not installed on this computer.*choose another model for this job in Settings/i);
    assert.equal(fake.seen.length, 0, "Codex was never started");

    fake.setStatus({ ok: false, notInstalled: false, detail: "Not logged in" });
    const out = await runModelCall(onCodex(study, fake), request);
    assert.ok(!out.ok);
    assert.match(describeOutage(out.outage as NonNullable<typeof out.outage>), /Codex is not signed in with your ChatGPT account.*codex login.*Settings/);
    assert.deepEqual(rows(study).map((r) => [r.provider, r.outcome]), [["codex", "signed_out"], ["codex", "signed_out"]]);
  } finally {
    study.dispose();
  }
});

test("a Codex call is stopped at its time limit", async () => {
  const study = tempStudy();
  try {
    const fake = fakeCodex(async ({ inv }) => {
      await new Promise((resolve) => inv.signal.addEventListener("abort", resolve, { once: true }));
      return [];
    });
    const result = await runModelCall(onCodex(study, fake, { timeoutMs: 40 }), request);
    assert.ok(!result.ok);
    assert.equal(result.outcome, "timeout");
    assert.equal(rows(study)[0]?.outcome, "timeout");
  } finally {
    study.dispose();
  }
});

test("Codex's own errors are read as outages, and anything else is a plain failure", () => {
  assert.equal(codexOutageOf("unexpected status 401 Unauthorized: Missing bearer or basic authentication")?.why, "signed_out");
  assert.equal(codexOutageOf("Your access token could not be refreshed because your refresh token was revoked.")?.why, "signed_out");
  assert.equal(codexOutageOf("stream disconnected before completion: error sending request")?.why, "unreachable");
  assert.equal(codexOutageOf("The 'x' model is not supported when using Codex with a ChatGPT account."), undefined);
  assert.equal(codexOutageOf("anything", true)?.notInstalled, true);
});

test("Codex runs apart from the user's own setup", () => {
  const inv = { model: "gpt-6.1-terra", effort: "high", prompt: "p", schema: {}, images: ["C:/t/a.png", "C:/t/b.png"], mcpUrl: "http://127.0.0.1:5/abc/mcp", webSearch: true, cwd: "C:/t/call", signal: new AbortController().signal };
  const args = codexArgs(inv, "C:/t/call/answer-schema.json");
  for (const flag of ["--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--json"]) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf("-s") + 1], "read-only");
  assert.equal(args[args.indexOf("-C") + 1], "C:/t/call");
  assert.equal(args[args.indexOf("-m") + 1], "gpt-6.1-terra");
  assert.equal(args[args.indexOf("--output-schema") + 1], "C:/t/call/answer-schema.json");
  assert.deepEqual(args.flatMap((a, i) => (args[i - 1] === "--disable" ? [a] : [])).filter((f) => ["plugins", "apps", "memories", "hooks"].includes(f)).sort(), ["apps", "hooks", "memories", "plugins"]);
  assert.ok(args.includes('web_search="live"'));
  assert.ok(args.includes('model_reasoning_effort="high"'));
  assert.ok(args.includes('mcp_servers.ottos.url="http://127.0.0.1:5/abc/mcp"'));
  assert.ok(args.includes('mcp_servers.ottos.default_tools_approval_mode="approve"'));
  assert.deepEqual(args.flatMap((a, i) => (args[i - 1] === "-i" ? [a] : [])), ["C:/t/a.png", "C:/t/b.png"]);
  assert.equal(args.at(-1), "-", "the prompt comes through standard input, after every option");

  const plain = codexArgs({ ...inv, images: [], webSearch: false }, "s.json");
  assert.ok(plain.includes('web_search="disabled"'));
  assert.ok(!plain.includes("-i"));
  assert.equal(plain.some((a) => a.startsWith("mcp_servers.ottos.url")), true);
  assert.equal(codexArgs({ ...inv, mcpUrl: undefined } as never, "s.json").some((a) => a.startsWith("mcp_servers")), false);
});

test("the answer's schema is made strict: choices become anyOf, limits move into the description, and a left-out field may be null", () => {
  const choice = z.object({
    items: z.array(z.discriminatedUnion("kind", [z.object({ kind: z.literal("a"), n: z.number().optional() }), z.object({ kind: z.literal("b"), text: z.string().max(5) })])).max(3),
  });
  const { json, restore } = codexSchema(choice);
  const text = JSON.stringify(json);
  assert.ok(!text.includes("oneOf") && !text.includes("maxItems") && !text.includes("maxLength") && !text.includes('"const"'));
  assert.match(text, /at most 3 items/);
  // The nulls for left-out fields are dropped, inside a choice and inside a list.
  assert.deepEqual(restore({ items: [{ kind: "a", n: null }, { kind: "b", text: "hi" }] }), { items: [{ kind: "a" }, { kind: "b", text: "hi" }] });
});

// The OTTO_NO_CALLS=1 switch: with it set, no model call reaches Claude or Codex, the plan-usage reader opens
// no query, and the screenshot script refuses to start without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import * as z from "zod/v4";
import { runModelCall } from "../src/core/calls/call.ts";
import { CALLS_ONLY_ENV, NO_CALLS_ENV, NO_CALLS_HANG, NO_CALLS_MESSAGE, callsHang, callsSwitchedOff } from "../src/core/calls/no-calls.ts";
import { defineShape } from "../src/core/calls/output-shape.ts";
import { describeOutage } from "../src/core/calls/outage.ts";
import { saveSetting } from "../src/core/calls/settings.ts";
import { sdkUsageReader } from "../src/core/calls/usage-reader.ts";
import { answers, fakeCodex } from "./helpers/fake-codex.ts";
import { fakeQuery, resultOk } from "./helpers/fake-query.ts";
import { tempStudy } from "./helpers/temp.ts";

const shape = defineShape({
  name: "give_answer",
  description: "Give the greeting.",
  schema: z.object({ greeting: z.string().min(1).describe("A short greeting.") }),
});
const request = { job: "note_writer", system: "You answer briefly.", prompt: "Greet me.", shape } as const;

/** Runs a body with OTTO_NO_CALLS set to a value, and puts the old value back. */
async function withSwitch<T>(value: string | undefined, body: () => Promise<T>): Promise<T> {
  const before = process.env[NO_CALLS_ENV];
  if (value === undefined) delete process.env[NO_CALLS_ENV];
  else process.env[NO_CALLS_ENV] = value;
  try {
    return await body();
  } finally {
    if (before === undefined) delete process.env[NO_CALLS_ENV];
    else process.env[NO_CALLS_ENV] = before;
  }
}

test("only the value 1 switches the calls off", () => {
  assert.equal(callsSwitchedOff({ [NO_CALLS_ENV]: "1" }), true);
  assert.equal(callsSwitchedOff({ [NO_CALLS_ENV]: "0" }), false);
  assert.equal(callsSwitchedOff({}), false);
});

test("OTTO_CALLS_ONLY lets only the jobs it names call, and the full switch still wins", () => {
  const env = { [CALLS_ONLY_ENV]: "practice_judge, note_writer" };
  assert.equal(callsSwitchedOff(env, "practice_judge"), false);
  assert.equal(callsSwitchedOff(env, "note_writer"), false);
  assert.equal(callsSwitchedOff(env, "question_writer"), true);
  assert.equal(callsSwitchedOff(env), false);
  assert.equal(callsSwitchedOff({}, "question_writer"), false);
  assert.equal(callsSwitchedOff({ ...env, [NO_CALLS_ENV]: "1" }, "practice_judge"), true);
});

test("the value hang also switches the calls off, and only it makes them wait", () => {
  assert.equal(callsSwitchedOff({ [NO_CALLS_ENV]: NO_CALLS_HANG }), true);
  assert.equal(callsHang({ [NO_CALLS_ENV]: NO_CALLS_HANG }), true);
  assert.equal(callsHang({ [NO_CALLS_ENV]: "1" }), false);
  assert.equal(callsHang({}), false);
});

test("with the switch at hang, a call is never answered and nothing is sent", async () => {
  const study = tempStudy();
  try {
    const claude = fakeQuery(async () => [resultOk()]);
    const outcome = await withSwitch(NO_CALLS_HANG, () =>
      Promise.race([runModelCall({ db: study.db, query: claude, tempRoot: study.dir }, request).then(() => "answered"), new Promise((r) => setTimeout(() => r("still waiting"), 300))]),
    );
    assert.equal(outcome, "still waiting");
    assert.equal(claude.seen.length, 0, "nothing was sent to Claude");
  } finally {
    study.dispose();
  }
});

test("with the switch on, a Claude call fails at once as an outage and the SDK is never asked", async () => {
  const study = tempStudy();
  try {
    const claude = fakeQuery(async () => [resultOk()]);
    const result = await withSwitch("1", () => runModelCall({ db: study.db, query: claude, tempRoot: study.dir }, request));
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.outcome, "unreachable");
    assert.equal(result.outage?.switchedOff, true);
    assert.equal(describeOutage(result.outage as NonNullable<typeof result.outage>), NO_CALLS_MESSAGE);
    assert.equal(claude.seen.length, 0, "nothing was sent to Claude");
    const row = study.db.prepare("SELECT outcome, input_tokens FROM model_calls").get() as { outcome: string; input_tokens: number };
    assert.deepEqual({ ...row }, { outcome: "unreachable", input_tokens: 0 }, "the refusal is logged like any other failed call");
  } finally {
    study.dispose();
  }
});

test("with the switch on, a Codex call fails at once too, before Codex's sign-in is even checked", async () => {
  const study = tempStudy();
  try {
    saveSetting(study.db, "note_writer", "gpt-6.1-terra", "high");
    const codex = fakeCodex(async () => answers({ greeting: "hello" }));
    const result = await withSwitch("1", () => runModelCall({ db: study.db, codex, tempRoot: study.dir }, request));
    assert.equal(result.ok, false);
    assert.equal(codex.seen.length, 0, "no Codex process was started");
    assert.equal(codex.statusChecks, 0);
  } finally {
    study.dispose();
  }
});

test("with the switch off the same call goes through", async () => {
  const study = tempStudy();
  try {
    const claude = fakeQuery(async (ctx) => {
      await ctx.callTool({ greeting: "hello" });
      return [resultOk()];
    });
    const result = await withSwitch(undefined, () => runModelCall({ db: study.db, query: claude, tempRoot: study.dir }, request));
    assert.equal(result.ok, true);
    assert.equal(claude.seen.length, 1);
  } finally {
    study.dispose();
  }
});

test("with the switch on, the plan-usage reader gives up before opening any query", async () => {
  await withSwitch("1", async () => {
    await assert.rejects(() => sdkUsageReader()(), (e: Error) => e.message === NO_CALLS_MESSAGE);
  });
});

test("the screenshot script refuses to run without the switch", () => {
  const script = join(import.meta.dirname, "..", "scripts", "capture-screens.ts");
  const env: NodeJS.ProcessEnv = { ...process.env, OTTO_STUDY_DIR: "C:\\temp\\not-used", OTTO_BACKUP_DIR: "C:\\temp\\not-used-backups" };
  delete env[NO_CALLS_ENV];
  const ran = spawnSync(process.execPath, [script, "C:\\temp\\not-used-out"], { env, encoding: "utf8", timeout: 20_000 });
  assert.equal(ran.status, 1);
  assert.match(ran.stderr, /OTTO_NO_CALLS=1/);
  assert.match(ran.stderr, /hang/);
});

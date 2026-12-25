// The models each sign-in offers (the user, 2026-12-11): Claude's list read from the Agent SDK's answer, the lists kept in the study
// record, and each job's default as the newest model of its family among them. No test starts Claude Code, Codex or Antigravity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSetting } from "../src/core/calls/jobs.ts";
import { CLAUDE_MODELS_KNOWN, CODEX_MODELS_KNOWN, latestModel, parseClaudeModels, type ModelChoice } from "../src/core/calls/models.ts";
import { keepOffered, offeredModels } from "../src/core/calls/offered.ts";
import { resolveSetting, saveSetting, setDefaultProvider, settingsView } from "../src/core/calls/settings.ts";
import { modelName } from "../src/shared/byline.ts";
import { nameFromModelId } from "../src/shared/settings.ts";
import { tempStudy } from "./helpers/temp.ts";

const FIVE = ["low", "medium", "high", "xhigh", "max"];
// The rows `supportedModels()` gave on the user's sign-in on 2026-12-11, cut to the fields the app reads.
const SDK_ROWS = [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", supportedEffortLevels: FIVE },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportedEffortLevels: FIVE },
  { value: "fable", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2", supportedEffortLevels: FIVE },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", supportedEffortLevels: FIVE },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", supportedEffortLevels: FIVE },
  { value: "claude-fable-5-1", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1", supportedEffortLevels: FIVE },
  { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5" },
  { value: "claude-sonnet-5", resolvedModel: "claude-sonnet-5", displayName: "Sonnet 5", supportedEffortLevels: FIVE },
  { value: "claude-opus-5", resolvedModel: "claude-opus-5", displayName: "Opus 5", supportedEffortLevels: FIVE },
  { value: "claude-fable-5", resolvedModel: "claude-fable-5", displayName: "Fable 5", supportedEffortLevels: FIVE },
  { value: "claude-opus-4-8", resolvedModel: "claude-opus-4-8", displayName: "Opus 4.8", supportedEffortLevels: FIVE },
  { value: "claude-opus-4-6", resolvedModel: "claude-opus-4-6", displayName: "Opus 4.6", supportedEffortLevels: ["low", "medium", "high", "max"] },
  { value: "claude-sonnet-4-6", resolvedModel: "claude-sonnet-4-6", displayName: "Sonnet 4.6", supportedEffortLevels: ["low", "medium", "high", "max"] },
];

const claude = (id: string, label: string, efforts = FIVE): ModelChoice => ({ id, label, provider: "claude", efforts: efforts as ModelChoice["efforts"] });

test("Claude's list is each model once, under its own name, by family and newest first; a model with no effort levels is left out", () => {
  const list = parseClaudeModels(SDK_ROWS);
  assert.deepEqual(
    list.map((m) => m.label),
    ["Fable 5.2", "Fable 5.1", "Fable 5", "Opus 5.5", "Opus 5", "Opus 4.8", "Opus 4.6", "Sonnet 5.5", "Sonnet 5", "Sonnet 4.6", "Haiku 5.5"],
  );
  assert.equal(list.find((m) => m.id === "claude-opus-5-5")?.label, "Opus 5.5", "the default row's name is not the model's");
  assert.deepEqual(list.find((m) => m.id === "claude-opus-4-6")?.efforts, ["low", "medium", "high", "max"]);
  // Today's list holds the app's own four, under the same names.
  for (const m of CLAUDE_MODELS_KNOWN) assert.deepEqual(list.find((x) => x.id === m.id), m);
  // Anything that is not the SDK's list is no list.
  assert.deepEqual(parseClaudeModels(undefined), []);
  assert.deepEqual(parseClaudeModels([{ value: "gpt-6.2-sol", supportedEffortLevels: FIVE }, { value: "claude-x y", supportedEffortLevels: FIVE }]), []);
});

test("a model's name is read from its id where its maker's ids follow one pattern, and the newest of a family is found by its numbers", () => {
  assert.equal(nameFromModelId("claude-opus-4-8"), "Opus 4.8");
  assert.equal(nameFromModelId("claude-sonnet-5"), "Sonnet 5");
  assert.equal(nameFromModelId("claude-haiku-4-5-20251001"), "Haiku 4.5");
  assert.equal(nameFromModelId("gemini-4-neon"), "Gemini 4 Neon");
  assert.equal(nameFromModelId("gpt-6.2-sol"), undefined);
  // The byline names such a model the same way; any other model it does not list keeps its id.
  assert.equal(modelName("claude-opus-4-8"), "Opus 4.8");
  assert.equal(modelName("some-future-model"), "some-future-model");

  const list = parseClaudeModels(SDK_ROWS);
  assert.equal(latestModel(list, "opus")?.id, "claude-opus-5-5");
  assert.equal(latestModel(list, "fable")?.id, "claude-fable-5-2");
  assert.equal(latestModel([claude("claude-haiku-4-5-20251001", "Haiku 4.5"), claude("claude-haiku-5-5", "Haiku 5.5")], "haiku")?.id, "claude-haiku-5-5");
  // A model with another word in its id is of no family.
  assert.equal(latestModel([{ id: "gpt-7-sol-mini", label: "x", provider: "codex", efforts: ["high"] }, ...CODEX_MODELS_KNOWN], "sol")?.id, "gpt-6.2-sol");
});

test("each provider's list is kept as it last said; an empty answer or one that cannot be read leaves the list it had", () => {
  const study = tempStudy();
  try {
    assert.deepEqual(offeredModels(study.db, "claude"), { models: CLAUDE_MODELS_KNOWN, fromSignIn: false });
    const list = parseClaudeModels(SDK_ROWS);
    keepOffered(study.db, "claude", list);
    assert.deepEqual(offeredModels(study.db, "claude"), { models: list, fromSignIn: true });
    keepOffered(study.db, "claude", []);
    assert.equal(offeredModels(study.db, "claude").models.length, list.length, "no answer changes nothing");
    // Another provider's model in the answer is not Claude's.
    keepOffered(study.db, "codex", [...list, ...CODEX_MODELS_KNOWN.slice(0, 2)]);
    assert.deepEqual(offeredModels(study.db, "codex").models.map((m) => m.id), ["gpt-6.2-sol", "gpt-6.2-astra"]);
    study.db.prepare("INSERT OR REPLACE INTO app_options (name, value) VALUES ('offered_models_gemini', '{not json')").run();
    assert.equal(offeredModels(study.db, "gemini").fromSignIn, false);
  } finally {
    study.dispose();
  }
});

test("a job's default is the newest model of its family that the sign-in offers, and a choice the user made stays", () => {
  const study = tempStudy();
  try {
    // Until Claude has said, the defaults are the job table's.
    assert.equal(resolveSetting(study.db, "teacher").model, "claude-opus-5-5");
    assert.deepEqual(defaultSetting("teacher", "claude", parseClaudeModels(SDK_ROWS)), { model: "claude-opus-5-5", effort: "high", timeoutMs: 1_800_000 });

    saveSetting(study.db, "note_writer", "claude-sonnet-5-5", "low");
    keepOffered(study.db, "claude", [claude("claude-opus-5-6", "Opus 5.6"), ...CLAUDE_MODELS_KNOWN]);
    assert.deepEqual(resolveSetting(study.db, "teacher"), { model: "claude-opus-5-6", effort: "high", provider: "claude", timeoutMs: 1_800_000 });
    assert.equal(resolveSetting(study.db, "note_writer").model, "claude-sonnet-5-5", "the user's own choice stays");
    const teacher = settingsView(study.db).find((j) => j.job === "teacher");
    assert.equal(teacher?.defaultModel, "claude-opus-5-6", "Settings shows the new default as the default");
    // Choosing the default again is no choice.
    saveSetting(study.db, "probe", "claude-opus-5-6", "high");
    assert.equal(study.db.prepare("SELECT COUNT(*) AS n FROM model_settings WHERE job = 'probe'").get()?.["n"], 0);
    // A newer model at fewer levels: the job's level where it is offered, else the highest one below it.
    keepOffered(study.db, "claude", [claude("claude-fable-5-3", "Fable 5.3", ["low", "medium", "high"]), ...CLAUDE_MODELS_KNOWN]);
    assert.deepEqual(defaultSetting("timetable_reader", "claude", offeredModels(study.db, "claude").models), { model: "claude-fable-5-3", effort: "high", timeoutMs: 7_200_000 });
    // A sign-in that offers no model of the family leaves the job on its own default.
    keepOffered(study.db, "claude", [claude("claude-haiku-5-5", "Haiku 5.5")]);
    assert.equal(resolveSetting(study.db, "teacher").model, "claude-opus-5-5");

    // On another default provider the stand-in follows that provider's list the same way.
    keepOffered(study.db, "codex", [{ id: "gpt-6.3-sol", label: "GPT-6.3-Sol", provider: "codex", efforts: ["low", "medium", "high"] }, ...CODEX_MODELS_KNOWN]);
    setDefaultProvider(study.db, "codex");
    assert.deepEqual(resolveSetting(study.db, "teacher"), { model: "gpt-6.3-sol", effort: "high", provider: "codex", timeoutMs: 1_800_000 });
    assert.equal(resolveSetting(study.db, "pdf_reader").model, "gpt-6.1-terra");
  } finally {
    study.dispose();
  }
});

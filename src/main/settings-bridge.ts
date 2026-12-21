// The Settings side of the bridge (R12): which model, at what effort, does each job. The
// choices live in the study record (src/core/calls/settings.ts); each call reads its job's
// choice when it starts, so a change here applies from the next call.
import { ipcMain } from "electron";
import { fromPress } from "./press-bridge.ts";
import type { StudyDb } from "../core/db.ts";
import { sdkClaudeModels, type ClaudeModelsReader } from "../core/calls/claude-models.ts";
import { realCodexBackend, type CodexBackend } from "../core/calls/codex-backend.ts";
import { realGeminiBackend, type GeminiBackend } from "../core/calls/gemini-backend.ts";
import { MODELS_KNOWN, type ModelChoice } from "../core/calls/models.ts";
import { NO_CALLS_MESSAGE } from "../core/calls/no-calls.ts";
import { allOffered, keepOffered, offeredModels } from "../core/calls/offered.ts";
import { UsageLimitRefused, type PlanUsage } from "../core/calls/plan-usage.ts";
import { defaultProvider, resetSetting, saveSetting, setDefaultProvider, SettingRefused, settingsView } from "../core/calls/settings.ts";
import { usageState } from "../core/calls/usage-view.ts";
import { logEvent } from "../core/events.ts";
import { advancedOptions, isLessonsAhead, setAutoLadders, setClassLessonsAhead, setLessonsAhead, setShowRetentionTargets } from "../core/options.ts";
import {
  isProviderName,
  nameFromModelId,
  providerOfModel,
  SETTINGS_CHANNELS as CH,
  type AdvancedOptions,
  type ModelOption,
  type ProviderName,
  type SaveSettingResult,
  type SaveUsageLimitsResult,
  type SettingsState,
  type ToolInfo,
  type ToolProvider,
  type UsageState,
} from "../shared/settings.ts";

const option = (m: ModelChoice): ModelOption => ({ id: m.id, label: m.label, provider: m.provider, efforts: [...m.efforts] });

/** How long what a provider said about itself is kept before it is asked again. */
const TOOL_INFO_TTL_MS = 30_000;

/** The name for a model a job is set to: from the app's own lists, else read from its id ("Opus 4.8"), else the id. */
const nameOf = (id: string): string => MODELS_KNOWN.find((m) => m.id === id)?.label ?? nameFromModelId(id) ?? id;

/** The providers as the bridge needs them: whether each tool can run, and the models each sign-in offers. */
export interface ModelBackends {
  claude: ClaudeModelsReader;
  codex: Pick<CodexBackend, "status" | "models">;
  gemini: Pick<GeminiBackend, "status" | "models">;
}

export interface SettingsBridge {
  /**
   * Asks Claude, and the default provider when it is another, which models the sign-in offers, and keeps the answers (offered.ts),
   * so that each job's default is the newest model of its family. Run once as the app starts; it never rejects.
   */
  readModelLists(): Promise<void>;
}

/**
 * `onUsageStopChanged` runs when the usage stop may hold less than before (new percents, or Resume now), so that each background writer
 * held by it judges again at once.
 */
export function registerSettingsBridge(
  db: StudyDb,
  backends: ModelBackends = { claude: sdkClaudeModels(), codex: realCodexBackend(), gemini: realGeminiBackend() },
  usage?: PlanUsage,
  onUsageStopChanged?: () => void,
  /** Runs after "Plan practice ladders automatically" is turned on or off, so the Practice planner catches up or empties its queue. */
  onAutoLaddersChanged?: (on: boolean) => void,
): SettingsBridge {
  const cached: Partial<Record<ToolProvider, { at: number; state: ToolInfo["state"] }>> = {};

  const offered = (): ModelChoice[] => {
    const lists = allOffered(db);
    return [...lists.claude.models, ...lists.codex.models, ...lists.gemini.models];
  };
  /** The settings as the screen shows them; under `provider`, as they would be once it is the default (nothing is saved). */
  const state = (provider: ProviderName = defaultProvider(db)): SettingsState => {
    const jobs = settingsView(db, provider);
    const models = offered();
    const have = new Set(models.map((m) => m.id));
    // A model a job is set to and no list offers keeps its name, so the job's row can say what it is on.
    const lacking = [...new Set(jobs.map((j) => j.model))].filter((id) => !have.has(id));
    const notOffered = lacking.map((id): ModelOption => {
      const known = MODELS_KNOWN.find((m) => m.id === id);
      return known !== undefined ? option(known) : { id, label: nameOf(id), provider: providerOfModel(id), efforts: ["low", "medium", "high", "xhigh", "max"] };
    });
    return { jobs, models: models.map(option), notOffered, defaultProvider: provider };
  };

  // Claude is asked through the Agent SDK, which starts Claude Code for a moment; one ask at a time, and an answer is kept for half a minute.
  let claudeAskedAt: number | undefined;
  let claudeAsking: Promise<void> | undefined;
  const readClaude = (fresh: boolean): Promise<void> => {
    if (claudeAsking !== undefined) return claudeAsking;
    if (!fresh && claudeAskedAt !== undefined && Date.now() - claudeAskedAt < TOOL_INFO_TTL_MS) return Promise.resolve();
    claudeAsking = backends
      .claude()
      .then(
        (models) => keepOffered(db, "claude", models),
        (e: unknown) => {
          // A copy of the app with model calls off never asks; that is not a failure worth a line in the log.
          const why = e instanceof Error ? e.message : String(e);
          if (why !== NO_CALLS_MESSAGE) logEvent(db, "claude_models_read_failed", { error: why });
        },
      )
      .finally(() => {
        claudeAskedAt = Date.now();
        claudeAsking = undefined;
      });
    return claudeAsking;
  };

  /** Asks a tool whether it can run and which models it offers, unless it was asked less than half a minute ago; keeps what it offers. */
  const askTool = async (tool: ToolProvider, fresh: boolean): Promise<void> => {
    const kept = cached[tool];
    if (!fresh && kept !== undefined && Date.now() - kept.at < TOOL_INFO_TTL_MS) return;
    const [status, models] = await Promise.all([backends[tool].status(), backends[tool].models()]);
    keepOffered(db, tool, models);
    cached[tool] = { at: Date.now(), state: status.ok ? "ready" : status.notInstalled ? "not_installed" : "signed_out" };
  };

  ipcMain.handle(CH.getSettings, (): SettingsState => state());

  ipcMain.handle(CH.readClaudeModels, async (_event, fresh: unknown): Promise<SettingsState> => {
    await readClaude(fresh === true);
    return state();
  });

  ipcMain.handle(CH.getToolInfo, async (_event, provider: unknown, fresh: unknown): Promise<ToolInfo> => {
    const tool: ToolProvider = provider === "gemini" ? "gemini" : "codex";
    await askTool(tool, fresh === true);
    // The models that jobs are set to and this sign-in does not offer, each named once. They are read on every ask, since a choice may have changed.
    const list = offeredModels(db, tool);
    const have = new Set(list.models.map((m) => m.id));
    const lacking = list.fromSignIn ? [...new Set(settingsView(db).map((j) => j.model))].filter((id) => providerOfModel(id) === tool && !have.has(id)) : [];
    return {
      state: cached[tool]?.state ?? "checking",
      models: list.models.map(option),
      notOffered: lacking.map(nameOf),
    };
  });

  // The window is not trusted to send only what the bridge promises: the job, the model and the
  // effort are checked in saveSetting.
  const attempt = (change: () => void, job: unknown, detail: Record<string, unknown>): SaveSettingResult => {
    try {
      change();
    } catch (e) {
      if (e instanceof SettingRefused) return { ok: false, reason: e.message };
      throw e;
    }
    logEvent(db, "model_setting_changed", { job: typeof job === "string" ? job : "", ...detail });
    return { ok: true, state: state() };
  };

  // A job's model may now be another plan's, whose usage the stop judges: the work it holds is judged again.
  const judgedAgain = (result: SaveSettingResult): SaveSettingResult => {
    if (result.ok) fromPress(() => onUsageStopChanged?.());
    return result;
  };
  ipcMain.handle(CH.saveJobSetting, (_event, job: unknown, model: unknown, effort: unknown): SaveSettingResult =>
    judgedAgain(attempt(() => saveSetting(db, job, model, effort, undefined, offered()), job, { model, effort })),
  );
  ipcMain.handle(CH.resetJobSetting, (_event, job: unknown): SaveSettingResult => judgedAgain(attempt(() => resetSetting(db, job), job, { reset: true })));
  // The table while a change of provider waits for Apply in Settings: where each job would move, with nothing saved.
  ipcMain.handle(CH.previewDefaultProvider, (_event, provider: unknown): SettingsState => (isProviderName(provider) ? state(provider) : state()));
  ipcMain.handle(CH.setDefaultProvider, (_event, provider: unknown): SaveSettingResult => {
    const result = attempt(() => setDefaultProvider(db, provider), "", { defaultProvider: provider });
    // The jobs may now run on another plan, whose usage the stop judges.
    if (result.ok) fromPress(() => onUsageStopChanged?.());
    return result;
  });

  ipcMain.handle(CH.getAdvanced, (): AdvancedOptions => advancedOptions(db));
  ipcMain.handle(CH.setLessonsAhead, (_event, n: unknown): AdvancedOptions => {
    if (!isLessonsAhead(n)) return advancedOptions(db);
    logEvent(db, "lessons_ahead_changed", { n });
    return setLessonsAhead(db, n);
  });
  ipcMain.handle(CH.setClassLessonsAhead, (_event, n: unknown): AdvancedOptions => {
    if (!isLessonsAhead(n)) return advancedOptions(db);
    logEvent(db, "class_lessons_ahead_changed", { n });
    return setClassLessonsAhead(db, n);
  });

  ipcMain.handle(CH.setShowRetentionTargets, (_event, on: unknown): AdvancedOptions => {
    if (typeof on !== "boolean") return advancedOptions(db);
    logEvent(db, "show_retention_targets_changed", { on });
    return setShowRetentionTargets(db, on);
  });
  ipcMain.handle(CH.setAutoLadders, (_event, on: unknown): AdvancedOptions => {
    if (typeof on !== "boolean") return advancedOptions(db);
    logEvent(db, "auto_ladders_changed", { on });
    const options = setAutoLadders(db, on);
    fromPress(() => onAutoLaddersChanged?.(on));
    return options;
  });

  const bridge: SettingsBridge = {
    async readModelLists() {
      const provider = defaultProvider(db);
      try {
        await Promise.all([readClaude(false), provider === "claude" ? Promise.resolve() : askTool(provider, false)]);
      } catch (e) {
        logEvent(db, "model_lists_read_failed", { error: e instanceof Error ? e.message : String(e) });
      }
    },
  };

  if (usage === undefined) return bridge;
  // The usage stop (plan-usage.ts). Opening Settings reads the usage again when the newest reading is old; no prompt is sent.
  ipcMain.handle(CH.getUsage, async (): Promise<UsageState> => {
    await usage.ensureFresh();
    return usageState(usage);
  });
  ipcMain.handle(CH.readUsageNow, async (): Promise<UsageState> => {
    await usage.refreshAll();
    return usageState(usage);
  });
  // The window is not trusted to send only what the bridge promises: the numbers are checked in setLimits.
  ipcMain.handle(CH.saveUsageLimits, (_event, fiveHour: unknown, weekly: unknown): SaveUsageLimitsResult => {
    try {
      usage.setLimits(fiveHour, weekly);
    } catch (e) {
      if (e instanceof UsageLimitRefused) return { ok: false, reason: e.message };
      throw e;
    }
    logEvent(db, "usage_limits_changed", { fiveHour, weekly });
    // A stop held at the old percents is judged again at once.
    fromPress(() => onUsageStopChanged?.());
    return { ok: true, state: usageState(usage) };
  });
  ipcMain.handle(CH.resumePastUsageStop, async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
    try {
      const windows = await usage.goOn();
      logEvent(db, "usage_go_on", { windows });
    } catch (e) {
      return { ok: false, reason: `The app could not go on past the usage stop: ${e instanceof Error ? e.message : String(e)}` };
    }
    fromPress(() => onUsageStopChanged?.());
    return { ok: true };
  });
  return bridge;
}

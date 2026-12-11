// The Settings side of the bridge (R12): which model, at what effort, does each job. The
// choices live in the study record (src/core/calls/settings.ts); each call reads its job's
// choice when it starts, so a change here applies from the next call.
import { ipcMain } from "electron";
import type { StudyDb } from "../core/db.ts";
import { realCodexBackend, type CodexBackend } from "../core/calls/codex-backend.ts";
import { realGeminiBackend, type GeminiBackend } from "../core/calls/gemini-backend.ts";
import { CLAUDE_MODELS, CODEX_MODELS_KNOWN, GEMINI_MODELS_KNOWN, MODELS_KNOWN, type ModelChoice } from "../core/calls/models.ts";
import { UsageLimitRefused, type PlanUsage } from "../core/calls/plan-usage.ts";
import { defaultProvider, resetSetting, saveSetting, setDefaultProvider, SettingRefused, settingsView } from "../core/calls/settings.ts";
import { usageState } from "../core/calls/usage-view.ts";
import { logEvent } from "../core/events.ts";
import { advancedOptions, isLessonsAhead, setClassLessonsAhead, setLessonsAhead, setShowRetentionTargets } from "../core/options.ts";
import {
  providerOfModel,
  SETTINGS_CHANNELS as CH,
  type AdvancedOptions,
  type ModelOption,
  type SaveSettingResult,
  type SaveUsageLimitsResult,
  type SettingsState,
  type ToolInfo,
  type ToolProvider,
  type UsageState,
} from "../shared/settings.ts";

const option = (m: ModelChoice): ModelOption => ({ id: m.id, label: m.label, provider: m.provider, efforts: [...m.efforts] });

/** How long what a tool said about itself is kept before it is asked again. */
const TOOL_INFO_TTL_MS = 30_000;

/** The two tools as the bridge needs them: whether each can run, and the models its sign-in offers. */
export interface ToolBackends {
  codex: Pick<CodexBackend, "status" | "models">;
  gemini: Pick<GeminiBackend, "status" | "models">;
}

/**
 * `onUsageStopChanged` runs when the usage stop may hold less than before (new percents, or Resume now), so that each background writer
 * held by it judges again at once.
 */
export function registerSettingsBridge(db: StudyDb, backends: ToolBackends = { codex: realCodexBackend(), gemini: realGeminiBackend() }, usage?: PlanUsage, onUsageStopChanged?: () => void): void {
  // The models each tool's sign-in offers, once the tool has said; until then the app's own list.
  const toolModels: Record<ToolProvider, readonly ModelChoice[]> = { codex: CODEX_MODELS_KNOWN, gemini: GEMINI_MODELS_KNOWN };
  /** True once the tool itself has said what it offers. */
  const said: Record<ToolProvider, boolean> = { codex: false, gemini: false };
  const cached: Partial<Record<ToolProvider, { at: number; state: ToolInfo["state"] }>> = {};

  const offered = (): ModelChoice[] => [...CLAUDE_MODELS, ...toolModels.codex, ...toolModels.gemini];
  const state = (): SettingsState => {
    const jobs = settingsView(db);
    const have = new Set(offered().map((m) => m.id));
    const lacking = MODELS_KNOWN.filter((m) => !have.has(m.id) && jobs.some((j) => j.model === m.id));
    return { jobs, models: offered().map(option), notOffered: lacking.map(option), defaultProvider: defaultProvider(db) };
  };

  ipcMain.handle(CH.getSettings, (): SettingsState => state());

  ipcMain.handle(CH.getToolInfo, async (_event, provider: unknown, fresh: unknown): Promise<ToolInfo> => {
    const tool: ToolProvider = provider === "gemini" ? "gemini" : "codex";
    const kept = cached[tool];
    if (fresh === true || kept === undefined || Date.now() - kept.at >= TOOL_INFO_TTL_MS) {
      const [status, models] = await Promise.all([backends[tool].status(), backends[tool].models()]);
      if (models.length > 0) {
        toolModels[tool] = models;
        said[tool] = true;
      }
      cached[tool] = { at: Date.now(), state: status.ok ? "ready" : status.notInstalled ? "not_installed" : "signed_out" };
    }
    // The models that jobs are set to and this sign-in does not offer, each named once. They are read on every ask, since a choice may have changed.
    const have = new Set(toolModels[tool].map((m) => m.id));
    const lacking = said[tool] ? [...new Set(settingsView(db).map((j) => j.model))].filter((id) => providerOfModel(id) === tool && !have.has(id)) : [];
    const known = tool === "codex" ? CODEX_MODELS_KNOWN : GEMINI_MODELS_KNOWN;
    return {
      state: cached[tool]?.state ?? "checking",
      models: toolModels[tool].map(option),
      notOffered: lacking.map((id) => known.find((m) => m.id === id)?.label ?? id),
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

  ipcMain.handle(CH.saveJobSetting, (_event, job: unknown, model: unknown, effort: unknown): SaveSettingResult =>
    attempt(() => saveSetting(db, job, model, effort, undefined, offered()), job, { model, effort }),
  );
  ipcMain.handle(CH.resetJobSetting, (_event, job: unknown): SaveSettingResult => attempt(() => resetSetting(db, job), job, { reset: true }));
  ipcMain.handle(CH.setDefaultProvider, (_event, provider: unknown): SaveSettingResult => {
    const result = attempt(() => setDefaultProvider(db, provider), "", { defaultProvider: provider });
    // The jobs may now run on another plan, whose usage the stop judges.
    if (result.ok) onUsageStopChanged?.();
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

  if (usage === undefined) return;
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
    onUsageStopChanged?.();
    return { ok: true, state: usageState(usage) };
  });
  ipcMain.handle(CH.resumePastUsageStop, async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
    try {
      const windows = await usage.goOn();
      logEvent(db, "usage_go_on", { windows });
    } catch (e) {
      return { ok: false, reason: `The app could not go on past the usage stop: ${e instanceof Error ? e.message : String(e)}` };
    }
    onUsageStopChanged?.();
    return { ok: true };
  });
}

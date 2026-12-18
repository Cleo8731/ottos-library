// Settings' part of the preload bridge (see src/shared/settings.ts).
import type { IpcRenderer } from "electron";
import { SETTINGS_CHANNELS as CH, type SettingsApi } from "../shared/settings.ts";

export function settingsApi(ipc: IpcRenderer): SettingsApi {
  return {
    getSettings: () => ipc.invoke(CH.getSettings),
    getToolInfo: (provider, fresh) => ipc.invoke(CH.getToolInfo, provider, fresh === true),
    readClaudeModels: (fresh) => ipc.invoke(CH.readClaudeModels, fresh === true),
    setDefaultProvider: (provider) => ipc.invoke(CH.setDefaultProvider, provider),
    previewDefaultProvider: (provider) => ipc.invoke(CH.previewDefaultProvider, provider),
    saveJobSetting: (job, model, effort) => ipc.invoke(CH.saveJobSetting, job, model, effort),
    resetJobSetting: (job) => ipc.invoke(CH.resetJobSetting, job),
    getUsage: () => ipc.invoke(CH.getUsage),
    saveUsageLimits: (fiveHour, weekly) => ipc.invoke(CH.saveUsageLimits, fiveHour, weekly),
    readUsageNow: () => ipc.invoke(CH.readUsageNow),
    resumePastUsageStop: () => ipc.invoke(CH.resumePastUsageStop),
    getAdvanced: () => ipc.invoke(CH.getAdvanced),
    setLessonsAhead: (n) => ipc.invoke(CH.setLessonsAhead, n),
    setClassLessonsAhead: (n) => ipc.invoke(CH.setClassLessonsAhead, n),
    setShowRetentionTargets: (on) => ipc.invoke(CH.setShowRetentionTargets, on),
    setAutoLadders: (on) => ipc.invoke(CH.setAutoLadders, on),
  };
}

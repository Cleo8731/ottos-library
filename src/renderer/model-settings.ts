// The model settings as every page sees them (R12): one copy above the pages (lasting.ts). Settings > LLM, the model menu on a
// conversation page and the model named beside a button that starts a conversation all read it, so they always show the same choice, and
// a change made in one place shows in the others at once.
import { useEffect, useState } from "react";
import type { EffortLevel, JobSettingView, ModelOption, ProviderName, SaveSettingResult, SettingsState } from "../shared/settings.ts";
import { useApplyScope } from "./applying.tsx";
import { setLasting, useLasting } from "./lasting.ts";

const KEY = "settings/models";

/** Takes the settings as the main process gave them, after a read or a save. */
export function takeModelSettings(state: SettingsState): void {
  setLasting<SettingsState | null>(KEY, state, null);
}

/** The settings; null until the first read has answered. Each part that shows them reads them again when it opens. */
export function useModelSettings(): SettingsState | null {
  const [state] = useLasting<SettingsState | null>(KEY, null);
  useEffect(() => {
    void window.otto.getSettings().then(takeModelSettings);
  }, []);
  return state;
}

/** Where Settings keeps a change of the default provider while it waits for Apply (applying.tsx). */
export const PROVIDER_DRAFT = "llm/provider";

/**
 * The settings as Settings > LLM shows them: while a change of the default provider waits for Apply, the main process works out
 * where each job would move under it, saving nothing, so the table shows what Apply would do.
 */
export function useModelsShown(): SettingsState | null {
  const saved = useModelSettings();
  const waiting = useApplyScope()?.draft(PROVIDER_DRAFT)?.value as ProviderName | undefined;
  const [preview, setPreview] = useState<SettingsState | null>(null);
  useEffect(() => {
    if (waiting === undefined) return undefined;
    let current = true;
    void window.otto.previewDefaultProvider(waiting).then((s) => current && setPreview(s));
    return () => {
      current = false;
    };
  }, [waiting, saved]);
  return waiting !== undefined && preview?.defaultProvider === waiting ? preview : saved;
}

/** Saves the model and effort of a job. The job's next call uses them, and every page that names the job's model follows. */
export async function saveJobModel(job: string, model: string, effort: EffortLevel): Promise<SaveSettingResult> {
  const result = await window.otto.saveJobSetting(job, model, effort);
  if (result.ok) takeModelSettings(result.state);
  return result;
}

/** Puts a job back on its default model and effort. */
export async function resetJobModel(job: string): Promise<SaveSettingResult> {
  const result = await window.otto.resetJobSetting(job);
  if (result.ok) takeModelSettings(result.state);
  return result;
}

/** Sets the provider every job runs on by default; every page that names a job's model follows. */
export async function saveDefaultProvider(provider: ProviderName): Promise<SaveSettingResult> {
  const result = await window.otto.setDefaultProvider(provider);
  if (result.ok) takeModelSettings(result.state);
  return result;
}

/** A model's plain name ("Opus 5.5"), or its id when the lists do not offer it now. */
export function labelOfModel(models: readonly ModelOption[], id: string): string {
  return models.find((m) => m.id === id)?.label ?? id;
}

/** The effort a job moves to when the model it was on does not offer its level. */
export function effortAfterModelChange(current: EffortLevel, efforts: readonly EffortLevel[]): EffortLevel {
  if (efforts.includes(current)) return current;
  if (efforts.includes("high")) return "high";
  return efforts.at(-1) ?? current;
}

/** The effort levels a job's row offers: its model's own, and the saved level too when the model no longer lists it, so the row says what it is really on. */
export function effortsFor(job: JobSettingView, models: readonly ModelOption[]): EffortLevel[] {
  const efforts = models.find((m) => m.id === job.model)?.efforts ?? (["low", "medium", "high", "xhigh", "max"] as EffortLevel[]);
  return efforts.includes(job.effort) ? [...efforts] : [...efforts, job.effort];
}

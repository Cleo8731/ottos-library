// The model and effort chosen for each job (R12, Settings), kept in the study record. Every
// call reads its job's choice when it starts, so a change takes effect on the next call. A
// job with no saved choice runs on its default from the job table (jobs.ts), on the user's
// default provider (Claude until they choose another), among the models that provider's
// sign-in offers (offered.ts).
import type { StudyDb } from "../db.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { defaultSetting, groupOfJob, JOB_INFO, limitOf, SETTINGS_JOBS, type JobName, type JobSetting, type SettingsJob } from "./jobs.ts";
import { isProviderName, PROVIDERS, type JobGroupId, type JobLimit } from "../../shared/settings.ts";
import { EFFORTS, findModel, isEffort, isModelId, MODELS_KNOWN, providerOf, type Effort, type ModelChoice, type Provider } from "./models.ts";
import { offeredModels } from "./offered.ts";

/** What a call runs on: the model, how hard it thinks, and the provider that runs it. */
export interface ResolvedSetting {
  model: string;
  effort: Effort;
  provider: Provider;
  timeoutMs?: number;
}

interface SettingRow {
  model: string;
  effort: string;
}

/** The job's saved choice, or undefined when the job runs on its default. */
function savedChoice(db: StudyDb, job: JobName): { model: string; effort: Effort } | undefined {
  const row = db.prepare("SELECT model, effort FROM model_settings WHERE job = ?").get(job) as SettingRow | undefined;
  return row !== undefined && isModelId(row.model) && isEffort(row.effort) ? { model: row.model, effort: row.effort } : undefined;
}

/** Where the default provider is kept in `app_options`. */
const DEFAULT_PROVIDER_OPTION = "default_provider";

/** The provider every job runs on unless the user chose a model for the job themselves: Claude until they choose another. */
export function defaultProvider(db: StudyDb): Provider {
  const saved = (db.prepare("SELECT value FROM app_options WHERE name = ?").get(DEFAULT_PROVIDER_OPTION) as { value: string } | undefined)?.value;
  return isProviderName(saved) ? saved : "claude";
}

/**
 * Sets the default provider (the user, 2026-12-10). Every job moves to the provider's model for it. A job the user had set to a model of
 * another provider
 * moves too; a job they had set to one of this provider's models keeps their choice.
 */
export function setDefaultProvider(db: StudyDb, provider: unknown): void {
  if (!isProviderName(provider)) throw new SettingRefused("That is not a provider.");
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(DEFAULT_PROVIDER_OPTION, provider);
    const rows = db.prepare("SELECT job, model, effort FROM model_settings").all() as { job: string; model: string; effort: string }[];
    const offered = offeredModels(db, provider).models;
    for (const row of rows) {
      const keep = providerOf(row.model) === provider && (SETTINGS_JOBS as readonly string[]).includes(row.job);
      const base = keep ? defaultSetting(row.job as JobName, provider, offered) : undefined;
      // A kept choice that is the new default is no choice.
      if (!keep || (base?.model === row.model && base.effort === row.effort)) db.prepare("DELETE FROM model_settings WHERE job = ?").run(row.job);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** The job's default now: on the default provider, among the models its sign-in offers (offered.ts). */
function currentDefault(db: StudyDb, job: JobName, provider: Provider = defaultProvider(db)): JobSetting {
  return defaultSetting(job, provider, offeredModels(db, provider).models);
}

/** The model and effort a call for this job runs on now. settingsView works the same out for every job, for the screen. */
export function resolveSetting(db: StudyDb, job: JobName): ResolvedSetting {
  const base = currentDefault(db, job);
  const chosen = savedChoice(db, job) ?? { model: base.model, effort: base.effort };
  return { ...chosen, provider: providerOf(chosen.model), ...(base.timeoutMs === undefined ? {} : { timeoutMs: base.timeoutMs }) };
}

/** One job as Settings shows it. */
export interface JobChoiceView {
  job: SettingsJob;
  /** A plain name for the job, and one line on what it does. */
  label: string;
  blurb: string;
  /** The header Settings groups the row under. */
  group: JobGroupId;
  model: string;
  effort: Effort;
  /** The job's default, so the screen can show whether the choice differs and what "Default" restores. */
  defaultModel: string;
  defaultEffort: Effort;
  /** What the chosen model cannot do for this job, or null (limitOf, jobs.ts). */
  limit: JobLimit | null;
  /** The same for a model of each provider that has a limit for this job, so the screen's tag follows a choice not yet applied. */
  limitOn: Partial<Record<Provider, JobLimit>>;
}

export function settingsView(db: StudyDb, provider: Provider = defaultProvider(db)): JobChoiceView[] {
  // Under another default provider than the saved one (the table while a change of provider waits for Apply), a job keeps only a
  // choice of that provider's own models, as setDefaultProvider would leave it.
  const moving = provider !== defaultProvider(db);
  return SETTINGS_JOBS.map((job) => {
    const base = currentDefault(db, job, provider);
    const saved = savedChoice(db, job);
    const now = saved !== undefined && (!moving || providerOf(saved.model) === provider) ? saved : { model: base.model, effort: base.effort };
    const limitOn: Partial<Record<Provider, JobLimit>> = {};
    for (const p of PROVIDERS) {
      const limit = limitOf(job, p);
      if (limit !== null) limitOn[p] = limit;
    }
    return { job, ...JOB_INFO[job], group: groupOfJob(job), model: now.model, effort: now.effort, defaultModel: base.model, defaultEffort: base.effort, limit: limitOf(job, providerOf(now.model)), limitOn };
  });
}

export class SettingRefused extends Error {}

/**
 * Saves the user's choice for a job. The model must be a plausible id, and the effort one the
 * model supports when the app knows the model (a tool's model it has not seen is trusted with
 * any level). A choice equal to the default is stored as no choice.
 */
export function saveSetting(db: StudyDb, job: unknown, model: unknown, effort: unknown, clock: Clock = systemClock, offered: readonly ModelChoice[] = MODELS_KNOWN): void {
  if (typeof job !== "string" || !(SETTINGS_JOBS as readonly string[]).includes(job)) throw new SettingRefused("That is not a job you can choose a model for.");
  if (!isModelId(model)) throw new SettingRefused("That is not a model name.");
  if (!isEffort(effort)) throw new SettingRefused(`The effort must be one of ${EFFORTS.join(", ")}.`);
  const known = findModel(offered, model);
  if (known !== undefined && !known.efforts.includes(effort)) throw new SettingRefused(`${model} does not offer the effort "${effort}".`);
  if (providerOf(model) === "claude" && effort === "ultra") throw new SettingRefused("Claude's models do not offer the effort \"ultra\".");
  const base = currentDefault(db, job as JobName);
  if (model === base.model && effort === base.effort) {
    resetSetting(db, job);
    return;
  }
  db.prepare(
    `INSERT INTO model_settings (job, model, effort, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (job) DO UPDATE SET model = excluded.model, effort = excluded.effort, updated_at = excluded.updated_at`,
  ).run(job, model, effort, timestamp(clock()));
}

/** Puts the job back on its default. */
export function resetSetting(db: StudyDb, job: unknown): void {
  if (typeof job !== "string" || !(SETTINGS_JOBS as readonly string[]).includes(job)) throw new SettingRefused("That is not a job you can choose a model for.");
  db.prepare("DELETE FROM model_settings WHERE job = ?").run(job);
}

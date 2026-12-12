// The models each provider's sign-in offers, as the provider last said, kept in the study record's `app_options` (the user,
// 2026-12-11). The model menus list them, and each job's default is the newest model of its family among them (jobs.ts,
// `defaultSetting`). Keeping the last answer means the defaults stay the same between starts, and a provider that cannot answer for a
// while (signed out, offline) leaves its last list in place instead of the app's own.
import type { StudyDb } from "../db.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { EFFORTS, isModelId, KNOWN_BY_PROVIDER, providerOf, type ModelChoice, type Provider } from "./models.ts";

/** One provider's list, and whether the provider itself gave it. */
export interface OfferedList {
  models: readonly ModelChoice[];
  /** False while the provider has never answered: `models` is then the app's own list (models.ts). */
  fromSignIn: boolean;
}

const optionName = (provider: Provider): string => `offered_models_${provider}`;

/** The provider's list as it last said, or the app's own list when it never has (or what was kept cannot be read). */
export function offeredModels(db: StudyDb, provider: Provider): OfferedList {
  const value = (db.prepare("SELECT value FROM app_options WHERE name = ?").get(optionName(provider)) as { value: string } | undefined)?.value;
  const kept = value === undefined ? [] : readKept(value, provider);
  return kept.length > 0 ? { models: kept, fromSignIn: true } : { models: KNOWN_BY_PROVIDER[provider], fromSignIn: false };
}

/** Every provider's list. */
export function allOffered(db: StudyDb): Record<Provider, OfferedList> {
  return { claude: offeredModels(db, "claude"), codex: offeredModels(db, "codex"), gemini: offeredModels(db, "gemini") };
}

/** Keeps what a provider said its sign-in offers. An empty list is no answer and changes nothing. */
export function keepOffered(db: StudyDb, provider: Provider, models: readonly ModelChoice[], clock: Clock = systemClock): void {
  const own = models.filter((m) => providerOf(m.id) === provider);
  if (own.length === 0) return;
  const value = JSON.stringify({ readAt: timestamp(clock()), models: own.map((m) => ({ id: m.id, label: m.label, efforts: m.efforts })) });
  db.prepare("INSERT INTO app_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(optionName(provider), value);
}

/** The models in a kept value, each checked as a model the app may ask for; anything else is left out. */
function readKept(value: string, provider: Provider): ModelChoice[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  const models = (parsed as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  const out: ModelChoice[] = [];
  for (const m of models as Record<string, unknown>[]) {
    const id = m?.["id"];
    if (!isModelId(id) || providerOf(id) !== provider) continue;
    const efforts = Array.isArray(m["efforts"]) ? EFFORTS.filter((e) => (m["efforts"] as unknown[]).includes(e)) : [];
    if (efforts.length === 0) continue;
    const label = typeof m["label"] === "string" && m["label"] !== "" ? m["label"] : id;
    out.push({ id, label, provider, efforts });
  }
  return out;
}

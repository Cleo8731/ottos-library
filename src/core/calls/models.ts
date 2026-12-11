// The models a job can run on, and which provider runs each (R12): Claude through the Agent
// SDK, OpenAI's models through the Codex command-line tool, or Google's through the Antigravity
// command-line tool (`agy`). A model's id tells the provider: Claude's ids start with "claude-",
// Gemini's with "gemini-", and every other id is a Codex model.
import { providerOfModel, type ProviderName } from "../../shared/settings.ts";

/** The levels of thinking effort a model may offer; each model supports some of them. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const;
export type Effort = (typeof EFFORTS)[number];

export type Provider = ProviderName;

export interface ModelChoice {
  /** The id the provider is asked for. */
  id: string;
  /** What the Settings screen shows. */
  label: string;
  provider: Provider;
  /** The effort levels the model supports, lowest first. */
  efforts: readonly Effort[];
}

const CLAUDE_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** Claude's models for the Settings screen (their effort levels are the ones the Agent SDK reports). */
export const CLAUDE_MODELS: readonly ModelChoice[] = [
  { id: "claude-fable-5-2", label: "Fable 5.2", provider: "claude", efforts: CLAUDE_EFFORTS },
  { id: "claude-opus-5-5", label: "Opus 5.5", provider: "claude", efforts: CLAUDE_EFFORTS },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5", provider: "claude", efforts: CLAUDE_EFFORTS },
  { id: "claude-haiku-5-5", label: "Haiku 5.5", provider: "claude", efforts: CLAUDE_EFFORTS },
];

const CODEX_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max", "ultra"];
const CODEX_EFFORTS_NO_ULTRA: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * The Codex models known when this was written (from `codex debug models`). The Settings
 * screen asks Codex for the list the user's sign-in offers and uses this one only when
 * Codex does not answer.
 */
export const CODEX_MODELS_KNOWN: readonly ModelChoice[] = [
  { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-6.1-sol", label: "GPT-6.1-Sol", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-6-astra", label: "GPT-6-Astra", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-6-sol", label: "GPT-6-Sol", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-6-luna", label: "GPT-6-Luna", provider: "codex", efforts: CODEX_EFFORTS_NO_ULTRA },
  { id: "gpt-5.6-sol", label: "GPT-5.6-Sol", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-5.6-terra", label: "GPT-5.6-Terra", provider: "codex", efforts: CODEX_EFFORTS },
  { id: "gpt-5.6-luna", label: "GPT-5.6-Luna", provider: "codex", efforts: CODEX_EFFORTS_NO_ULTRA },
];

const GEMINI_EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh"];

/**
 * The Gemini models known when this was written (Antigravity's models page, 2026-12-10). Antigravity names a model and its effort
 * in one word ("gemini-4-neon-high"); the app keeps the two apart, as it does for the other providers, and joins them for the
 * command line (`agySlug`). The Settings screen asks `agy models` for the list the user's sign-in offers: a free Google plan
 * offers Hydrogen only.
 */
export const GEMINI_MODELS_KNOWN: readonly ModelChoice[] = [
  { id: "gemini-4-neon", label: "Gemini 4 Neon", provider: "gemini", efforts: GEMINI_EFFORTS },
  { id: "gemini-4-carbon", label: "Gemini 4 Carbon", provider: "gemini", efforts: GEMINI_EFFORTS },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "gemini", efforts: GEMINI_EFFORTS },
];

/** Every model the app knows without asking a tool. */
export const MODELS_KNOWN: readonly ModelChoice[] = [...CLAUDE_MODELS, ...CODEX_MODELS_KNOWN, ...GEMINI_MODELS_KNOWN];

export const providerOf = providerOfModel;

/** The word Antigravity knows a model at an effort by: "gemini-4-neon" at "high" is "gemini-4-neon-high". */
export const agySlug = (model: string, effort: Effort): string => `${model}-${effort}`;

/**
 * The models `agy models` lists: one line for each model at each effort, the word then a tab then the name
 * ("gemini-4-hydrogen-high	Gemini 4 Hydrogen (High)"). Only Gemini's models are taken (Antigravity can offer other makers'
 * too, which the app reaches through their own tools), and only the ones named with an effort. Returns an empty list for text
 * that holds none.
 */
export function parseAgyModels(text: string): ModelChoice[] {
  const out = new Map<string, { label: string; efforts: Set<Effort> }>();
  for (const line of text.split(/\r?\n/)) {
    const [slug, name] = line.split("\t").map((part) => part.trim());
    const found = /^(gemini-[a-z0-9.-]+)-(low|medium|high|xhigh|max)$/.exec(slug ?? "");
    if (found === null) continue;
    const id = found[1] as string;
    if (!isModelId(id)) continue;
    const entry = out.get(id) ?? { label: (name ?? "").replace(/\s*\([^)]*\)\s*$/, "") || id, efforts: new Set<Effort>() };
    entry.efforts.add(found[2] as Effort);
    out.set(id, entry);
  }
  return [...out].map(([id, m]) => ({ id, label: m.label, provider: "gemini" as const, efforts: EFFORTS.filter((e) => m.efforts.has(e)) }));
}

/**
 * The newest model of a family in a list: of the ids that end in the family's word ("astra", "neon"), the one with the highest
 * version number ("gpt-6.2-astra" before "gpt-6-astra"). Undefined when the list holds none.
 */
export function latestModel(list: readonly ModelChoice[], family: string): ModelChoice | undefined {
  const version = (id: string): number[] => (/-(\d+(?:\.\d+)*)-/.exec(id)?.[1] ?? "0").split(".").map(Number);
  let best: ModelChoice | undefined;
  for (const m of list) {
    if (!m.id.endsWith(`-${family}`)) continue;
    if (best === undefined) {
      best = m;
      continue;
    }
    const a = version(m.id);
    const b = version(best.id);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] ?? 0) === (b[i] ?? 0)) continue;
      if ((a[i] ?? 0) > (b[i] ?? 0)) best = m;
      break;
    }
  }
  return best;
}

/** The effort a model runs at when asked for `effort`: that level when the model offers it, else the highest level it offers below it. */
export function effortOn(model: ModelChoice, effort: Effort): Effort {
  if (model.efforts.includes(effort)) return effort;
  const below = EFFORTS.slice(0, EFFORTS.indexOf(effort)).filter((e) => model.efforts.includes(e));
  return below.at(-1) ?? model.efforts[0] ?? effort;
}

/** A model id the app may pass to a command line: letters, digits, dots, dashes and underscores. */
export const isModelId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);

export const isEffort = (v: unknown): v is Effort => typeof v === "string" && (EFFORTS as readonly string[]).includes(v);

/**
 * The models Codex lists as offered (`codex debug models`, as JSON): the ones it shows to
 * the user, with the effort levels each supports. Returns an empty list for text that is
 * not that catalogue.
 */
export function parseCodexCatalog(text: string): ModelChoice[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const models = (parsed as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  const out: ModelChoice[] = [];
  for (const m of models as Record<string, unknown>[]) {
    const id = m["slug"];
    if (!isModelId(id) || m["visibility"] !== "list") continue;
    const levels = Array.isArray(m["supported_reasoning_levels"]) ? (m["supported_reasoning_levels"] as { effort?: unknown }[]).map((l) => l.effort).filter(isEffort) : [];
    const label = typeof m["display_name"] === "string" && m["display_name"] !== "" ? m["display_name"] : id;
    out.push({ id, label, provider: "codex", efforts: levels.length > 0 ? levels : CODEX_EFFORTS });
  }
  return out;
}

/** The model's entry among these choices, or undefined for a model the list does not know. */
export function findModel(choices: readonly ModelChoice[], id: string): ModelChoice | undefined {
  return choices.find((m) => m.id === id);
}

// Settings (R12): which model, at what effort, does each job. This is what the window and
// the main process agree on; both import it, so a change shows as a type error on both sides.

/** The levels of effort, lowest first; each model offers some of them. */
export type EffortLevel = "low" | "medium" | "high" | "xhigh" | "max" | "ultra";

/** How the screen names each effort level. */
export const EFFORT_LABEL: Record<EffortLevel, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra",
};

/**
 * Who runs a model. "claude" is Claude through the Agent SDK; "codex" is ChatGPT's models through the Codex command-line tool;
 * "gemini" is Google's models through the Antigravity command-line tool (`agy`).
 */
export type ProviderName = "claude" | "codex" | "gemini";

/** The providers in the order every screen lists them. */
export const PROVIDERS: readonly ProviderName[] = ["claude", "codex", "gemini"];

/** How the screen names each provider: by the account the user has, not by the tool that reaches it. */
export const PROVIDER_LABEL: Record<ProviderName, string> = { claude: "Claude", codex: "ChatGPT", gemini: "Gemini" };

/** The tool that reaches each of the two providers the app does not carry itself, as its maker names it. */
export const TOOL_LABEL: Record<ToolProvider, string> = { codex: "Codex", gemini: "Antigravity" };

/** The page of its maker where each tool is found and installed. */
export const TOOL_SITE: Record<ToolProvider, string> = { codex: "https://developers.openai.com/codex/cli", gemini: "https://antigravity.google/" };

/** The command that signs each tool in, typed in a terminal. */
export const TOOL_SIGN_IN: Record<ToolProvider, string> = { codex: "codex login", gemini: "agy login" };

export const isProviderName = (v: unknown): v is ProviderName => typeof v === "string" && (PROVIDERS as readonly string[]).includes(v);

/** Which provider runs a model: Claude's ids start with "claude-", Gemini's with "gemini-", and every other id is a Codex model. */
export const providerOfModel = (id: string): ProviderName => (id.startsWith("claude-") ? "claude" : id.startsWith("gemini-") ? "gemini" : "codex");

/**
 * The name a model's maker gives it, read from its id, for the two makers whose ids follow one pattern: "claude-opus-4-8" is
 * "Opus 4.8", "claude-sonnet-5" is "Sonnet 5", "claude-haiku-4-5-20251001" is "Haiku 4.5" (the date at the end is the release,
 * not part of the name), and "gemini-4-neon" is "Gemini 4 Neon". Undefined for any other id: ChatGPT's names do not follow their
 * ids one way ("GPT-6.1 Terra", "GPT-6.2-Sol").
 */
export function nameFromModelId(id: string): string | undefined {
  const word = (w: string): string => `${w.charAt(0).toUpperCase()}${w.slice(1)}`;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (claude !== null) return `${word(claude[1] as string)} ${claude[2]}${claude[3] === undefined ? "" : `.${claude[3]}`}`;
  const gemini = /^gemini-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(id);
  if (gemini !== null) return `Gemini ${gemini[1]} ${word(gemini[2] as string)}`;
  return undefined;
}

/** A model the user can pick for a job. */
export interface ModelOption {
  id: string;
  label: string;
  provider: ProviderName;
  /** The effort levels this model supports, lowest first. */
  efforts: EffortLevel[];
}

/** The headers Settings > Models groups its rows under, by the mode each job serves (RD-47), in the order shown. */
export const JOB_GROUPS = [
  { id: "library", label: "Library" },
  { id: "learn", label: "Learn" },
  { id: "review", label: "Review" },
  { id: "practice", label: "Practice" },
] as const;
export type JobGroupId = (typeof JOB_GROUPS)[number]["id"];

/** One job as the screen shows it. */
export interface JobSettingView {
  /** The job's name in the call layer. */
  job: string;
  /** A plain name for the job, such as "Note writing". */
  label: string;
  /** One line on what the job does. */
  blurb: string;
  /** The header the row sits under in Settings > Models: the mode its work serves. */
  group: JobGroupId;
  model: string;
  effort: EffortLevel;
  defaultModel: string;
  defaultEffort: EffortLevel;
  /** What the chosen model cannot do for this job, or null: a word tag for the job's row, and the sentence behind it. */
  limit: JobLimit | null;
  /** What a model of each provider cannot do for this job, for the providers with a limit: the row's tag follows a model chosen but not yet applied. */
  limitOn?: Partial<Record<ProviderName, JobLimit>>;
}

/** A real limit of a provider's models for one kind of job, said where that job's model is chosen. */
export interface JobLimit {
  tag: string;
  about: string;
}

/** A provider reached through a command-line tool the user installs and signs in to themselves. */
export type ToolProvider = "codex" | "gemini";

/** Whether a tool can run. */
export type ToolState = "checking" | "ready" | "not_installed" | "signed_out";

export interface ToolInfo {
  state: ToolState;
  /** The models the tool offers this sign-in; the app's own list while the tool has not said. */
  models: ModelOption[];
  /**
   * The names of the models that jobs are set to and this sign-in does not offer (a plan that leaves a model out), each once.
   * Empty while the tool has not said what it offers.
   */
  notOffered: string[];
}

export interface SettingsState {
  jobs: JobSettingView[];
  /** Each provider's models: what its sign-in offers as it last said, and the app's own list until it has said. */
  models: ModelOption[];
  /** The models a job is set to that its provider's sign-in does not offer: known to the app, so the job's row can name them. */
  notOffered: ModelOption[];
  /** The provider every job runs on unless the user chose a model for the job themselves. */
  defaultProvider: ProviderName;
}

export type SaveSettingResult = { ok: true; state: SettingsState } | { ok: false; reason: string };

/** One window of a plan's usage, as the newest reading has it. */
export interface UsageWindowView {
  /** Whose plan the window is of. */
  provider: ProviderName;
  /** A sentence-ready name: "5-hour window", "weekly window", "weekly Fable window". */
  label: string;
  /** Percent of the window used. */
  percent: number;
  /** When the window resets, ISO 8601 in UTC; null when not known. */
  resetsAt: string | null;
  /** When this window was read, ISO 8601 in UTC. */
  readAt: string;
}

/** What one kind of Claude call has used so far, on average, with how many calls the average rests on. */
export interface UsageCostView {
  job: string;
  /** "A note", "A course plan or refine" or "A lesson". */
  label: string;
  /** What to call the calls it rests on: "note" and "notes". */
  noun: [one: string, many: string];
  /** Calls with a reading. */
  calls: number;
  /** Null when no call had a reading of this window. `percent` is null when the calls together moved the window by less than the readings can show. */
  fiveHour: { calls: number; percent: number | null } | null;
  weekly: { calls: number; percent: number | null } | null;
}

/** The usage stop's settings and the readings behind it, for the Settings screen. */
export interface UsageState {
  /** The percents at which the app stops starting new work on a provider's plan. */
  limits: { fiveHour: number; weekly: number };
  /** The percents it starts with, so the screen can say what "default" is. */
  defaults: { fiveHour: number; weekly: number };
  /** The newest readings' windows, of every provider a job is set to; empty when no usage has been read. */
  windows: UsageWindowView[];
  /** The providers a job is set to now, in the screens' order: the ones whose usage the app reads. */
  providers: ProviderName[];
  /** Why a provider's usage could not be read, in a sentence each; empty when every one could. */
  problems: { provider: ProviderName; text: string }[];
  costs: UsageCostView[];
}

export type SaveUsageLimitsResult = { ok: true; state: UsageState } | { ok: false; reason: string };

/** The choices in Settings > Advanced. */
export interface AdvancedOptions {
  /** How many lessons Learn keeps written ahead of the user in the courses it teaches (2 by default). 0 writes a lesson only when the user asks. */
  lessonsAhead: number;
  /** The same in courses learned in class (0 by default): their class teaches them, so their lessons are written only when asked. */
  classLessonsAhead: number;
  /** Adds the number beside each level of preparation, course priority and skip notice (RD-56). "Why" always shows the numbers. */
  showRetentionTargets: boolean;
  /** Whether a section's Practice ladders are planned in the background as the user studies (on by default). Off, only when asked. */
  autoLadders: boolean;
}

/** The settings part of the bridge between the window and the main process. `OttoApi` extends this. */
export interface SettingsApi {
  getSettings(): Promise<SettingsState>;
  /**
   * Asks a tool whether it is installed and signed in, and which models it offers. This starts the tool, so it takes a moment, and
   * the answer is kept for half a minute; `fresh` asks the tool again whatever the last answer's age.
   */
  getToolInfo(provider: ToolProvider, fresh?: boolean): Promise<ToolInfo>;
  /**
   * Asks Claude which models the sign-in offers, keeps the answer, and gives the settings with it: the list, and each job's default as
   * the newest model of its family. No prompt is sent. Like `getToolInfo` it takes a moment, and an answer is kept for half a minute.
   */
  readClaudeModels(fresh?: boolean): Promise<SettingsState>;
  /**
   * Sets the provider every job runs on by default. A job the user set to a model of another provider goes back to its default;
   * a job they set to one of this provider's models keeps it.
   */
  setDefaultProvider(provider: ProviderName): Promise<SaveSettingResult>;
  /** The settings as they would be with `provider` the default, saving nothing: Settings shows it while the change waits for Apply. */
  previewDefaultProvider(provider: ProviderName): Promise<SettingsState>;
  /** Saves the model and effort for a job; the next call for the job uses them. */
  saveJobSetting(job: string, model: string, effort: EffortLevel): Promise<SaveSettingResult>;
  /** Puts a job back on its default. */
  resetJobSetting(job: string): Promise<SaveSettingResult>;
  /** The usage stop's percents, the newest readings and what each kind of call costs. Reads the usage again when the newest reading is old; no prompt is sent to any model. */
  getUsage(): Promise<UsageState>;
  /** Saves the two percents at which the app stops starting new work. */
  saveUsageLimits(fiveHour: number, weekly: number): Promise<SaveUsageLimitsResult>;
  /** Reads the usage now, whatever the newest reading's age. */
  readUsageNow(): Promise<UsageState>;
  /**
   * Resume now: the app's background work (notes, lessons, Review questions, Practice items and ladders) goes on past the usage stop
   * until the window that holds it resets. Never rejects.
   */
  resumePastUsageStop(): Promise<{ ok: true } | { ok: false; reason: string }>;
  getAdvanced(): Promise<AdvancedOptions>;
  /** Turns manual note writing (Write more now on Home) on or off. */
  /** Sets how many lessons are written ahead: a whole number from 0 up. Anything else leaves it as it was. */
  setLessonsAhead(n: number): Promise<AdvancedOptions>;
  /** The same for courses learned in class. */
  setClassLessonsAhead(n: number): Promise<AdvancedOptions>;
  /** Turns "Show retention targets" on or off. */
  setShowRetentionTargets(on: boolean): Promise<AdvancedOptions>;
  /** Turns "Plan practice ladders automatically" on or off. */
  setAutoLadders(on: boolean): Promise<AdvancedOptions>;
}

export const SETTINGS_CHANNELS = {
  getSettings: "otto:get-settings",
  getToolInfo: "otto:get-tool-info",
  readClaudeModels: "otto:read-claude-models",
  setDefaultProvider: "otto:set-default-provider",
  previewDefaultProvider: "otto:preview-default-provider",
  saveJobSetting: "otto:save-job-setting",
  resetJobSetting: "otto:reset-job-setting",
  getUsage: "otto:get-usage",
  saveUsageLimits: "otto:save-usage-limits",
  readUsageNow: "otto:read-usage-now",
  resumePastUsageStop: "otto:resume-past-usage-stop",
  getAdvanced: "otto:get-advanced",
  setLessonsAhead: "otto:set-lessons-ahead",
  setClassLessonsAhead: "otto:set-class-lessons-ahead",
  setShowRetentionTargets: "otto:set-show-retention-targets",
  setAutoLadders: "otto:set-auto-ladders",
} as const;

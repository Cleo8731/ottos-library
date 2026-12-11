// A plan's usage as the app keeps it: a list of windows, each with the percent of it used and when
// it resets. ChatGPT's and Gemini's windows are read in tool-usage.ts. Two sources fill Claude's,
// and both are read here into the same shape:
//
// 1. The Agent SDK's usage method (`Query.usage_EXPERIMENTAL_...`), which gives every window at
//    once as percents from 0 to 100 (read in usage-reader.ts, without sending any prompt).
// 2. The `rate_limit_event` message a running call receives. Its `utilization` is a FRACTION of the
//    window, 0 to 1 (the SDK's own text: "the fraction of the window used"; its command turns it
//    into a percent by multiplying by 100), and `resetsAt` is epoch seconds. It names only the
//    window that is limiting at that moment, so it updates one window, not all of them.
import type { SDKControlGetUsageResponse, SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";
import { providerOfModel, type ProviderName } from "../../shared/settings.ts";

/** What a window covers: the 5-hour window, or one of the weekly windows. */
export type WindowKind = "five_hour" | "weekly";

export interface UsageWindow {
  /** A stable name: "five_hour", "seven_day", "seven_day_oauth_apps", "seven_day_opus", "seven_day_sonnet", or "model:<name>"; another provider's start with its name ("codex:weekly"). */
  id: string;
  /** Whose plan the window is of; Claude's when absent. */
  provider?: ProviderName;
  /** How a sentence names it: "5-hour window", "weekly window", "weekly Fable window". */
  label: string;
  kind: WindowKind;
  /** For a window of one model family (Opus, Sonnet, or a named model such as Fable): the lower-case word that the model's id holds. Null for a window that every Claude job counts against. */
  family: string | null;
  /** Percent of the window used, 0 to 100 (a window can run a little over 100). */
  percent: number;
  /** When the window resets, ISO 8601 in UTC; null when the source did not say. */
  resetsAt: string | null;
  /** When this window was read, ISO 8601 in UTC. */
  at: string;
}

/** The part of the SDK's usage answer this app reads. */
export type RawUsage = Pick<SDKControlGetUsageResponse, "rate_limits_available" | "rate_limits">;

type RawWindow = { utilization: number | null; resets_at: string | null } | null | undefined;

const isPercent = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** The windows the SDK's usage answer holds, all stamped with `at`; null when plan limits do not apply (an API key, for example). */
export function windowsFromUsage(raw: RawUsage, at: string): UsageWindow[] | null {
  if (!raw.rate_limits_available || raw.rate_limits === null || raw.rate_limits === undefined) return null;
  const limits = raw.rate_limits;
  const out: UsageWindow[] = [];
  const add = (w: RawWindow, id: string, label: string, kind: WindowKind, family: string | null): void => {
    if (w === null || w === undefined || !isPercent(w.utilization)) return;
    out.push({ id, label, kind, family, percent: w.utilization, resetsAt: isoOrNull(w.resets_at), at });
  };
  add(limits.five_hour, "five_hour", "5-hour window", "five_hour", null);
  add(limits.seven_day, "seven_day", "weekly window", "weekly", null);
  add(limits.seven_day_oauth_apps, "seven_day_oauth_apps", "weekly window for apps", "weekly", null);
  add(limits.seven_day_opus, "seven_day_opus", "weekly Opus window", "weekly", "opus");
  add(limits.seven_day_sonnet, "seven_day_sonnet", "weekly Sonnet window", "weekly", "sonnet");
  // A per-model weekly window the server names (for example "Fable"): it counts against the jobs whose model id holds that word.
  for (const m of limits.model_scoped ?? []) {
    const name = m.display_name.trim();
    if (name === "") continue;
    add(m, `model:${name.toLowerCase()}`, `weekly ${name} window`, "weekly", name.toLowerCase());
  }
  return out.length === 0 ? null : out;
}

/**
 * The windows one `rate_limit_event` updates. The event's top-level fields describe the limiting
 * window; the SDK's internal `unifiedWindows` field, when it is there, also gives the 5-hour and
 * weekly windows. Only windows the app knows how to name are taken; the "overage" and
 * "seven_day_overage_included" windows are left out because they do not say which model they cover.
 */
export function windowsFromEvent(info: SDKRateLimitInfo, at: string): UsageWindow[] {
  const out = new Map<string, UsageWindow>();
  const put = (id: "five_hour" | "seven_day" | "seven_day_opus" | "seven_day_sonnet", fraction: unknown, resetsAtSeconds: unknown): void => {
    if (!isPercent(fraction)) return;
    const resetsAt = typeof resetsAtSeconds === "number" && Number.isFinite(resetsAtSeconds) ? new Date(resetsAtSeconds * 1000).toISOString() : null;
    const percent = Math.round(fraction * 1000) / 10;
    if (id === "five_hour") out.set(id, { id, label: "5-hour window", kind: "five_hour", family: null, percent, resetsAt, at });
    else if (id === "seven_day") out.set(id, { id, label: "weekly window", kind: "weekly", family: null, percent, resetsAt, at });
    else out.set(id, { id, label: id === "seven_day_opus" ? "weekly Opus window" : "weekly Sonnet window", kind: "weekly", family: id === "seven_day_opus" ? "opus" : "sonnet", percent, resetsAt, at });
  };
  const unified = (info as { unifiedWindows?: Record<string, { utilization?: unknown; resetsAt?: unknown } | undefined> }).unifiedWindows;
  if (typeof unified === "object" && unified !== null) {
    for (const id of ["five_hour", "seven_day"] as const) put(id, unified[id]?.utilization, unified[id]?.resetsAt);
  }
  const type = info.rateLimitType;
  if (type === "five_hour" || type === "seven_day" || type === "seven_day_opus" || type === "seven_day_sonnet") put(type, info.utilization, info.resetsAt);
  return [...out.values()];
}

/** Whether a window counts against a job on this model: a job counts the overall windows of its own provider's plan, and a model's own weekly window counts only for that model's family. */
export function appliesTo(w: UsageWindow, model: string): boolean {
  if ((w.provider ?? "claude") !== providerOfModel(model)) return false;
  return w.family === null || model.toLowerCase().includes(w.family);
}

/** A percent as text for a sentence: "91", or "90.5" when it has a decimal. */
export function percentText(p: number): string {
  return String(Math.round(p * 10) / 10);
}

/** A time as the user reads it: "3:40 PM" today, or with the weekday ("Sunday 8:00 AM") when it is on another day. */
export function whenText(at: Date, now: Date): string {
  const sameDay = at.toDateString() === now.toDateString();
  return at.toLocaleString([], sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", hour: "numeric", minute: "2-digit" });
}

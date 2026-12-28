// Why a call failed in a way retrying won't fix (M12.10): signed out, an account problem,
// the plan's usage limit (with its reset time if the provider gives one), or the provider
// unreachable. The reason is named from the provider's own error, so a screen can say why and
// what to do. Claude's come from the Agent SDK's messages (below); Codex's and Gemini's are read
// from their command-line tools' error text (tool-call.ts).
import type { SDKAssistantMessageError, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { NO_CALLS_MESSAGE } from "./no-calls.ts";
import { SIGN_IN_WHERE } from "../../shared/sign-in.ts";
import { TOOL_LABEL, TOOL_SIGN_IN, type ToolProvider } from "../../shared/settings.ts";
import type { Provider } from "./models.ts";

export type OutageReason = "signed_out" | "account_problem" | "usage_limit" | "unreachable";

export interface Outage {
  why: OutageReason;
  /** The error text the SDK gave, for the log. */
  detail: string;
  /** When the plan's usage limit resets, as ISO 8601 in UTC; only for "usage_limit", and only if known. */
  resetsAt?: string;
  /** Who failed; Claude when absent. */
  provider?: Provider;
  /** For Codex or Gemini and "signed_out": the provider's command-line tool is not on this computer at all. */
  notInstalled?: boolean;
  /** The call was refused before it was sent, because OTTO_NO_CALLS=1 switches every model call off (no-calls.ts). */
  switchedOff?: boolean;
}

/** What the SDK's messages said about how a call failed, gathered as they arrive. */
export interface CallFacts {
  /** The error kind on the main thread's assistant message (the last one seen). */
  errorKind?: SDKAssistantMessageError;
  /** The SDK retried an API error during the call. */
  apiRetry?: boolean;
  /** The plan's rate limit was rejected; `resetsAt` is epoch seconds when known. */
  rateLimit?: { resetsAt?: number };
  /** The model process ended before it gave a result. */
  processEnded?: boolean;
}

const SIGNED_OUT_KINDS: readonly string[] = ["authentication_failed", "oauth_org_not_allowed", "cloud_credential_error"];
const ACCOUNT_KINDS: readonly string[] = ["account_on_hold", "verification_required", "billing_error"];

/** Reads one SDK message into the facts, without changing the old facts. */
export function noteMessage(facts: CallFacts, m: SDKMessage): CallFacts {
  if (m.type === "assistant") {
    return m.parent_tool_use_id === null && m.error !== undefined ? { ...facts, errorKind: m.error } : facts;
  }
  if (m.type === "system" && m.subtype === "api_retry") return { ...facts, apiRetry: true };
  if (m.type === "rate_limit_event" && m.rate_limit_info.status === "rejected") {
    const resetsAt = m.rate_limit_info.resetsAt;
    return { ...facts, rateLimit: resetsAt === undefined ? {} : { resetsAt } };
  }
  return facts;
}

/**
 * The outage a failed call shows, or undefined when it is another kind of failure.
 * `error` is the call's error text; only a call that ended on an error has an outage.
 */
export function outageOf(facts: CallFacts, error: string | undefined): Outage | undefined {
  if (error === undefined) return undefined;
  const kind = facts.errorKind;
  if (kind !== undefined && SIGNED_OUT_KINDS.includes(kind)) return { why: "signed_out", detail: error };
  if (kind !== undefined && ACCOUNT_KINDS.includes(kind)) return { why: "account_problem", detail: error };
  if (kind === "rate_limit" && facts.rateLimit !== undefined) {
    const resetsAt = facts.rateLimit.resetsAt;
    return { why: "usage_limit", detail: error, ...(resetsAt === undefined ? {} : { resetsAt: new Date(resetsAt * 1000).toISOString() }) };
  }
  // Claude Code's own wording when it has no login; it can arrive without a typed error kind.
  if (/not logged in|please run \/login/i.test(error)) return { why: "signed_out", detail: error };
  // An API error the SDK already retried, or a model process that ended with nothing to show.
  if (facts.processEnded === true || (facts.apiRetry === true && kind !== undefined)) return { why: "unreachable", detail: error };
  return undefined;
}

/** A plain sentence for the screen: what happened and what the user can do. */
export function describeOutage(o: Outage): string {
  if (o.switchedOff === true) return NO_CALLS_MESSAGE;
  if (o.provider === "codex" || o.provider === "gemini") return describeToolOutage(o, o.provider);
  switch (o.why) {
    case "signed_out":
      return `Claude is signed out. ${SIGN_IN_WHERE}, then try again.`;
    case "account_problem":
      return "Your Claude account needs attention (billing, verification or a hold). Check it at claude.ai, then try again.";
    case "usage_limit":
      return o.resetsAt === undefined
        ? "You have reached your Claude plan's usage limit. The app does not know when it resets; try again later."
        : `You have reached your Claude plan's usage limit. It resets at ${new Date(o.resetsAt).toLocaleString()}.`;
    case "unreachable":
      return "Claude could not be reached. Check your internet connection, then try again.";
  }
}

/** How long to wait after a usage limit whose reset time is not known. */
export const UNKNOWN_RESET_WAIT_MS = 30 * 60_000;
/** How long to wait after a sign-in, account or connection problem before trying again. */
export const OUTAGE_WAIT_MS = 10 * 60_000;

/**
 * How long work that goes on by itself waits for an outage to end, and what the page says meanwhile. `now` and `until` are times in
 * milliseconds. In a copy of the app with its model calls switched off there is nothing to wait for: `until` is null.
 */
export function outagePause(outage: Outage, now: number): { until: number | null; text: string } {
  if (outage.switchedOff === true) return { until: null, text: describeOutage(outage) };
  const reset = outage.resetsAt === undefined ? Number.NaN : Date.parse(outage.resetsAt);
  const known = reset > now;
  const until = outage.why !== "usage_limit" ? now + OUTAGE_WAIT_MS : known ? reset : now + UNKNOWN_RESET_WAIT_MS;
  const time = new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const next = outage.why !== "usage_limit" ? `The app will try again at ${time}.` : `Writing ${known ? "continues by itself after that" : `tries again at ${time}`}.`;
  return { until, text: `${describeOutage(outage)} ${next}` };
}

const OTHER_MODEL = "Or choose another model for this job in Settings.";

/** The account each tool signs in with, and where the user looks after it. */
const TOOL_ACCOUNT: Record<ToolProvider, { account: string; plan: string; site: string }> = {
  codex: { account: "ChatGPT account", plan: "ChatGPT plan's usage limit for Codex", site: "chatgpt.com" },
  gemini: { account: "Google account", plan: "Google plan's usage limit for Gemini", site: "antigravity.google" },
};

function describeToolOutage(o: Outage, provider: ToolProvider): string {
  const tool = TOOL_LABEL[provider];
  const { account, plan, site } = TOOL_ACCOUNT[provider];
  switch (o.why) {
    case "signed_out":
      return o.notInstalled === true
        ? `${tool} is not installed on this computer, so this job cannot run. Install ${tool} and sign in, then try again. ${OTHER_MODEL}`
        : `${tool} is not signed in with your ${account}. Open a terminal, run \`${TOOL_SIGN_IN[provider]}\`, then try again. ${OTHER_MODEL}`;
    case "account_problem":
      return `Your ${account} needs attention (billing, verification or a hold). Check it at ${site}, then try again. ${OTHER_MODEL}`;
    case "usage_limit":
      return o.resetsAt === undefined
        ? `You have reached your ${plan}. The app does not know when it resets; try again later.`
        : `You have reached your ${plan}. It resets at ${new Date(o.resetsAt).toLocaleString()}.`;
    case "unreachable":
      return `${tool} could not be reached. Check your internet connection, then try again.`;
  }
}

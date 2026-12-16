// A model that would not do the job (outcome "declined"): how a Claude call learns of it, and the sentence every page shows
// for it. The sentence names the model, its reason and what the user can do, so each job's own failure line can show it as
// it is. The app never sends a declined request again by itself (the user, 2026-12-16, chose this fix).
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { nameFromModelId } from "../../shared/settings.ts";
import type { Declined, Fallback } from "./call-types.ts";
import { JOB_INFO, SETTINGS_JOBS, type JobName, type SettingsJob } from "./jobs.ts";

/** What the standing instructions of every Claude call say about the decline tool. */
export function declineRule(declineTool: string): string {
  return `If you will not do this task at all because it goes against your usage policies or safety rules, call the ${declineTool} tool instead, with one sentence on what you will not do and why. Never decline because the task is hard, long or unclear, or because the material is thin: do your best and answer.`;
}

/** What the SDK's messages said about Claude's safety check, gathered as they arrive. */
export interface CheckFacts {
  /** The check stopped the answer and no other model answered (the SDK's model_refusal_no_fallback). */
  stopped?: { category: string | null; explanation: string | null };
  /** The check stopped the answer and Claude Code answered with another model (model_refusal_fallback). */
  fallback?: Fallback;
}

/** Reads one SDK message into the facts, without changing the old facts. */
export function noteCheck(facts: CheckFacts, m: SDKMessage): CheckFacts {
  if (m.type !== "system") return facts;
  if (m.subtype === "model_refusal_no_fallback") return { ...facts, stopped: { category: m.api_refusal_category ?? null, explanation: m.api_refusal_explanation ?? null } };
  if (m.subtype === "model_refusal_fallback" && m.direction === "retry") {
    return { ...facts, fallback: { from: m.original_model, to: m.fallback_model, category: m.api_refusal_category ?? null } };
  }
  return facts;
}

/**
 * Claude Code's own error when the safety check stops a call, for a CLI that sends the stop only as that error (the SDK
 * calls its structured message "absent from older CLIs").
 */
const POLICY_STOP = /violate[sd]? (?:our|the) usage polic/i;

/** The decline a failed Claude call came to, or undefined when it was another failure. `error` is the call's error text. */
export function declinedOf(facts: CheckFacts, error: string | undefined): Declined | undefined {
  if (facts.stopped !== undefined) return { by: "check", why: facts.stopped.explanation, category: facts.stopped.category };
  if (error !== undefined && POLICY_STOP.test(error)) return { by: "check", why: null, category: null };
  return undefined;
}

/** The safety check's categories in plain words; one the app does not know is shown as the check named it. */
const CATEGORY_WORDS: Record<string, string> = {
  bio: "biology",
  chem: "chemistry",
  chemical: "chemistry",
  cbrn: "weapons of mass harm",
  nuclear: "nuclear weapons",
  radiological: "radiological weapons",
  cyber: "computer security",
};

const quoted = (text: string): string => `"${text.trim().replace(/[.\s]+$/, "")}."`;

/**
 * The sentence a page shows for a declined call: who declined and why, that the same model will most likely decline again,
 * and where another model is chosen for the job.
 */
export function describeDeclined(d: Declined, model: string, job: JobName): string {
  const who = nameFromModelId(model) ?? model;
  const said =
    d.by === "model"
      ? d.why === null || d.why.trim() === ""
        ? `${who} declined to do this and gave no reason.`
        : `${who} declined to do this: ${quoted(d.why)}`
      : `Claude's safety check stopped ${who} while it answered${d.category === null ? "" : ` (it flagged ${CATEGORY_WORDS[d.category.toLowerCase()] ?? d.category})`}.${d.why === null || d.why.trim() === "" ? "" : ` It said: ${quoted(d.why)}`}`;
  const label = (SETTINGS_JOBS as readonly string[]).includes(job) ? JOB_INFO[job as SettingsJob].label : null;
  const where = label === null ? "for this job in Settings > LLM" : `for ${label} in Settings > LLM, under Models by job`;
  return `${said} The same model will most likely decline it again. To go ahead, choose another model ${where}.`;
}

// The sentence a Practice call's failure comes to, in plain words, with the button that tries again.
import { noAnswerWords, type CallResult } from "../calls/call.ts";
import { describeOutage } from "../calls/outage.ts";

/** What a call that did not work comes to, in plain words, with the button that tries again. */
export function failureText(result: Extract<CallResult<unknown>, { ok: false }>, what: string, button: string): string {
  if (result.outage !== undefined) return `${describeOutage(result.outage)} Press ${button} when that is fixed.`;
  // The call layer's sentence names the model, its reason and where another model is chosen; pressing again would meet the same answer.
  if (result.outcome === "declined") return result.reason;
  if (result.outcome === "timeout") return `${what} took too long and was stopped. Press ${button}.`;
  const none = noAnswerWords(result);
  if (none !== null) return `${none} Press ${button}.`;
  if (result.outcome === "refused_shape") return `${what}'s answer did not pass the app's checks, even after a rewrite (${result.reason.replace(/^the output was refused twice: /, "")}). Press ${button}.`;
  return `${what} did not work out (${result.reason}). Press ${button}.`;
}

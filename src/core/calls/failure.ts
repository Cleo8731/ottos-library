// The sentence a failed job comes to, in plain words. It says only the cause: the button that tries again stands beside it on the screen,
// so the sentence never names that button. What the learner has to do first (sign in, start Docker) is part of the cause.
import { noAnswerWords, type CallResult } from "./call.ts";
import { describeOutage } from "./outage.ts";

/** What a call that did not work comes to. `what` is the work in the learner's words, and starts the sentence: "Reading this file". */
export function failureText(result: Extract<CallResult<unknown>, { ok: false }>, what: string): string {
  if (result.outage !== undefined) return describeOutage(result.outage);
  // The call layer's sentence names the model, its reason and where another model is chosen.
  if (result.outcome === "declined") return result.reason;
  if (result.outcome === "timeout") return `${what} took too long and was stopped.`;
  const none = noAnswerWords(result);
  if (none !== null) return none;
  if (result.outcome === "refused_shape") return `${what} did not work out. The answer did not pass the app's checks, even after a rewrite (${result.reason.replace(/^the output was refused twice: /, "")}).`;
  return `${what} did not work out (${result.reason}).`;
}

/** The same for an error in the app itself. */
export function programErrorText(e: unknown, what: string): string {
  return `${what} stopped because of an error in the app: ${e instanceof Error ? e.message : String(e)}.`;
}

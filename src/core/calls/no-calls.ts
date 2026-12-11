// The switch that stops every model call (OTTO_NO_CALLS=1). A copy of the app started for a test or a
// screenshot sets it, so that nothing it does can reach the user's Claude or ChatGPT subscription: the call layer
// refuses a Claude or Codex call before anything is sent, and the plan-usage reader does not ask the SDK.
//
// OTTO_NO_CALLS=hang is the same switch with one difference: the call layer does not answer the refused call at
// all, so a screen that waits for a model stays on its "writing…" state long enough to be photographed. Nothing is
// sent in this mode either. Any other value leaves the calls on.
//
// This is a guard for runs that are not the user's own, not a limit on what the user gets.

/** The environment variable that switches every model call off when it is "1" (calls fail at once) or "hang" (calls never answer). */
export const NO_CALLS_ENV = "OTTO_NO_CALLS";

/** The value of the switch under which a refused call is never answered. */
export const NO_CALLS_HANG = "hang";

/**
 * The environment variable that lets only some jobs call a model (OTTO_CALLS_ONLY=practice_judge, several joined by commas). A copy of the
 * app on a dummy study folder sets it so the user can try one job for real (the judge reading handwriting) while the writers that start
 * by themselves (notes, Review's questions, Practice's items) stay off and spend nothing. Unset, every job may call.
 */
export const CALLS_ONLY_ENV = "OTTO_CALLS_ONLY";

/** True when the environment says no model call may be made ("1" or "hang"), or, given the job, when OTTO_CALLS_ONLY leaves it out. */
export function callsSwitchedOff(env: Readonly<Record<string, string | undefined>> = process.env, job?: string): boolean {
  if (env[NO_CALLS_ENV] === "1" || env[NO_CALLS_ENV] === NO_CALLS_HANG) return true;
  const only = env[CALLS_ONLY_ENV];
  if (job === undefined || only === undefined || only.trim() === "") return false;
  return !only.split(",").some((j) => j.trim() === job);
}

/** True when the switch is "hang": the call layer then leaves a refused call waiting for ever instead of failing it. */
export function callsHang(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env[NO_CALLS_ENV] === NO_CALLS_HANG;
}

/** The plain sentence a screen or a log gives when a call is refused because of the switch. */
export const NO_CALLS_MESSAGE = "Model calls are switched off in this copy of the app (OTTO_NO_CALLS=1), so nothing was sent to any model.";

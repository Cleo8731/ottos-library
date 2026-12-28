// Signing in to Claude from the app: what its notification, Settings and the main process agree on. Both sides import it.

export interface SignInView {
  /** "unknown": not looked at yet, or the look was switched off; "checking": a look is running; the others are what the look found. */
  status: "unknown" | "checking" | "signed_in" | "signed_out";
  /** For "signed_out": why, in plain words. */
  reason: string | null;
  /** "idle": no sign-in is running. "waiting": the program opened the browser and waits for the user to finish there. "finishing": the program ended and the app checks the result. */
  run: "idle" | "waiting" | "finishing";
  /** While waiting: the address the program printed, for a browser that did not open by itself; null until it printed one. */
  url: string | null;
  /** What the last sign-in run ended with, in plain words; null before any run. */
  notice: { ok: boolean; text: string } | null;
}

/** True when the card should show: Claude is signed out, or a sign-in is running (so the card stays to show what the run says). */
export function signInNeedsYou(view: SignInView): boolean {
  return view.status === "signed_out" || view.run !== "idle";
}

/** The sign-in part of the bridge. `OttoApi` extends it. */
export interface SignInApi {
  getSignIn(): Promise<SignInView>;
  /** Starts the sign-in: the program opens the user's browser. Answers at once; the view changes through onSignInChanged. */
  startSignIn(): Promise<SignInView>;
  /** Sends the code the browser page showed, for when the browser could not reach the program by itself. */
  sendSignInCode(code: string): Promise<void>;
  /** Stops a sign-in that is waiting. */
  cancelSignIn(): Promise<void>;
  /** Called with the new view each time it changes. Returns a function that stops listening. */
  onSignInChanged(listener: (view: SignInView) => void): () => void;
}

export const SIGN_IN_CHANNELS = {
  getSignIn: "otto:get-sign-in",
  startSignIn: "otto:start-sign-in",
  sendSignInCode: "otto:send-sign-in-code",
  cancelSignIn: "otto:cancel-sign-in",
  signInChanged: "otto:sign-in-changed",
} as const;

/** What a sign-in the user stopped ends with: the screens say it plainly, since nothing failed. */
export const SIGN_IN_CANCELLED = "Sign-in cancelled.";

/** Where the user finds the sign-in button, for a message that sends them to it. */
export const SIGN_IN_WHERE = "Press Sign in to Claude in Notifications (or in Settings > LLM)";

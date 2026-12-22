// The microphone's part of the bridge (M20.3, PD-24): the window dictates to Deepgram straight from its own page, but the
// Deepgram key stays in the main process. The window asks for a token that lasts 300 seconds and gets the token only.
// Both sides import this file.

/** The name of the key in the project's `.env` file (read only while the app runs from the project). */
export const DEEPGRAM_KEY_NAME = "DEEPGRAM_API_KEY";

/** How long a token lasts, in seconds (M20.3). It is checked once, when the socket opens, so a longer recording is not cut off. */
export const TOKEN_SECONDS = 300;

/** Why a token could not be given: no key saved, Deepgram refused the key, no connection, or any other answer. */
export type TokenProblem = "no_key" | "refused" | "offline" | "failed";

export type DictationTokenResult = { ok: true; token: string } | { ok: false; reason: TokenProblem; message: string };

/** What Settings shows: whether a key is set and where it comes from: the one pasted into Settings, or (only while the app runs from the project) the `.env` file. The key itself is never part of it. */
export type DictationStatus = { keySet: false } | { keySet: true; source: "settings" } | { keySet: true; source: "env-file"; envFile: string };

/** Why a pasted key was not saved: nothing was pasted, this computer cannot lock it, or the token request failed (see TokenProblem). */
export type SaveKeyProblem = "empty" | "cannot_lock" | TokenProblem;

/** The answer to saving a key: the new status, or the reason in plain words. Nothing in it holds the key. */
export type SaveKeyResult = { ok: true; status: DictationStatus } | { ok: false; reason: SaveKeyProblem; message: string };

export interface DictationApi {
  /** A Deepgram token for one recording. The key never leaves the main process. */
  getDictationToken(): Promise<DictationTokenResult>;
  getDictationStatus(): Promise<DictationStatus>;
  /** Checks the pasted key with Deepgram and, only when it works, keeps it locked on this computer. */
  saveDictationKey(key: string): Promise<SaveKeyResult>;
  /** Deletes the saved key. */
  removeDictationKey(): Promise<DictationStatus>;
}

export const DICTATION_CHANNELS = {
  getDictationToken: "otto:get-dictation-token",
  getDictationStatus: "otto:get-dictation-status",
  saveDictationKey: "otto:save-dictation-key",
  removeDictationKey: "otto:remove-dictation-key",
} as const;

/** The plain sentence for each reason a token could not be given, shown in the box that asked. */
export const TOKEN_MESSAGE: Record<TokenProblem, string> = {
  no_key: "The microphone needs a Deepgram key. Paste one into Settings, on the Microphone tab, then press the microphone again.",
  refused: "Deepgram refused the key. Check the key (in Settings, on the Microphone tab). It needs Member permission in Deepgram's console to give out short tokens.",
  offline: "The app could not reach Deepgram. Check the internet connection and try again.",
  failed: "Deepgram could not give a token just now. Try again in a moment.",
};

/** The words for what cannot be saved, other than a token problem (those come from TOKEN_MESSAGE). */
export const SAVE_MESSAGE = {
  empty: "Paste the key into the box first.",
  cannot_lock: "This computer cannot lock the key away (Windows' protection for your account is not available to the app), so the key was not saved.",
} as const;

/** What Settings says about the key, in plain words. The key itself is never shown. */
export function dictationStatusMessage(status: DictationStatus): string {
  // The microphone is optional, so a key not given yet is said plainly, not as a fault.
  if (!status.keySet) return "The microphone turns your speech into words in Practice and in conversations. It needs a Deepgram key, and none is saved yet. Deepgram charges per minute, and only while you are recording.";
  return status.source === "settings"
    ? "A Deepgram key is saved on this computer. The microphone beside a box in Practice and in the conversation turns your speech into words. Deepgram charges per minute, and only while you are recording."
    : `The key is read from the file ${status.envFile} (the app is running from its project folder). The microphone beside a box in Practice and in the conversation turns your speech into words. Deepgram charges per minute, and only while you are recording.`;
}

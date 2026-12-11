// The setup screen the app shows on a computer with no git (see src/main/git-setup-bridge.ts): what the window and the main
// process agree on. Both import it.

/** Git for Windows' own page, for installing it by hand. */
export const GIT_DOWNLOAD_URL = "https://gitforwindows.org/";

export interface GitState {
  /** False when no git was found at the app's start: the window then shows the setup screen instead of the app. */
  ready: boolean;
}

/** `ok: true`: git was found and the app is restarting into itself. `ok: false`: the reason, in plain words (the shape WorkButton's useWork reads). */
export type GitSetupResult = { ok: true } | { ok: false; reason: string };

/** The part of the bridge for the setup screen. `OttoApi` extends it. */
export interface GitSetupApi {
  getGitState(): Promise<GitState>;
  /** Runs Windows' installer for Git; answers when it has ended and git was looked for again. */
  installGit(): Promise<GitSetupResult>;
  /** Looks for git again: the setup screen asks by itself (no button), and the app restarts when git is found. */
  checkGitAgain(): Promise<GitSetupResult>;
}

export const GIT_SETUP_CHANNELS = {
  getGitState: "otto:get-git-state",
  installGit: "otto:install-git",
  checkGitAgain: "otto:check-git-again",
} as const;

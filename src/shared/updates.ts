// Updates of the installed app (the user, 2026-12-07): what the window and the main process agree on. Both import it.
//
// The app looks on GitHub for a newer release at its start and every 15 minutes while it is open. A look only looks: nothing is
// downloaded until the user asks. Whenever a newer version is out, the Update button in the title strip offers it, with a window that
// asks first; its Update now downloads the update, takes a backup and installs it, in one step. With automatic updates on (the
// default), a newer version found as the app opens is installed then, on the update screen; one is never installed in the middle of
// a session.

/** Where an update stands. */
export type UpdatePhase =
  /** Nothing newer is known: none was found, or the app has not looked yet. */
  | "idle"
  | "checking"
  /** A newer version is out and not downloaded yet. */
  | "available"
  | "downloading"
  /** Downloaded and checked: it can be installed at once. */
  | "ready"
  /** The backup is being taken, then the app closes and the installer runs. */
  | "installing";

export interface UpdateView {
  /** The version installed now, such as 0.1.8. */
  current: string;
  /** False when the app runs from the project rather than installed: there is nothing to update. */
  supported: boolean;
  /** Settings > Installation's "Update automatically". */
  auto: boolean;
  phase: UpdatePhase;
  /** The newer version found; null while none is known. */
  version: string | null;
  /** What the release says is new, as plain text; null when it says nothing. */
  notes: string | null;
  /** How much of the download is done, 0 to 100, while downloading. */
  percent: number | null;
  /** The last problem, in a sentence (a check, a download or the backup that failed); null when the last step went well. */
  problem: string | null;
  /** When the app last finished looking for an update, as an ISO time; null before the first look. */
  checkedAt: string | null;
  /** The title strip's Update button is shown: a newer version is out, and Update now downloads it (unless it is downloaded already) and installs it. */
  offered: boolean;
  /** The app is updating as it starts: the window shows the update screen, and the study record is not open yet. */
  atStart: boolean;
}

/** The part of the bridge for updates. `OttoApi` extends it. */
export interface UpdatesApi {
  getUpdates(): Promise<UpdateView>;
  /** Turns automatic updates on or off. */
  setAutoUpdates(on: boolean): Promise<UpdateView>;
  /** Looks for a newer version now (Settings > Installation's Check now). */
  checkForUpdates(): Promise<UpdateView>;
  /** The window's Update now: downloads the update if it is not downloaded yet, takes a backup, then closes the app and installs it. */
  installUpdate(): Promise<UpdateView>;
  /** The update screen at the app's start: opens the app without installing; the update waits for the next start or the Update button. */
  skipUpdateAtStart(): Promise<void>;
  onUpdatesChanged(listener: (view: UpdateView) => void): () => void;
}

export const UPDATES_CHANNELS = {
  getUpdates: "otto:get-updates",
  setAutoUpdates: "otto:set-auto-updates",
  checkForUpdates: "otto:check-for-updates",
  installUpdate: "otto:install-update",
  skipUpdateAtStart: "otto:skip-update-at-start",
  updatesChanged: "otto:updates-changed",
} as const;

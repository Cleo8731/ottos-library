// Updates of the installed app (src/core/updates/update-service.ts holds the logic; src/shared/updates.ts the shape): electron-updater on
// the GitHub releases of Cleo8731/ottos-library (electron-builder.yml's publish block writes app-update.yml into the installed app),
// "Update automatically" saved in the app's settings folder, and the window's side of the bridge. It is registered on every start,
// before the study record opens, because the update screen at the start shows before it.
//
// Run from the project, nothing is installed, so nothing is updated: Settings > Installation says so. Two switches stand in for a real
// release, honoured only where the other fakes are (run from the project, or a screenshot run): OTTO_FAKE_UPDATE=<version> fakes a
// newer version, its download and the install (which installs nothing), for the screenshot tours; OTTO_UPDATE_FEED=<address> points a
// packed screenshot run at a local folder of release files, to try the real check and download without GitHub.
import { app, BrowserWindow, ipcMain } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import electronUpdater from "electron-updater";
import { backupDirPath } from "../core/backup/backup-folder.ts";
import { takeBackup } from "../core/backup/take.ts";
import { DB_FILE_NAME } from "../core/db.ts";
import { studyDirPath } from "../core/study-folder.ts";
import { releaseNotesText, UpdateService, type BackupResult, type UpdateInfo, type Updater } from "../core/updates/update-service.ts";
import { UPDATES_CHANNELS as CH, type UpdateView } from "../shared/updates.ts";
import { backupNow } from "./backups.ts";
import { shotsMode } from "./shots-mode.ts";

type Env = Readonly<Record<string, string | undefined>>;

export const FAKE_UPDATE_ENV = "OTTO_FAKE_UPDATE";
export const UPDATE_FEED_ENV = "OTTO_UPDATE_FEED";

/**
 * How often a running app looks again for a newer version: every 15 minutes, so a release shows on the Update button soon after it is published.
 * A look is three small requests to github.com (the releases feed, the newest release's tag and its latest.yml: a few kilobytes) and
 * downloads nothing. electron-updater reads these public pages rather than GitHub's API, so the API's hourly limit does not apply. For
 * comparison, VS Code looks every hour and the update-electron-app module every 10 minutes by default.
 */
const CHECK_EVERY_MS = 15 * 60_000;

/** The file in the app's settings folder that keeps "Update automatically". */
const PREFERENCE_FILE = "updates.json";

function preferencePath(): string {
  return join(app.getPath("userData"), PREFERENCE_FILE);
}

/** "Update automatically" as saved; on when it was never set (the user, 2026-12-07: ticked by default). */
function readAuto(): boolean {
  try {
    const saved = JSON.parse(readFileSync(preferencePath(), "utf8")) as { auto?: unknown };
    return saved.auto !== false;
  } catch {
    return true;
  }
}

function saveAuto(on: boolean): void {
  writeFileSync(preferencePath(), `${JSON.stringify({ auto: on }, null, 2)}\n`, "utf8");
}

/** electron-updater, set to look and download only when told, and to install only when told. */
function realUpdater(feed: string | undefined, log: (kind: string, data: Record<string, unknown>) => void): Updater {
  // A local feed is only for trying the check and the download: its install must never run this computer's installer.
  const testOnly = feed !== undefined;
  const updater = electronUpdater.autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.logger = null;
  if (feed !== undefined) updater.setFeedURL({ provider: "generic", url: feed });
  // electron-updater also reports its problems as "error" events; the calls below throw them too, so the events are only logged.
  updater.on("error", (e: Error) => log("updater_error", { error: e.message }));
  let progress: ((percent: number) => void) | null = null;
  updater.on("download-progress", (p: { percent: number }) => progress?.(p.percent));
  return {
    async check(): Promise<UpdateInfo | null> {
      const result = await updater.checkForUpdates();
      if (result === null || !result.isUpdateAvailable) return null;
      return { version: result.updateInfo.version, notes: releaseNotesText(result.updateInfo.releaseNotes) };
    },
    async download(onProgress): Promise<void> {
      progress = onProgress;
      try {
        await updater.downloadUpdate();
      } finally {
        progress = null;
      }
    },
    // Not silent: Windows shows the installer's progress bar while it replaces the app, then the installer opens the app again.
    install: () => (testOnly ? log("update_test_feed_not_installed", {}) : updater.quitAndInstall(false, true)),
  };
}

/**
 * A newer version that is not real: found after a moment, downloaded in ten steps over the fake wait, and installed as nothing at all.
 * At the start, the app then opens as it would once a real installer had opened it again; in a session the window stays on Installing.
 */
function fakeUpdater(version: string, waitMs: number, log: (kind: string, data: Record<string, unknown>) => void): Updater {
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    async check() {
      await wait(Math.min(waitMs, 500));
      return {
        version,
        notes: "• Learn has a Studied before tab, with optional refresher lessons.\n• The practice scheduler's summary no longer counts hours.\n• The app can update itself.",
      };
    },
    async download(onProgress) {
      for (let step = 1; step <= 10; step++) {
        await wait(waitMs / 10);
        onProgress(step * 10);
      }
    },
    install: () => log("update_fake_install", { version }),
  };
}

/**
 * The backup right before the installer runs. With the study record open, the app's backup service takes it; at the start, before the
 * study record opens, it is taken straight from the study folder. A study folder with no database yet (a first start) has nothing to keep.
 */
async function backupBeforeUpdate(studyOpen: () => boolean): Promise<BackupResult> {
  const record = studyOpen()
    ? await backupNow("before-update")
    : existsSync(join(studyDirPath(), DB_FILE_NAME))
      ? await takeBackup({ studyDir: studyDirPath(), backupDir: backupDirPath(), reason: "before-update" })
      : null;
  if (record === null || record.ok) return { ok: true };
  return { ok: false, reason: record.error ?? "the backup failed its checks" };
}

export interface UpdatesBridge {
  service: UpdateService;
  /**
   * The install installs nothing: the fake update (OTTO_FAKE_UPDATE), or a test on a local feed (OTTO_UPDATE_FEED), whose installer
   * would replace the app installed on this computer. At the start the app then opens as it would after a real install.
   */
  installsNothing: boolean;
  /** Starts the look every 15 minutes. */
  startChecks(): void;
}

export function registerUpdatesBridge(args: {
  env: Env;
  fakeWaitMs: number;
  studyOpen: () => boolean;
  log: (kind: string, data: Record<string, unknown>) => void;
}): UpdatesBridge {
  const { env, fakeWaitMs, studyOpen, log } = args;
  const fakesAllowed = !app.isPackaged || shotsMode(env);
  const fake = fakesAllowed ? env[FAKE_UPDATE_ENV] : undefined;
  const feed = fakesAllowed && app.isPackaged ? env[UPDATE_FEED_ENV] : undefined;
  const testFeed = feed !== undefined && feed !== "";
  const updater = fake !== undefined && fake !== "" ? fakeUpdater(fake, fakeWaitMs, log) : app.isPackaged ? realUpdater(testFeed ? feed : undefined, log) : null;
  const service = new UpdateService({
    current: app.getVersion(),
    updater,
    auto: readAuto(),
    saveAuto,
    backup: () => backupBeforeUpdate(studyOpen),
    onChange: (view: UpdateView) => {
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(CH.updatesChanged, view);
    },
    log,
  });

  ipcMain.handle(CH.getUpdates, (): UpdateView => service.view());
  ipcMain.handle(CH.setAutoUpdates, (_event, on: unknown): UpdateView => (typeof on === "boolean" ? service.setAuto(on) : service.view()));
  ipcMain.handle(CH.checkForUpdates, async (): Promise<UpdateView> => {
    await service.check();
    return service.view();
  });
  ipcMain.handle(CH.installUpdate, (): Promise<UpdateView> => service.installNow());
  ipcMain.handle(CH.skipUpdateAtStart, (): void => service.skipAtStart());

  return {
    service,
    installsNothing: updater !== null && (testFeed || (fake !== undefined && fake !== "")),
    startChecks: () => {
      if (updater === null) return;
      setInterval(() => void service.check(), CHECK_EVERY_MS).unref();
    },
  };
}

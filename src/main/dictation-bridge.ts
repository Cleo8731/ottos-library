// The microphone's side of the bridge (M20.3): gives the window a Deepgram token, says whether a key is set, saves or removes the key
// pasted into Settings, and lets the app's own window (and no other page) use the microphone. The key is read here and goes nowhere else.
import { app, ipcMain, safeStorage, session, type WebContents } from "electron";
import { join } from "node:path";
import type { StudyDb } from "../core/db.ts";
import { DictationKeys, type KeyLock } from "../core/dictation/key-store.ts";
import { mintToken } from "../core/dictation/token.ts";
import { logEvent } from "../core/events.ts";
import { DICTATION_CHANNELS as CH, type DictationStatus, type DictationTokenResult, type SaveKeyResult } from "../shared/dictation.ts";
import { mediaAllowed } from "./media-permission.ts";

/** The environment variable that points to a different `.env` file (a test or a screenshot run uses it). */
const ENV_FILE_VARIABLE = "OTTO_ENV_FILE";

/** The project's `.env`: next to `package.json`, which is where the app starts from while it is run from the project. */
export function envFilePath(appPath: string, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const chosen = env[ENV_FILE_VARIABLE];
  return chosen !== undefined && chosen.trim() !== "" ? chosen : join(appPath, ".env");
}

/** Electron's safeStorage: Windows' protection (DPAPI) tied to the user's account. */
const safeStorageLock: KeyLock = {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data),
};

export function registerDictationBridge(db: StudyDb, appPath: string, ownPage: string, ownWindows: () => readonly WebContents[]): void {
  // The locked key lives in the app's own settings folder, not the study folder, so it is never in a backup or the zip.
  // Only a run from the project (not an installed app) may fall back to the `.env` file.
  const keys = new DictationKeys({ folder: app.getPath("userData"), lock: safeStorageLock, packaged: app.isPackaged, envFile: () => envFilePath(appPath) });

  // The key is read again at each press, so saving a key in Settings needs no restart.
  ipcMain.handle(CH.getDictationToken, async (): Promise<DictationTokenResult> => {
    const result = await mintToken(keys.find()?.key);
    // Only the reason is logged, never the key or the token.
    if (!result.ok) logEvent(db, "dictation_token_failed", { reason: result.reason });
    return result;
  });
  ipcMain.handle(CH.getDictationStatus, (): DictationStatus => keys.status());
  ipcMain.handle(CH.saveDictationKey, async (_event, pasted: unknown): Promise<SaveKeyResult> => {
    const result = await keys.save(typeof pasted === "string" ? pasted : "");
    // Only the outcome is logged, never the key or the token.
    logEvent(db, result.ok ? "dictation_key_saved" : "dictation_key_refused", result.ok ? {} : { reason: result.reason });
    return result;
  });
  ipcMain.handle(CH.removeDictationKey, (): DictationStatus => {
    const status = keys.remove();
    logEvent(db, "dictation_key_removed");
    return status;
  });

  // The microphone is allowed for the app's own window, for sound only. Every other permission, and every other page, is refused.
  const own = (contents: WebContents | null): boolean => contents !== null && ownWindows().includes(contents);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const mediaTypes = "mediaTypes" in details ? details.mediaTypes : undefined;
    callback(own(contents) && mediaAllowed({ permission, mediaTypes, requestingUrl: details.requestingUrl }, ownPage));
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const mediaType = "mediaType" in details ? details.mediaType : undefined;
    return own(contents) && mediaAllowed({ permission, mediaTypes: mediaType === undefined ? undefined : [mediaType], requestingUrl: requestingOrigin }, ownPage);
  });
}

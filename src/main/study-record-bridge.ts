// The study record's side of the bridge: saving the whole study record as a zip, replacing it from one, resetting it, and putting a backup
// back. The file dialogs open here, in the main process, so the window never holds a file's path. The work is in src/core/study-record/.
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { join } from "node:path";
import { logEvent } from "../core/events.ts";
import { backupDirPath } from "../core/backup/backup-folder.ts";
import type { StudyDb } from "../core/db.ts";
import { StudyRecordTransfer } from "../core/study-record/transfer.ts";
import { STUDY_RECORD_CHANNELS as CH, type BackupLine, type ChooseImportResult, type ExportResult, type ReplaceResult, type ResetResult, type RestoreResult, type StudyRecordInfo } from "../shared/study-record.ts";
import { backupNow } from "./backups.ts";

/** How long the window shows its last words ("Restarting...") before the app restarts. */
const RESTART_AFTER_MS = 1500;

export interface StudyRecordBridgeOptions {
  studyDir: string;
  /** Closes the database and everything that holds a file of the study folder. */
  stopEverything(): Promise<void>;
}

export function registerStudyRecordBridge(db: StudyDb, options: StudyRecordBridgeOptions): void {
  const { studyDir } = options;
  const owner = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const transfer = new StudyRecordTransfer({
    studyDir,
    backupDir: backupDirPath(),
    appVersion: app.getVersion(),
    chooseSavePath: async (suggestedName) => {
      const options = { title: "Save the study record", defaultPath: join(app.getPath("documents"), suggestedName), filters: [{ name: "Zip file", extensions: ["zip"] }] };
      const win = owner();
      const result = win === undefined ? await dialog.showSaveDialog(options) : await dialog.showSaveDialog(win, options);
      return result.canceled || result.filePath === "" ? null : result.filePath;
    },
    chooseOpenPath: async () => {
      const options = { title: "Choose a study record", defaultPath: app.getPath("documents"), filters: [{ name: "Zip file", extensions: ["zip"] }], properties: ["openFile" as const] };
      const win = owner();
      const result = win === undefined ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(win, options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    showInFolder: (path) => shell.showItemInFolder(path),
    // The reason is written into the backup's record, so the list of backups can say why it was made.
    backup: (reason) => backupNow(reason),
    stopEverything: options.stopEverything,
    // The window gets the answer first and says the app is restarting. app.exit does not run the quit handlers; the work is
    // already closed above.
    restart: () => {
      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, RESTART_AFTER_MS);
    },
  });

  ipcMain.handle(CH.getStudyRecordInfo, (): StudyRecordInfo => ({ folder: studyDir }));
  ipcMain.handle(CH.exportStudyRecord, async (): Promise<ExportResult> => {
    const result = await transfer.exportRecord();
    if (result.state === "done") logEvent(db, "study_record_exported", { sizeBytes: result.sizeBytes, fileCount: result.fileCount });
    return result;
  });
  ipcMain.handle(CH.showExportedStudyRecord, (): void => transfer.showExport());
  ipcMain.handle(CH.chooseStudyRecordImport, async (): Promise<ChooseImportResult> => {
    const result = await transfer.chooseImport();
    if (result.state === "refused") logEvent(db, "study_record_import_refused", { reason: result.reason });
    return result;
  });
  ipcMain.handle(CH.replaceStudyRecord, (): Promise<ReplaceResult> => transfer.replace());
  ipcMain.handle(CH.resetStudyRecord, (): Promise<ResetResult> => transfer.reset());
  ipcMain.handle(CH.listStudyRecordBackups, (): Promise<BackupLine[]> => transfer.backups());
  ipcMain.handle(CH.restoreStudyRecordBackup, (_event, name: unknown): Promise<RestoreResult> => transfer.restore(String(name)));
  ipcMain.handle(CH.cancelStudyRecordImport, (): Promise<void> => transfer.cancelImport());
}

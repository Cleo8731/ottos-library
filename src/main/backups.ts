// The app's one backup service (src/core/backup/), set up for the real study folder.
// Other builds call backupNow(reason) from here, for example when a study session ends.
import { backupDirPath } from "../core/backup/backup-folder.ts";
import type { BackupRecord } from "../core/backup/record.ts";
import { createBackupService, type BackupService } from "../core/backup/service.ts";
import type { StudyDb } from "../core/db.ts";
import { logEvent } from "../core/events.ts";
import { errors } from "./error-log.ts";
import { studyDirPath } from "../core/study-folder.ts";
import type { BackupStatus } from "../shared/api.ts";

let service: BackupService | undefined;

/** Starts the backups: one soon after start, then the daily check every hour. */
export function startBackups(db: StudyDb): void {
  service = createBackupService({
    studyDir: studyDirPath(),
    backupDir: backupDirPath(),
    onBackup: (record) => logEvent(db, record.ok ? "backup_taken" : "backup_failed", { name: record.name, reason: record.reason, sizeBytes: record.sizeBytes, error: record.error }),
    onProblem: (message) => errors.report("backup", message),
  });
  service.start();
}

/** Takes a backup now and says how it went. Call it when a study session ends. */
export function backupNow(reason: string): Promise<BackupRecord> {
  if (service === undefined) throw new Error("backupNow was called before the backups started");
  return service.backupNow(reason);
}

export async function backupStatus(): Promise<BackupStatus> {
  return service === undefined ? { state: "none", lastGoodAt: null } : service.getStatus();
}

/**
 * Takes a backup after a study session ends (a lesson, a Review sitting, a Practice item), in the background. A session never waits for
 * its backup, and a backup that cannot start or fails is logged, never shown as a failure of the session.
 */
export function backupAfter(reason: string): void {
  try {
    void backupNow(reason).catch((e: unknown) => errors.report("backup, after a study session", e));
  } catch (e) {
    errors.report("backup, after a study session", e);
  }
}

/** Stops the timers and the logging; call before the database closes. Resolves when a backup already running has ended. */
export async function stopBackups(): Promise<void> {
  const stopping = service?.stop();
  service = undefined;
  await stopping;
}

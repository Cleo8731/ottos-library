// Where the backups live: a folder on this computer, outside the study folder, so that
// damage to the study folder cannot reach them.
import { homedir } from "node:os";
import { join } from "node:path";

/** The environment variable that moves the backups folder (tests and manual checks point it at a temp folder). */
export const BACKUP_DIR_ENV = "OTTO_BACKUP_DIR";

/** The backups folder's name in the user's home folder, named after the app (the user, 2026-12-05). */
export const BACKUP_FOLDER_NAME = "Otto's Library Backups";

/** The backups folder's path: the environment's choice, else BACKUP_FOLDER_NAME in the user's home folder. */
export function backupDirPath(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const chosen = env[BACKUP_DIR_ENV];
  return chosen !== undefined && chosen.trim() !== "" ? chosen : join(homedir(), BACKUP_FOLDER_NAME);
}

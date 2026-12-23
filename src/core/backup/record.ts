// What one backup is and how it is written down. Each backup folder holds a
// backup.json describing it; the backups folder also holds manifest.json, a list of all
// of them in plain text, so a backup can be understood without the app.
import { existsSync } from "node:fs";
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface NotesPart {
  /** "bundle": a git bundle of every ref; "copy": the plain folder (a repository with no commits yet); "none": there was no notes folder. */
  kind: "bundle" | "copy" | "none";
  /** The branch the repository had checked out, e.g. "refs/heads/main" (bundles only; null if detached). */
  head: string | null;
}

export interface BackupRecord {
  /** The backup's folder name, e.g. "2026-11-24T14-30-05Z" (UTC); a failed backup's name ends in "-FAILED". */
  name: string;
  /** When the backup started, ISO 8601 in UTC. */
  at: string;
  /** Why it was taken: "start", "daily", "session-ended", ... */
  reason: string;
  /** True only if the copy was made and every check passed. */
  ok: boolean;
  /** What went wrong, for a failed backup. */
  error: string | null;
  durationMs: number;
  /** The size of the backup's files. */
  sizeBytes: number;
  /** The result of PRAGMA integrity_check on the copied database ("ok" when sound). */
  databaseCheck: string | null;
  notes: NotesPart;
  /** How many files the sources copy holds; null if the study folder had no sources. */
  sourceFiles: number | null;
}

export const RECORD_FILE = "backup.json";
export const MANIFEST_FILE = "manifest.json";

/** Folder names of backups: a UTC time, then optionally a counter for two in one second and "-FAILED". */
const BACKUP_NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ(-\d+)?(-FAILED)?$/;

export function isBackupName(name: string): boolean {
  return BACKUP_NAME.test(name);
}

/** "2026-11-24T14-30-05Z": the time as a folder name that sorts in time order and is safe on Windows. */
export function nameForTime(at: Date): string {
  return at.toISOString().slice(0, 19).replaceAll(":", "-") + "Z";
}

/** Reads every backup in the folder, newest first. A folder with no readable backup.json is not a backup and is skipped. */
export async function listBackups(backupDir: string): Promise<BackupRecord[]> {
  if (!existsSync(backupDir)) return [];
  const records: BackupRecord[] = [];
  for (const entry of await readdir(backupDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isBackupName(entry.name)) continue;
    try {
      const record = JSON.parse(await readFile(join(backupDir, entry.name, RECORD_FILE), "utf8")) as BackupRecord;
      records.push({ ...record, name: entry.name });
    } catch {
      continue;
    }
  }
  return records.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.name < b.name ? 1 : -1));
}

/** Writes manifest.json: the list of backups, with a note on how to use them without the app. */
export async function writeManifest(backupDir: string, records: readonly BackupRecord[]): Promise<void> {
  const manifest = {
    about:
      "Backups of Otto's Library, newest first. Each folder holds study.db (the database), notes.bundle " +
      "(the notes repository: restore it with `git clone notes.bundle notes`) or notes/ (a plain copy, used when " +
      "the repository had no commits yet), and sources/. A backup with ok=false failed its checks and is kept " +
      "aside for diagnosis only. To restore one, use Settings > Study record in the app or, with the app closed, run " +
      "`npm run restore` in the app's folder.",
    backups: records,
  };
  // Written to a side file and renamed so a crash never leaves half a manifest.
  const temp = join(backupDir, `${MANIFEST_FILE}.tmp`);
  await writeFile(temp, JSON.stringify(manifest, null, 2) + "\n");
  await rename(temp, join(backupDir, MANIFEST_FILE));
}

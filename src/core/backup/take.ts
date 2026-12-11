// Taking one backup. A backup is one folder in the backups folder:
//   study.db       a consistent copy of the database, made while the app has it open
//   notes.bundle   the notes repository as a git bundle of every ref
//   notes/         instead of the bundle: a plain copy, when the repository has no commits yet
//   sources/       a copy of the saved source files
//   backup.json    this backup's record
// The folder is built under the name "<name>.partial", checked, and only then renamed to
// its final name, so a crash never leaves something that looks like a finished backup.
// A backup that fails a check is renamed "<name>-FAILED" and is never counted as good.
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { DB_FILE_NAME } from "../db.ts";
import { checkDatabaseFile, verifyBundle } from "./check.ts";
import { copyTree, treeStats } from "./files.ts";
import { git } from "./git.ts";
import { listBackups, nameForTime, RECORD_FILE, type BackupRecord, type NotesPart } from "./record.ts";

export const NOTES_DIR = "notes";
export const SOURCES_DIR = "sources";
export const NOTES_BUNDLE = "notes.bundle";

export interface TakeOptions {
  studyDir: string;
  backupDir: string;
  /** Why the backup is taken, written into its record. */
  reason: string;
  clock?: Clock;
}

/**
 * Takes a backup and returns its record. Problems with the copy or its checks do not
 * throw: they give a record with ok = false and the backup folder kept aside. It throws
 * only when it cannot write in the backups folder at all.
 */
export async function takeBackup(options: TakeOptions): Promise<BackupRecord> {
  const { studyDir, backupDir, reason } = options;
  const clock = options.clock ?? systemClock;
  const started = clock();
  await mkdir(backupDir, { recursive: true });
  await removeLeftovers(backupDir);

  const previous = (await listBackups(backupDir)).find((r) => r.ok);
  const previousSources = previous === undefined ? undefined : join(backupDir, previous.name, SOURCES_DIR);
  const baseName = await freeName(backupDir, nameForTime(started));
  const partial = join(backupDir, `${baseName}.partial`);
  await mkdir(partial);

  let databaseCheck: string | null = null;
  let notes: NotesPart = { kind: "none", head: null };
  let sourceFiles: number | null = null;
  let error: string | null = null;
  try {
    const database = join(partial, DB_FILE_NAME);
    copyDatabase(join(studyDir, DB_FILE_NAME), database);
    databaseCheck = checkDatabaseFile(database);
    if (databaseCheck !== "ok") throw new Error(`the copied database failed its check: ${databaseCheck}`);

    notes = await backupNotes(join(studyDir, NOTES_DIR), partial);

    const sources = join(studyDir, SOURCES_DIR);
    if (existsSync(sources)) sourceFiles = (await copyTree(sources, join(partial, SOURCES_DIR), previousSources)).files;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  const ok = error === null;
  const name = ok ? baseName : `${baseName}-FAILED`;
  const record: BackupRecord = {
    name,
    at: timestamp(started),
    reason,
    ok,
    error,
    durationMs: clock().getTime() - started.getTime(),
    sizeBytes: (await treeStats(partial)).bytes,
    databaseCheck,
    notes,
    sourceFiles,
  };
  await writeFile(join(partial, RECORD_FILE), JSON.stringify(record, null, 2) + "\n");
  await rename(partial, join(backupDir, name));
  return record;
}

/**
 * Copies the database with SQLite's VACUUM INTO, which writes one consistent snapshot
 * even while the app has the database open and is writing (a plain file copy could catch
 * the main file and the write-ahead log at different moments).
 */
export function copyDatabase(from: string, to: string): void {
  const db = new DatabaseSync(from, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("VACUUM INTO ?").run(to);
  } finally {
    db.close();
  }
}

/** Backs up the notes repository; "none" if the study folder has no notes folder yet. */
async function backupNotes(notesDir: string, into: string): Promise<NotesPart> {
  if (!existsSync(notesDir)) return { kind: "none", head: null };
  // A git bundle needs at least one commit. Before the first one the folder is copied as it is.
  const hasCommits = existsSync(join(notesDir, ".git")) && (await git(["for-each-ref", "--count=1"], notesDir)).trim() !== "";
  if (!hasCommits) {
    await copyTree(notesDir, join(into, NOTES_DIR));
    return { kind: "copy", head: null };
  }
  const bundle = join(into, NOTES_BUNDLE);
  await git(["bundle", "create", bundle, "--all"], notesDir);
  await verifyBundle(bundle);
  const head = (await git(["symbolic-ref", "-q", "HEAD"], notesDir).catch(() => "")).trim();
  return { kind: "bundle", head: head === "" ? null : head };
}

/** A backup name no folder uses yet: the time, with "-2", "-3" ... when two backups start in one second. */
async function freeName(backupDir: string, base: string): Promise<string> {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!existsSync(join(backupDir, name)) && !existsSync(join(backupDir, `${name}-FAILED`)) && !existsSync(join(backupDir, `${name}.partial`))) {
      return name;
    }
  }
}

/** Deletes ".partial" folders: backups an earlier run began and never finished. */
async function removeLeftovers(backupDir: string): Promise<void> {
  for (const entry of await readdir(backupDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.endsWith(".partial")) await rm(join(backupDir, entry.name), { recursive: true, force: true });
  }
}

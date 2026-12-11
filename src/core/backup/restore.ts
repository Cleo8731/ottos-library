// Restoring a backup into the study folder. The app must be closed. The current
// study.db, notes/ and sources/ are first moved, not deleted, into a dated folder inside
// the study folder ("before-restore-<time>"), so a restore can itself be undone by hand.
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { systemClock, type Clock } from "../clock.ts";
import { DB_FILE_NAME } from "../db.ts";
import { checkDatabaseFile, verifyBundle } from "./check.ts";
import { copyTree } from "./files.ts";
import { git } from "./git.ts";
import { listBackups, nameForTime, type BackupRecord } from "./record.ts";
import { NOTES_BUNDLE, NOTES_DIR, SOURCES_DIR } from "./take.ts";

export interface RestoreOptions {
  studyDir: string;
  backupDir: string;
  /** A backup's folder name, the start of one (if only one matches), or "latest" for the newest good backup. */
  query: string;
  clock?: Clock;
}

export interface RestoreResult {
  backup: BackupRecord;
  /** The folder the replaced data went into; null if the study folder held none. */
  asideDir: string | null;
  /** What was put back: "study.db", "notes", "sources". */
  restored: string[];
}

/** Picks the backup a name (or "latest") refers to; throws a message the user can act on. */
export function findBackup(records: readonly BackupRecord[], query: string): BackupRecord {
  const wanted = query.trim();
  let found: BackupRecord | undefined;
  if (wanted === "latest") {
    found = records.find((r) => r.ok);
    if (found === undefined) throw new Error("There is no good backup to restore.");
  } else {
    found = records.find((r) => r.name === wanted);
    if (found === undefined) {
      const matches = records.filter((r) => wanted !== "" && r.name.startsWith(wanted));
      if (matches.length > 1) throw new Error(`"${wanted}" matches ${matches.length} backups; give more of the name.`);
      found = matches[0];
    }
    if (found === undefined) throw new Error(`No backup is named "${wanted}". Run the command with no name to see the list.`);
  }
  if (!found.ok) throw new Error(`The backup ${found.name} failed its checks (${found.error ?? "unknown problem"}), so it cannot be restored.`);
  return found;
}

export async function restoreBackup(options: RestoreOptions): Promise<RestoreResult> {
  const { studyDir, backupDir } = options;
  const clock = options.clock ?? systemClock;
  const backup = findBackup(await listBackups(backupDir), options.query);
  const source = join(backupDir, backup.name);

  // The backup is checked again before it replaces anything: it may have been damaged since it was taken.
  const databaseCheck = checkDatabaseFile(join(source, DB_FILE_NAME));
  if (databaseCheck !== "ok") throw new Error(`The backup's database failed its check (${databaseCheck}); nothing was changed.`);
  const bundle = join(source, NOTES_BUNDLE);
  if (existsSync(bundle)) await verifyBundle(bundle);

  await mkdir(studyDir, { recursive: true });
  const asideDir = await moveCurrentDataAside(studyDir, `before-restore-${nameForTime(clock())}`);

  const restored: string[] = [];
  await copyFile(join(source, DB_FILE_NAME), join(studyDir, DB_FILE_NAME));
  restored.push(DB_FILE_NAME);
  if (existsSync(bundle)) {
    await restoreNotesFromBundle(bundle, join(studyDir, NOTES_DIR), backup.notes.head);
    restored.push(NOTES_DIR);
  } else if (existsSync(join(source, NOTES_DIR))) {
    await copyTree(join(source, NOTES_DIR), join(studyDir, NOTES_DIR));
    restored.push(NOTES_DIR);
  }
  if (existsSync(join(source, SOURCES_DIR))) {
    await copyTree(join(source, SOURCES_DIR), join(studyDir, SOURCES_DIR));
    restored.push(SOURCES_DIR);
  }
  return { backup, asideDir, restored };
}

/**
 * Moves study.db (with its write-ahead log files), notes/ and sources/ into a new folder
 * in the study folder. The database goes first: while the app has it open Windows refuses
 * the move, which stops the restore before anything has changed.
 */
async function moveCurrentDataAside(studyDir: string, asideName: string): Promise<string | null> {
  const present = [DB_FILE_NAME, `${DB_FILE_NAME}-wal`, `${DB_FILE_NAME}-shm`, NOTES_DIR, SOURCES_DIR].filter((n) => existsSync(join(studyDir, n)));
  if (present.length === 0) return null;
  const aside = join(studyDir, asideName);
  await mkdir(aside);
  for (const name of present) {
    try {
      await rename(join(studyDir, name), join(aside, name));
    } catch (e) {
      if ((await readdir(aside)).length === 0) await rmdir(aside);
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`Could not move ${name} aside (${why}). Is Otto's Library still open? Close it and try again.`);
    }
  }
  return aside;
}

/** Rebuilds the notes repository from a bundle: every branch and tag, with the same branch checked out. */
async function restoreNotesFromBundle(bundle: string, notesDir: string, head: string | null): Promise<void> {
  if (head === null) {
    // The repository had no branch checked out; a clone picks one.
    await git(["clone", "-q", bundle, notesDir]);
    await git(["remote", "remove", "origin"], notesDir);
    return;
  }
  await mkdir(notesDir, { recursive: true });
  await git(["init", "-q"], notesDir);
  await git(["symbolic-ref", "HEAD", head], notesDir);
  await git(["fetch", "-q", "--update-head-ok", bundle, "+refs/*:refs/*"], notesDir);
  await git(["reset", "-q", "--hard", "HEAD"], notesDir);
}

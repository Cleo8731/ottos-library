// Putting a backup back into the study folder. The backup is first copied into a folder of its own inside the study folder and
// checked there, so a damaged backup, a missing file or a full disk is found while the present record is still in use. Then the
// present study.db, notes/ and sources/ are moved, not deleted, into a dated folder inside the study folder
// ("before-restore-<time>"), and the copies are moved into their places. Moves inside one folder take no time and are undone when
// one of them fails, so the study folder holds either the whole backup or the record it had.
// The app must have closed the database before the moves: Settings > Study record closes it from `beforeSwap`, and
// `npm run restore` is for when the app is closed.
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { systemClock, type Clock } from "../clock.ts";
import { DB_FILE_NAME } from "../db.ts";
import { newestKnownSchema, readSchemaVersion } from "../study-record/manifest.ts";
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
  /**
   * Runs once the backup is copied and has passed its checks, just before the present record is moved: the app backs up the present
   * record here and closes everything that holds a file of the study folder. When it throws, nothing in the study folder has changed.
   */
  beforeSwap?: () => Promise<void>;
}

export interface RestoreResult {
  backup: BackupRecord;
  /** The folder the replaced data went into; null if the study folder held none. */
  asideDir: string | null;
  /** What was put back: "study.db", "notes", "sources". */
  restored: string[];
}

/** The start of the name of the folder a replaced record is kept in, inside the study folder. */
const ASIDE = "before-restore-";
/** The start of the name of the folder a backup is copied into and checked in, inside the study folder. It never holds anything but copies. */
const INCOMING = "restoring-";

/** Whether an entry of the study folder is one a restore made: an earlier record kept aside, or the copy of a backup. Neither is a part of the study record. */
export function isRestoreFolder(name: string): boolean {
  return name.startsWith(ASIDE) || name.startsWith(INCOMING);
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
  const backup = findBackup(await listBackups(backupDir), options.query);
  await mkdir(studyDir, { recursive: true });
  await removeUnfinished(studyDir);
  const time = nameForTime((options.clock ?? systemClock)());
  const incoming = join(studyDir, `${INCOMING}${time}`);
  try {
    await mkdir(incoming);
    const restored = await copyAndCheck(join(backupDir, backup.name), backup, incoming);
    await options.beforeSwap?.();
    const asideDir = await swap(studyDir, incoming, restored, join(studyDir, `${ASIDE}${time}`));
    return { backup, asideDir, restored };
  } finally {
    // It holds only copies of what is in the backup, so one that cannot be deleted now is cleared by the next restore.
    await rm(incoming, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Deletes the copy an earlier restore was making when it was cut off. */
async function removeUnfinished(studyDir: string): Promise<void> {
  for (const name of await readdir(studyDir)) if (name.startsWith(INCOMING)) await rm(join(studyDir, name), { recursive: true, force: true });
}

/**
 * Copies a backup's parts into `into`, as they will stand in the study folder, and checks them: they may have been damaged since the
 * backup was taken. Throws when a check fails or a part the backup's record names is not there. Returns the names of the parts.
 */
async function copyAndCheck(source: string, backup: BackupRecord, into: string): Promise<string[]> {
  const parts = [DB_FILE_NAME];
  const database = join(into, DB_FILE_NAME);
  if (!existsSync(join(source, DB_FILE_NAME))) throw new Error("The backup has no database; nothing was changed.");
  await copyFile(join(source, DB_FILE_NAME), database);
  const databaseCheck = checkDatabaseFile(database);
  if (databaseCheck !== "ok") throw new Error(`The backup's database failed its check (${databaseCheck}); nothing was changed.`);
  // The app refuses to open a database that a newer version of it made, so such a backup would leave it unable to start.
  const version = readSchemaVersion(database);
  if (version > newestKnownSchema()) throw new Error("A newer version of Otto's Library made this backup. Update the app first; nothing was changed.");

  const bundle = join(source, NOTES_BUNDLE);
  if (existsSync(bundle)) {
    await verifyBundle(bundle);
    await restoreNotesFromBundle(bundle, join(into, NOTES_DIR), backup.notes.head);
    parts.push(NOTES_DIR);
  } else if (existsSync(join(source, NOTES_DIR))) {
    await copyTree(join(source, NOTES_DIR), join(into, NOTES_DIR));
    parts.push(NOTES_DIR);
  } else if (backup.notes.kind !== "none") {
    throw new Error("The backup's notes are missing; nothing was changed.");
  }

  const held = existsSync(join(source, SOURCES_DIR)) ? (await copyTree(join(source, SOURCES_DIR), join(into, SOURCES_DIR))).files : null;
  if (backup.sourceFiles !== null && (held ?? 0) < backup.sourceFiles) {
    throw new Error(`The backup has only ${held ?? 0} of its ${backup.sourceFiles} source files; nothing was changed.`);
  }
  if (held !== null) parts.push(SOURCES_DIR);
  return parts;
}

interface Move {
  from: string;
  to: string;
}

/**
 * Moves the present record into `aside` and the checked copies into its place; when a move fails, the moves before it are undone.
 * The present database goes first: while the app has it open Windows refuses the move, which stops the restore before anything has
 * changed. The backup's database comes last, so a study folder never has a database without the notes and sources that belong to it.
 * Returns the folder the present record is in, or null when there was none.
 */
async function swap(studyDir: string, incoming: string, parts: readonly string[], aside: string): Promise<string | null> {
  const present = [DB_FILE_NAME, `${DB_FILE_NAME}-wal`, `${DB_FILE_NAME}-shm`, NOTES_DIR, SOURCES_DIR].filter((n) => existsSync(join(studyDir, n)));
  if (present.length > 0) await mkdir(aside);
  const moves: Move[] = [
    ...present.map((n) => ({ from: join(studyDir, n), to: join(aside, n) })),
    ...[...parts].reverse().map((n) => ({ from: join(incoming, n), to: join(studyDir, n) })),
  ];
  const done: Move[] = [];
  try {
    for (const move of moves) {
      await rename(move.from, move.to);
      done.push(move);
    }
  } catch (e) {
    await undo(done, aside);
    if (present.length > 0) await rmdir(aside);
    throw new Error(`A file of the study folder could not be moved (${messageOf(e)}). Something is still using it: another program, or Otto's Library if it is open. Nothing was changed.`);
  }
  return present.length > 0 ? aside : null;
}

/** Takes the moves back, the last one first. */
async function undo(done: readonly Move[], aside: string): Promise<void> {
  try {
    for (const move of [...done].reverse()) await rename(move.to, move.from);
  } catch (e) {
    throw new Error(`The restore stopped half way and could not be undone (${messageOf(e)}). Nothing is lost: what is missing from the study folder is in ${aside}.`);
  }
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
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

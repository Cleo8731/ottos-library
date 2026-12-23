// Exporting the study record: everything in the study folder as one zip file.
// The record is first copied into a temporary folder, the way a backup copies it, and that folder is zipped:
//   study.db           one consistent snapshot, made while the app has the database open and is writing (SQLite's VACUUM INTO)
//   everything else    notes/ (with its git history), sources/ and any other folder or file of the study folder, copied as they are,
//                      but not an earlier record that a restore kept there: like a backup, it is not a part of the record
//   otto-export.json   when it was exported, by which app version, and the database's schema version
// The zip holds the study folder and nothing from anywhere else: not the keys, the look or the backups.
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { copyDatabase } from "../backup/take.ts";
import { checkDatabaseFile } from "../backup/check.ts";
import { copyTree, treeStats } from "../backup/files.ts";
import { isRestoreFolder } from "../backup/restore.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { DB_FILE_NAME } from "../db.ts";
import { checkNotesRepository, EXPORT_MANIFEST, readSchemaVersion, type ExportManifest } from "./manifest.ts";
import { createZip, windowsTarPath } from "./zip.ts";

export interface ExportOptions {
  studyDir: string;
  /** The zip file to write; an existing file there is replaced only when the new one is whole. */
  zipPath: string;
  appVersion: string;
  clock?: Clock;
  /** The zip program (tests may point it elsewhere). */
  tar?: string | undefined;
  /** Where the temporary copy is made; the system's temporary folder by default. */
  tempRoot?: string | undefined;
}

export interface ExportSummary {
  sizeBytes: number;
  /** The files in the zip, not counting folders. */
  fileCount: number;
}

/** The study folder's database files: the database and the two files SQLite keeps beside it while it is open. The snapshot replaces them. */
export const DATABASE_FILES: readonly string[] = [DB_FILE_NAME, `${DB_FILE_NAME}-wal`, `${DB_FILE_NAME}-shm`];

/** Writes the zip. Throws a message in plain words when it cannot; the file at `zipPath` is then left as it was. */
export async function exportStudyRecord(options: ExportOptions): Promise<ExportSummary> {
  const { studyDir, zipPath } = options;
  const clock = options.clock ?? systemClock;
  const stage = await mkdtemp(join(options.tempRoot ?? tmpdir(), "otto-export-"));
  const partial = `${zipPath}.partial`;
  try {
    const snapshot = join(stage, DB_FILE_NAME);
    copyDatabase(join(studyDir, DB_FILE_NAME), snapshot);
    const check = checkDatabaseFile(snapshot);
    if (check !== "ok") throw new Error(`the copy of the database failed its check (${check})`);

    for (const entry of await readdir(studyDir, { withFileTypes: true })) {
      if (DATABASE_FILES.includes(entry.name) || entry.name === EXPORT_MANIFEST || isRestoreFolder(entry.name)) continue;
      const from = join(studyDir, entry.name);
      const to = join(stage, entry.name);
      if (entry.isDirectory()) {
        await copyTree(from, to);
      } else if (entry.isFile()) {
        await copyFile(from, to);
        const info = await stat(from);
        await utimes(to, info.atime, info.mtime);
      }
    }
    try {
      await checkNotesRepository(join(stage, "notes"));
    } catch (e) {
      throw new Error(`the notes' history did not copy cleanly, so no zip was made; try again (${e instanceof Error ? e.message : String(e)})`);
    }

    const manifest: ExportManifest = {
      about: "Otto's Library study record. The study folder's contents are beside this file; import them with Settings > Study record > Import.",
      exportedAt: timestamp(clock()),
      appVersion: options.appVersion,
      schemaVersion: readSchemaVersion(snapshot),
    };
    await writeFile(join(stage, EXPORT_MANIFEST), JSON.stringify(manifest, null, 2) + "\n");

    await mkdir(dirname(zipPath), { recursive: true });
    const entries = (await readdir(stage)).sort();
    await createZip(partial, stage, entries, options.tar ?? windowsTarPath());
    await rename(partial, zipPath);
    return { sizeBytes: (await stat(zipPath)).size, fileCount: (await treeStats(stage)).files };
  } catch (e) {
    await rm(partial, { force: true });
    throw new Error(`The study record was not exported: ${e instanceof Error ? e.message : String(e)}.`);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

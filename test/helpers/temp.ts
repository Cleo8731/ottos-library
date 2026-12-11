// A temporary study folder for a test, removed afterwards.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStudyDb, type StudyDb } from "../../src/core/db.ts";
import { STUDY_DIR_ENV } from "../../src/core/study-folder.ts";

export interface TempStudy {
  dir: string;
  db: StudyDb;
  /** Closes the database and deletes the folder. */
  dispose(): void;
}

export function tempStudyDir(): { dir: string; remove(): void } {
  const dir = mkdtempSync(join(tmpdir(), "otto-test-"));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A new study folder in the temp folder with its database open. */
export function tempStudy(): TempStudy {
  const { dir, remove } = tempStudyDir();
  const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
  return {
    dir,
    db,
    dispose() {
      db.close();
      remove();
    },
  };
}

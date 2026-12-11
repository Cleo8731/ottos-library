// What export and import share: the small file that sits beside the record inside a zip, and the checks on a database and a
// notes repository.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { git } from "../backup/git.ts";
import { MIGRATIONS } from "../migrations.ts";

/** The file beside the record inside a zip. It is not part of the study folder, so import never copies it in. */
export const EXPORT_MANIFEST = "otto-export.json";

export interface ExportManifest {
  about: string;
  /** When the zip was made, ISO 8601 in UTC. */
  exportedAt: string;
  appVersion: string;
  /** The newest migration the exported database had. */
  schemaVersion: number;
}

/** The newest database schema version this app's migrations know. */
export function newestKnownSchema(): number {
  return MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);
}

/** The newest migration a database file has had, read without changing the file; throws when the file has no schema_version table. */
export function readSchemaVersion(dbPath: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_version").get() as { version: number };
    return row.version;
  } finally {
    db.close();
  }
}

/**
 * Checks that a copy of the notes repository is whole: every commit, folder and file it points to is there. A copy made
 * while a note was being committed could miss one. Does nothing for a notes folder that is not a repository yet.
 */
export async function checkNotesRepository(notesDir: string): Promise<void> {
  if (!existsSync(join(notesDir, ".git"))) return;
  await git(["fsck", "--connectivity-only", "--no-dangling"], notesDir);
}

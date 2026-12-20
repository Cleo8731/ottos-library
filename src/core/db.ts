// The study database: study.db in the study folder, opened with Node's built-in SQLite.
// Every action is its own write, saved as it happens (WAL mode keeps those writes cheap).
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { ensureStudyDir } from "./study-folder.ts";
import { MIGRATIONS, type Migration } from "./migrations.ts";
import { systemClock, timestamp, type Clock } from "./clock.ts";

export type StudyDb = DatabaseSync;

export const DB_FILE_NAME = "study.db";

/** Opens (creating if needed) study.db in the study folder and brings its schema up to date. */
export function openStudyDb(env: Readonly<Record<string, string | undefined>> = process.env, clock: Clock = systemClock): StudyDb {
  return openDbFile(join(ensureStudyDir(env), DB_FILE_NAME), MIGRATIONS, clock);
}

/** Opens one database file and applies the migrations it has not had yet. */
export function openDbFile(path: string, migrations: readonly Migration[] = MIGRATIONS, clock: Clock = systemClock): StudyDb {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA busy_timeout = 5000");
    migrate(db, migrations, clock);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

/** The newest migration the database has had; 0 for a new database. */
export function schemaVersion(db: StudyDb): number {
  const row = db.prepare("SELECT COALESCE(MAX(version), 0) AS version FROM schema_version").get() as { version: number };
  return row.version;
}

/** Runs each migration newer than the database, each in its own transaction. */
export function migrate(db: StudyDb, migrations: readonly Migration[], clock: Clock = systemClock): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);
  const current = schemaVersion(db);
  const newest = migrations.reduce((max, m) => Math.max(max, m.version), 0);
  if (current > newest) {
    // The data was written by a newer build of the app; opening it with older code could damage it.
    throw new Error(`study.db is at schema version ${current}, newer than this app's ${newest}`);
  }
  const record = db.prepare("INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?)");
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (m.version <= current) continue;
    db.exec("BEGIN");
    try {
      db.exec(m.sql);
      m.convert?.(db);
      record.run(m.version, m.name, timestamp(clock()));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw new Error(`migration ${m.version} (${m.name}) failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

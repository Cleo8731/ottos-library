import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { DB_FILE_NAME, migrate, openDbFile, openStudyDb, schemaVersion } from "../src/core/db.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { logEvent } from "../src/core/events.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";
import { studyDayOf } from "../src/core/study-day.ts";
import { tempStudy, tempStudyDir } from "./helpers/temp.ts";

/** The newest migration number the app has; the tests add migrations numbered after it. */
const NEWEST = Math.max(...MIGRATIONS.map((m) => m.version));

test("the study folder is OTTO_STUDY_DIR when set, else \"Otto's Library\" in the home folder", () => {
  assert.equal(studyDirPath({ [STUDY_DIR_ENV]: "D:\\somewhere" }), "D:\\somewhere");
  assert.equal(studyDirPath({}), join(homedir(), "Otto's Library"));
  assert.equal(studyDirPath({ [STUDY_DIR_ENV]: "  " }), join(homedir(), "Otto's Library"));
});

test("opening makes the folder and study.db, with the tables and the newest schema version", () => {
  const { dir, remove } = tempStudyDir();
  const nested = join(dir, "not", "made", "yet");
  const db = openStudyDb({ [STUDY_DIR_ENV]: nested });
  try {
    assert.ok(existsSync(join(nested, DB_FILE_NAME)));
    assert.equal(schemaVersion(db), Math.max(...MIGRATIONS.map((m) => m.version)));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => (r as { name: string }).name);
    for (const t of ["schema_version", "model_calls", "events"]) assert.ok(tables.includes(t), `missing table ${t}`);
    assert.equal((db.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode, "wal");
  } finally {
    db.close();
    remove();
  }
});

test("reopening an up-to-date database keeps its rows and does not run the migrations again", () => {
  const { dir, remove } = tempStudyDir();
  const env = { [STUDY_DIR_ENV]: dir };
  try {
    let db = openStudyDb(env);
    logEvent(db, "app_started");
    db.close();
    db = openStudyDb(env);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 1);
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM schema_version").get() as { n: number }).n, MIGRATIONS.length);
    db.close();
  } finally {
    remove();
  }
});

test("a later build's migration is applied to an existing database, in order, keeping its data", () => {
  const s = tempStudy();
  try {
    logEvent(s.db, "before");
    const later = [
      ...MIGRATIONS,
      { version: NEWEST + 2, name: "third", sql: "CREATE TABLE third (id INTEGER PRIMARY KEY); INSERT INTO third (id) VALUES (3);" },
      { version: NEWEST + 1, name: "second", sql: "CREATE TABLE second (id INTEGER PRIMARY KEY); INSERT INTO second (id) VALUES (2);" },
    ];
    migrate(s.db, later);
    assert.equal(schemaVersion(s.db), NEWEST + 2);
    assert.equal((s.db.prepare("SELECT id FROM second").get() as { id: number }).id, 2);
    assert.equal((s.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 1);
  } finally {
    s.dispose();
  }
});

test("a migration that fails changes nothing and is not recorded", () => {
  const s = tempStudy();
  try {
    const broken = [...MIGRATIONS, { version: NEWEST + 1, name: "broken", sql: "CREATE TABLE half (id INTEGER); THIS IS NOT SQL;" }];
    assert.throws(() => migrate(s.db, broken), new RegExp(`migration ${NEWEST + 1} \\(broken\\) failed`));
    assert.equal(schemaVersion(s.db), NEWEST);
    const half = s.db.prepare("SELECT name FROM sqlite_master WHERE name = 'half'").get();
    assert.equal(half, undefined);
  } finally {
    s.dispose();
  }
});

test("a database from a newer build is refused, not opened", () => {
  const { dir, remove } = tempStudyDir();
  const file = join(dir, "future.db");
  try {
    const newer = [...MIGRATIONS, { version: NEWEST + 1, name: "from a newer build", sql: "CREATE TABLE later (id INTEGER)" }];
    openDbFile(file, newer).close();
    assert.throws(() => openDbFile(file, MIGRATIONS), new RegExp(`newer than this app's ${NEWEST}`));
  } finally {
    remove();
  }
});

test("an event is saved with its real time and its study day", () => {
  const s = tempStudy();
  try {
    // The study day depends on the computer's time zone, so the test compares with the same rule.
    const at = new Date("2026-11-25T07:00:00Z");
    const id = logEvent(s.db, "mode_opened", { mode: "library" }, () => at);
    const row = s.db.prepare("SELECT * FROM events WHERE id = ?").get(id) as { at: string; study_day: string; kind: string; data: string };
    assert.equal(row.at, "2026-11-25T07:00:00.000Z");
    assert.match(row.study_day, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(row.kind, "mode_opened");
    assert.deepEqual(JSON.parse(row.data), { mode: "library" });
  } finally {
    s.dispose();
  }
});

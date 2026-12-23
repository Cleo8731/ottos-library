// Export and import of the whole study record as a zip (Settings > Study record). Every test works in temporary folders:
// the study folders, the backups folder and the zip files are all made here, and removed afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { crc32 } from "node:zlib";
import { listBackups, type BackupRecord } from "../src/core/backup/record.ts";
import { takeBackup } from "../src/core/backup/take.ts";
import { DB_FILE_NAME, openDbFile, openStudyDb, type StudyDb } from "../src/core/db.ts";
import { logEvent } from "../src/core/events.ts";
import { firstRunDone } from "../src/core/learner.ts";
import { NoteStore } from "../src/core/notes/store.ts";
import { MIGRATIONS } from "../src/core/migrations.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { exportStudyRecord } from "../src/core/study-record/export.ts";
import { prepareImport } from "../src/core/study-record/import.ts";
import { EXPORT_MANIFEST, newestKnownSchema, type ExportManifest } from "../src/core/study-record/manifest.ts";
import { StudyRecordTransfer, suggestedExportName, type TransferDeps } from "../src/core/study-record/transfer.ts";
import { windowsTarPath } from "../src/core/study-record/zip.ts";
import { isResetConfirmation } from "../src/shared/study-record.ts";
import { fillSharedRecord, sharedRecord } from "./helpers/shared-record.ts";

const TAR = windowsTarPath();
const skip = existsSync(TAR) ? false : "needs Windows' tar.exe";

/** A work area: study folder "a" (the one exported), study folder "b" (the one replaced), a backups folder, a temp folder for the work and a folder for zips. */
function area() {
  const root = mkdtempSync(join(tmpdir(), "otto-record-test-"));
  const dirs = { root, a: join(root, "a"), b: join(root, "b"), backups: join(root, "backups"), work: join(root, "work"), zips: join(root, "zips") };
  for (const d of [dirs.a, dirs.b, dirs.work, dirs.zips]) mkdirSync(d);
  return { ...dirs, remove: () => rmSync(root, { recursive: true, force: true }) };
}

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, encoding: "utf8" });
}

/** Fills a study folder: a database (open, as in the running app, with its latest writes still in the write-ahead log), notes in git with two commits, and sources with a nested folder and an empty one. */
function fill(dir: string, tag: string): StudyDb {
  const db = openStudyDb({ [STUDY_DIR_ENV]: dir });
  for (let i = 0; i < 5; i++) logEvent(db, "test_event", { tag, i });
  const notes = join(dir, "notes");
  mkdirSync(notes);
  gitIn(notes, "init", "-q", "--initial-branch=main");
  writeFileSync(join(notes, "one.md"), `# One ${tag}\n`);
  gitIn(notes, "add", "-A");
  gitIn(notes, "commit", "-q", "-m", "first");
  writeFileSync(join(notes, "two.md"), `# Two ${tag}\n`);
  gitIn(notes, "add", "-A");
  gitIn(notes, "commit", "-q", "-m", "second");
  mkdirSync(join(dir, "sources", "practice", "files"), { recursive: true });
  mkdirSync(join(dir, "sources", "empty"));
  writeFileSync(join(dir, "sources", "page.html"), `<p>${tag}</p>`);
  writeFileSync(join(dir, "sources", "practice", "files", "data.bin"), Buffer.from([0, 1, 2, 255, 254, 253]));
  return db;
}

/** Every file under a folder (relative, with "/"), each with a hash of its bytes, and each folder; the database and its -wal and -shm files are read through SQLite instead. */
function listTree(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      const rel = relative(dir, path).replaceAll("\\", "/");
      if (entry.isDirectory()) {
        out.push(`${rel}/`);
        walk(path);
      } else if (!rel.startsWith(DB_FILE_NAME)) {
        out.push(`${rel} ${createHash("sha1").update(readFileSync(path)).digest("hex")}`);
      }
    }
  };
  walk(dir);
  return out.sort();
}

function eventTags(dbPath: string): string[] {
  const db = openDbFile(dbPath);
  try {
    return (db.prepare("SELECT data FROM events WHERE kind = 'test_event' ORDER BY id").all() as { data: string }[]).map((r) => r.data);
  } finally {
    db.close();
  }
}

function zipEntries(zip: string): string[] {
  return execFileSync(TAR, ["-t", "-f", zip], { encoding: "utf8" }).split(/\r?\n/).filter((l) => l !== "");
}

/** Makes a zip of a folder's top-level entries, as Export does. */
function zipOf(dir: string, zip: string, ...entries: string[]): string {
  execFileSync(TAR, ["--format", "zip", "-c", "-f", zip, "-C", dir, "--", ...entries]);
  return zip;
}

interface Spies {
  restarts: number;
  stops: number;
  backups: BackupRecord[];
  shown: string[];
}

/** A transfer with the dialogs, backup, stop and restart replaced by plain functions. The backup is a real one, into the work area's backups folder. */
function transferFor(a: ReturnType<typeof area>, studyDir: string, opts: { save?: string | null; open?: string | null; backup?: TransferDeps["backup"]; stop?: () => void; clock?: TransferDeps["clock"] } = {}) {
  const spies: Spies = { restarts: 0, stops: 0, backups: [], shown: [] };
  const transfer = new StudyRecordTransfer({
    studyDir,
    backupDir: a.backups,
    appVersion: "9.9.9-test",
    chooseSavePath: async () => opts.save ?? null,
    chooseOpenPath: async () => opts.open ?? null,
    showInFolder: (p) => spies.shown.push(p),
    backup:
      opts.backup ??
      (async (reason) => {
        const record = await takeBackup({ studyDir, backupDir: a.backups, reason });
        spies.backups.push(record);
        return record;
      }),
    stopEverything: opts.stop ?? (() => void spies.stops++),
    restart: () => void spies.restarts++,
    tempRoot: a.work,
    ...(opts.clock === undefined ? {} : { clock: opts.clock }),
  });
  return { transfer, spies };
}

test("the suggested name carries the date: Otto's Library study record YYYY-MM-DD.zip", () => {
  assert.equal(suggestedExportName(new Date(2026, 11, 5, 9, 30)), "Otto's Library study record 2026-12-05.zip");
});

test("export then import brings the whole record back: database, notes with their history, sources", { skip }, async () => {
  const a = area();
  const dbA = fill(a.a, "from A");
  const dbB = fill(a.b, "this computer");
  try {
    const zip = join(a.zips, "record.zip");
    // The database is open and its newest writes are still in the write-ahead log, as in the running app.
    const exported = await transferFor(a, a.a, { save: zip }).transfer.exportRecord();
    assert.equal(exported.state, "done");
    if (exported.state === "done") {
      assert.equal(exported.fileName, "record.zip");
      assert.equal(exported.sizeBytes, statSync(zip).size);
      assert.ok(exported.fileCount > 5);
    }
    assert.deepEqual(readdirSync(a.work), [], "the temporary copy is removed");

    // The zip holds the study folder's top level and the small manifest, nothing else.
    const top = new Set(zipEntries(zip).map((e) => e.split("/")[0]));
    assert.deepEqual([...top].sort(), [EXPORT_MANIFEST, "notes", "sources", DB_FILE_NAME].sort());
    assert.ok(zipEntries(zip).includes("sources/empty/"), "an empty folder is kept");

    // Import into the other computer's folder.
    const { transfer, spies } = transferFor(a, a.b, { open: zip });
    const chosen = await transfer.chooseImport();
    assert.equal(chosen.state, "ready");
    if (chosen.state === "ready") {
      assert.equal(chosen.offer.fileName, "record.zip");
      assert.equal(chosen.offer.appVersion, "9.9.9-test");
      assert.ok(chosen.offer.exportedAt !== null && !Number.isNaN(Date.parse(chosen.offer.exportedAt)));
    }
    assert.equal(listTree(a.b).some((l) => l.startsWith("notes/two.md")), true, "nothing is replaced before Replace");
    assert.ok(eventTags(join(a.b, DB_FILE_NAME)).every((t) => t.includes("this computer")));

    const wanted = listTree(a.a);
    dbB.close(); // what stopEverything does in the app
    const result = await transfer.replace();
    assert.deepEqual(result, { state: "restarting" });
    assert.equal(spies.stops, 1);
    assert.equal(spies.restarts, 1);

    // A backup of the replaced record was made first, and it holds the old record.
    assert.equal(spies.backups.length, 1);
    const [backup] = await listBackups(a.backups);
    assert.ok(backup?.ok);
    assert.equal(backup.reason, "before-import");
    assert.deepEqual(eventTags(join(a.backups, backup.name, DB_FILE_NAME)).length, 5);
    assert.ok(eventTags(join(a.backups, backup.name, DB_FILE_NAME)).every((t) => t.includes("this computer")));

    // The study folder now matches the exported one.
    assert.deepEqual(listTree(a.b), wanted);
    assert.deepEqual(eventTags(join(a.b, DB_FILE_NAME)), eventTags(join(a.a, DB_FILE_NAME)));
    assert.ok(!readdirSync(a.b).some((n) => n.startsWith("before-import") || n === EXPORT_MANIFEST || n.endsWith("-wal") || n.endsWith("-shm")));
    assert.equal(gitIn(join(a.b, "notes"), "log", "--format=%H"), gitIn(join(a.a, "notes"), "log", "--format=%H"));
    assert.equal(gitIn(join(a.b, "notes"), "status", "--porcelain"), "");
    assert.deepEqual(readdirSync(a.work), [], "the unpacked copy is removed");

    // The new record opens with the app's migrations.
    openStudyDb({ [STUDY_DIR_ENV]: a.b }).close();
  } finally {
    dbA.close();
    try {
      dbB.close();
    } catch {
      /* already closed */
    }
    a.remove();
  }
});

test("moving a shared study record keeps the courses' decisions, the pending lesson and one ladder with its history", { skip }, async () => {
  const a = area();
  const from = openStudyDb({ [STUDY_DIR_ENV]: a.a });
  const target = { [STUDY_DIR_ENV]: a.b };
  const old = openStudyDb(target);
  try {
    await fillSharedRecord(from, a.a);
    const before = await sharedRecord(from, a.a);
    const zip = join(a.zips, "shared.zip");
    assert.equal((await transferFor(a, a.a, { save: zip }).transfer.exportRecord()).state, "done");
    const { transfer } = transferFor(a, a.b, { open: zip, stop: () => old.close() });
    assert.equal((await transfer.chooseImport()).state, "ready");
    assert.equal((await transfer.replace()).state, "restarting");
    const imported = openStudyDb(target);
    try {
      assert.deepEqual(await sharedRecord(imported, a.b), before);
    } finally {
      imported.close();
    }
  } finally {
    from.close();
    if (old.isOpen) old.close();
    a.remove();
  }
});

test("the manifest says when, by which app version and at which schema version", { skip }, async () => {
  const a = area();
  const db = fill(a.a, "x");
  try {
    const zip = join(a.zips, "m.zip");
    const at = new Date("2026-12-05T10:00:00Z");
    await exportStudyRecord({ studyDir: a.a, zipPath: zip, appVersion: "1.2.3", clock: () => at, tempRoot: a.work });
    const out = join(a.root, "unpacked");
    mkdirSync(out);
    execFileSync(TAR, ["-x", "-f", zip, "-C", out]);
    const manifest = JSON.parse(readFileSync(join(out, EXPORT_MANIFEST), "utf8")) as ExportManifest;
    assert.equal(manifest.exportedAt, at.toISOString());
    assert.equal(manifest.appVersion, "1.2.3");
    assert.equal(manifest.schemaVersion, newestKnownSchema());
  } finally {
    db.close();
    a.remove();
  }
});

test("the zip holds nothing from outside the study folder", { skip }, async () => {
  const a = area();
  const db = fill(a.a, "x");
  try {
    // Neighbours of the study folder: the keys' folder, the look, the backups.
    mkdirSync(join(a.root, "settings"));
    writeFileSync(join(a.root, "settings", "deepgram-key.bin"), "SECRET-KEY");
    writeFileSync(join(a.root, "settings", "theme.json"), "{}");
    mkdirSync(join(a.backups, "2026-01-01T00-00-00Z"), { recursive: true });
    writeFileSync(join(a.backups, "2026-01-01T00-00-00Z", "backup.json"), "{}");
    const zip = join(a.zips, "only.zip");
    await exportStudyRecord({ studyDir: a.a, zipPath: zip, appVersion: "1", tempRoot: a.work });
    const names = zipEntries(zip);
    for (const bad of ["settings", "deepgram", "theme", "backup", "..", "zips", "work"]) assert.ok(!names.some((n) => n.includes(bad)), `no entry holds "${bad}"`);
    const bytes = readFileSync(zip);
    assert.ok(!bytes.includes("SECRET-KEY"));
    // Exactly the study folder's files (the database through its snapshot) plus the manifest.
    const inFolder = new Set(listTree(a.a).map((l) => l.split(" ")[0]));
    const inZip = new Set(names.filter((n) => n !== `${EXPORT_MANIFEST}` && n !== DB_FILE_NAME).map((n) => n.replace(/\/$/, "")));
    for (const n of inZip) assert.ok([...inFolder].some((f) => f?.replace(/\/$/, "") === n), `${n} is in the study folder`);
  } finally {
    db.close();
    a.remove();
  }
});

test("a failed export leaves an existing file as it was and no temporary copy", { skip }, async () => {
  const a = area();
  const db = fill(a.a, "x");
  try {
    const zip = join(a.zips, "keep.zip");
    writeFileSync(zip, "the earlier file");
    const { transfer } = transferFor(a, a.a, { save: zip });
    const broken = new StudyRecordTransfer({
      studyDir: a.a,
      backupDir: a.backups,
      appVersion: "1",
      chooseSavePath: async () => zip,
      chooseOpenPath: async () => null,
      showInFolder: () => undefined,
      backup: async () => { throw new Error("not used"); },
      stopEverything: () => undefined,
      restart: () => undefined,
      tar: join(a.root, "no-such-tar.exe"),
      tempRoot: a.work,
    });
    const result = await broken.exportRecord();
    assert.equal(result.state, "failed");
    if (result.state === "failed") assert.match(result.reason, /was not exported/);
    assert.equal(readFileSync(zip, "utf8"), "the earlier file");
    assert.deepEqual(readdirSync(a.zips), ["keep.zip"]);
    assert.deepEqual(readdirSync(a.work), []);
    // Cancelling the save dialog writes nothing.
    const cancelled = await transferFor(a, a.a, { save: null }).transfer.exportRecord();
    assert.deepEqual(cancelled, { state: "cancelled" });
    // Show in Explorer opens the last saved file.
    const ok = transferFor(a, a.a, { save: join(a.zips, "shown.zip") });
    assert.equal((await ok.transfer.exportRecord()).state, "done");
    ok.transfer.showExport();
    assert.deepEqual(ok.spies.shown, [join(a.zips, "shown.zip")]);
    void transfer;
  } finally {
    db.close();
    a.remove();
  }
});

/** Runs an import of a zip into a study folder and checks it was refused with a reason, with the folder unchanged and no temporary copy left. */
async function assertRefused(a: ReturnType<typeof area>, zip: string, reason: RegExp): Promise<void> {
  const before = listTree(a.b);
  const tags = eventTags(join(a.b, DB_FILE_NAME));
  const { transfer, spies } = transferFor(a, a.b, { open: zip });
  const result = await transfer.chooseImport();
  assert.equal(result.state, "refused");
  if (result.state === "refused") assert.match(result.reason, reason);
  assert.match(JSON.stringify(result), /Nothing was changed/);
  assert.deepEqual(readdirSync(a.work), [], "the unpacked copy is removed");
  assert.deepEqual(listTree(a.b), before);
  assert.deepEqual(eventTags(join(a.b, DB_FILE_NAME)), tags);
  assert.equal(spies.stops + spies.restarts + spies.backups.length, 0);
  // Pressing Replace now does nothing either.
  assert.equal((await transfer.replace()).state, "failed");
}

test("import refuses a zip with no study.db, a corrupt study.db, no notes, a newer schema, and a file that is not a zip", { skip }, async () => {
  const a = area();
  const dbB = fill(a.b, "this computer");
  try {
    // A good record to take pieces from.
    const dbA = fill(a.a, "from A");
    dbA.close();
    const good = join(a.zips, "good.zip");
    await exportStudyRecord({ studyDir: a.a, zipPath: good, appVersion: "1", tempRoot: a.work });
    const parts = join(a.root, "parts");
    mkdirSync(parts);
    execFileSync(TAR, ["-x", "-f", good, "-C", parts]);

    // No study.db.
    await assertRefused(a, zipOf(parts, join(a.zips, "nodb.zip"), "notes", "sources"), /no study\.db at its top/);

    // A corrupt study.db: bytes that are not a database, then a database with its pages damaged.
    const junk = join(a.root, "junk");
    mkdirSync(join(junk, "notes"), { recursive: true });
    writeFileSync(join(junk, DB_FILE_NAME), "this is not a database at all, only some text ".repeat(100));
    await assertRefused(a, zipOf(junk, join(a.zips, "junk.zip"), DB_FILE_NAME, "notes"), /database in this zip is damaged/);
    const damaged = join(a.root, "damaged");
    mkdirSync(damaged);
    const bytes = readFileSync(join(parts, DB_FILE_NAME));
    for (let i = 4096; i < bytes.length; i += 7) bytes[i] = 0xa5;
    writeFileSync(join(damaged, DB_FILE_NAME), bytes);
    execFileSync(TAR, ["-x", "-f", good, "-C", damaged, "notes"]);
    await assertRefused(a, zipOf(damaged, join(a.zips, "damaged.zip"), DB_FILE_NAME, "notes"), /database in this zip is damaged/);

    // No notes folder.
    await assertRefused(a, zipOf(parts, join(a.zips, "nonotes.zip"), DB_FILE_NAME, "sources"), /no notes folder/);

    // A database a newer version of the app made.
    const newer = join(a.root, "newer");
    mkdirSync(join(newer, "notes"), { recursive: true });
    const newerDb = openDbFile(join(newer, DB_FILE_NAME), [...MIGRATIONS, { version: newestKnownSchema() + 1, name: "from the future", sql: "CREATE TABLE future (id INTEGER)" }]);
    newerDb.close();
    await assertRefused(a, zipOf(newer, join(a.zips, "newer.zip"), DB_FILE_NAME, "notes"), /newer version of Otto's Library[^]*Install that version/);

    // A manifest that says newer, over a database that looks older.
    const claimed = join(a.root, "claimed");
    mkdirSync(claimed);
    execFileSync(TAR, ["-x", "-f", good, "-C", claimed]);
    const manifest = JSON.parse(readFileSync(join(claimed, EXPORT_MANIFEST), "utf8")) as ExportManifest;
    writeFileSync(join(claimed, EXPORT_MANIFEST), JSON.stringify({ ...manifest, schemaVersion: newestKnownSchema() + 5 }));
    await assertRefused(a, zipOf(claimed, join(a.zips, "claimed.zip"), DB_FILE_NAME, "notes", EXPORT_MANIFEST), /newer version/);

    // Not a zip at all.
    writeFileSync(join(a.zips, "notazip.zip"), "just some words");
    await assertRefused(a, join(a.zips, "notazip.zip"), /not a zip file the app can read/);
  } finally {
    dbB.close();
    a.remove();
  }
});

test("import takes a record made by an older version, and one with no manifest", { skip }, async () => {
  const a = area();
  const dbB = fill(a.b, "this computer");
  try {
    const old = join(a.root, "old");
    mkdirSync(join(old, "notes"), { recursive: true });
    const oldDb = openDbFile(join(old, DB_FILE_NAME), MIGRATIONS.slice(0, 1));
    oldDb.close();
    const zip = zipOf(old, join(a.zips, "old.zip"), DB_FILE_NAME, "notes");
    const { transfer, spies } = transferFor(a, a.b, { open: zip });
    const chosen = await transfer.chooseImport();
    assert.deepEqual(chosen, { state: "ready", offer: { fileName: "old.zip", exportedAt: null, appVersion: null } });
    dbB.close();
    assert.deepEqual(await transfer.replace(), { state: "restarting" });
    assert.equal(spies.restarts, 1);
    // Opening it runs the migrations the old record has not had.
    const db = openStudyDb({ [STUDY_DIR_ENV]: a.b });
    assert.equal((db.prepare("SELECT MAX(version) AS v FROM schema_version").get() as { v: number }).v, newestKnownSchema());
    db.close();
  } finally {
    a.remove();
  }
});

test("import makes a backup first, and replaces nothing when the backup fails or cannot run", { skip }, async () => {
  const a = area();
  const dbA = fill(a.a, "from A");
  const dbB = fill(a.b, "this computer");
  try {
    const zip = join(a.zips, "r.zip");
    await exportStudyRecord({ studyDir: a.a, zipPath: zip, appVersion: "1", tempRoot: a.work });
    const before = listTree(a.b);
    const tags = eventTags(join(a.b, DB_FILE_NAME));

    const failedRecord: BackupRecord = { name: "x-FAILED", at: new Date().toISOString(), reason: "before-import", ok: false, error: "the disk is full", durationMs: 0, sizeBytes: 0, databaseCheck: null, notes: { kind: "none", head: null }, sourceFiles: null };
    for (const backup of [async () => failedRecord, async (): Promise<BackupRecord> => { throw new Error("the backups folder is not reachable"); }]) {
      const { transfer, spies } = transferFor(a, a.b, { open: zip, backup });
      assert.equal((await transfer.chooseImport()).state, "ready");
      const result = await transfer.replace();
      assert.equal(result.state, "failed");
      if (result.state === "failed") {
        assert.match(result.reason, /backup[^]*nothing was replaced/);
        assert.equal(result.restarting, false);
      }
      assert.equal(spies.stops, 0, "nothing is closed");
      assert.equal(spies.restarts, 0, "the app is not restarted");
      assert.deepEqual(listTree(a.b), before);
      assert.deepEqual(eventTags(join(a.b, DB_FILE_NAME)), tags);
      assert.equal(readdirSync(a.b).filter((n) => n.startsWith("before-import")).length, 0);
    }
  } finally {
    dbA.close();
    dbB.close();
    a.remove();
  }
});

test("a swap that cannot finish puts the old record back and restarts on it", { skip: skip || (process.platform !== "win32" && "relies on Windows refusing to move an open database") }, async () => {
  const a = area();
  const dbA = fill(a.a, "from A");
  const dbB = fill(a.b, "this computer");
  try {
    const zip = join(a.zips, "r.zip");
    await exportStudyRecord({ studyDir: a.a, zipPath: zip, appVersion: "1", tempRoot: a.work });
    const before = listTree(a.b);
    const tags = eventTags(join(a.b, DB_FILE_NAME));
    // The app's work is not closed (the database stays open), so Windows refuses to move study.db.
    const { transfer, spies } = transferFor(a, a.b, { open: zip });
    assert.equal((await transfer.chooseImport()).state, "ready");
    const result = await transfer.replace();
    assert.equal(result.state, "failed");
    if (result.state === "failed") {
      assert.equal(result.restarting, true);
      assert.match(result.reason, /restarting on the record you had/);
    }
    assert.equal(spies.restarts, 1);
    assert.deepEqual(listTree(a.b), before);
    assert.deepEqual(eventTags(join(a.b, DB_FILE_NAME)), tags);
    assert.equal(readdirSync(a.b).filter((n) => n.startsWith("before-import")).length, 0);
  } finally {
    dbA.close();
    dbB.close();
    a.remove();
  }
});

/** A zip with stored (uncompressed) entries, written by hand, so a test can make names tar itself would not write ("../x"). */
function handMadeZip(path: string, files: Record<string, string>): void {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(path, Buffer.concat([...locals, centralBytes, end]));
}

test("a zip with names that climb out of the folder writes nothing outside it", { skip }, async () => {
  const a = area();
  const dbB = fill(a.b, "this computer");
  try {
    // The unpacking folder is two levels down, so "../../../" would land in the work area's parent.
    const deepTemp = join(a.work, "one", "two");
    mkdirSync(deepTemp, { recursive: true });
    const zip = join(a.zips, "hostile.zip");
    handMadeZip(zip, { "../evil1.txt": "x", "../../evil2.txt": "x", "../../../evil3.txt": "x", "/evil4.txt": "x", "study.db": "not a database" });
    const result = await prepareImport({ zipPath: zip, tempRoot: deepTemp });
    assert.equal(result.ok, false);
    for (const where of [deepTemp, join(a.work, "one"), a.work, a.root]) {
      assert.ok(!readdirSync(where).some((n) => n.startsWith("evil")), `no evil file in ${where}`);
    }
    assert.ok(!existsSync("C:\\evil4.txt"));
    assert.deepEqual(readdirSync(deepTemp), []);
  } finally {
    dbB.close();
    a.remove();
  }
});

test("a reset is confirmed by typing Otto's Library: spaces at the ends are ignored, the apostrophe may be curly, capitals count", () => {
  assert.equal(isResetConfirmation("Otto's Library"), true);
  assert.equal(isResetConfirmation("  Otto's Library 	"), true);
  assert.equal(isResetConfirmation("Otto’s Library"), true);
  for (const wrong of ["", "otto", "Otto", "Otto's", "otto's library", "OTTO'S LIBRARY", "Ottos Library", "Otto's  Library", "Otto's Library!", "Otto`s Library", "Otto‘s Library"]) {
    assert.equal(isResetConfirmation(wrong), false, JSON.stringify(wrong));
  }
});

test("reset makes a backup first, and deletes nothing when the backup fails or cannot run", async () => {
  const a = area();
  const db = fill(a.b, "this computer");
  try {
    const before = listTree(a.b);
    const tags = eventTags(join(a.b, DB_FILE_NAME));
    const failedRecord: BackupRecord = { name: "x-FAILED", at: new Date().toISOString(), reason: "before-reset", ok: false, error: "the disk is full", durationMs: 0, sizeBytes: 0, databaseCheck: null, notes: { kind: "none", head: null }, sourceFiles: null };
    for (const backup of [async () => failedRecord, async (): Promise<BackupRecord> => { throw new Error("the backups folder is not reachable"); }]) {
      const { transfer, spies } = transferFor(a, a.b, { backup });
      const result = await transfer.reset();
      assert.equal(result.state, "failed");
      if (result.state === "failed") {
        assert.match(result.reason, /backup[^]*nothing was deleted/);
        assert.equal(result.restarting, false);
      }
      assert.equal(spies.stops, 0, "nothing is closed");
      assert.equal(spies.restarts, 0, "the app is not restarted");
      assert.deepEqual(listTree(a.b), before);
      assert.deepEqual(eventTags(join(a.b, DB_FILE_NAME)), tags);
      assert.equal(readdirSync(a.b).filter((n) => n.startsWith("before-reset")).length, 0);
    }
  } finally {
    db.close();
    a.remove();
  }
});

test("a reset takes a before-reset backup, closes the work, leaves the study folder empty with no aside folder, and restarts; the next start is a first run", async () => {
  const a = area();
  const db = fill(a.b, "this computer");
  try {
    // Closing the work closes the database, as the app does; Windows would refuse to move study.db otherwise.
    const { transfer, spies } = transferFor(a, a.b, { stop: () => db.close() });
    assert.deepEqual(await transfer.reset(), { state: "restarting" });
    assert.equal(spies.backups.length, 1);
    assert.equal(spies.backups[0]?.ok, true);
    assert.equal(spies.backups[0]?.reason, "before-reset");
    assert.equal((await listBackups(a.backups)).length, 1, "the backup is kept");
    assert.equal(spies.restarts, 1);
    assert.deepEqual(readdirSync(a.b), [], "the study folder is empty, with no aside folder left");

    // What the app does on its next start with the empty folder: a new database with no About me (the first run), and an empty notes repository.
    const fresh = openStudyDb({ [STUDY_DIR_ENV]: a.b });
    try {
      assert.equal(firstRunDone(fresh), false);
      const notes = await NoteStore.open(a.b, fresh);
      assert.deepEqual(notes.ids(), new Set());
    } finally {
      fresh.close();
    }
  } finally {
    a.remove();
  }
});

test("a reset that cannot move everything puts the old record back and restarts on it", { skip: process.platform !== "win32" && "relies on Windows refusing to move an open database" }, async () => {
  const a = area();
  const db = fill(a.b, "this computer");
  try {
    const before = listTree(a.b);
    const tags = eventTags(join(a.b, DB_FILE_NAME));
    // The app's work is not closed (the database stays open), so Windows refuses to move study.db.
    const { transfer, spies } = transferFor(a, a.b);
    const result = await transfer.reset();
    assert.equal(result.state, "failed");
    if (result.state === "failed") {
      assert.equal(result.restarting, true);
      assert.match(result.reason, /restarting on the record you had/);
      assert.match(result.reason, new RegExp(spies.backups[0]?.name ?? "no backup"));
    }
    assert.equal(spies.restarts, 1);
    assert.deepEqual(listTree(a.b), before);
    assert.deepEqual(eventTags(join(a.b, DB_FILE_NAME)), tags);
    assert.equal(readdirSync(a.b).filter((n) => n.startsWith("before-reset")).length, 0);
  } finally {
    db.close();
    a.remove();
  }
});

// ---- Restoring a backup ----

/** A study folder with a backup of it, and work done after that backup: an event, a committed note and a new source. The database is open, as in the app. */
async function studiedSinceBackup(a: ReturnType<typeof area>): Promise<{ db: StudyDb; backup: BackupRecord; atBackup: string[]; now: string[] }> {
  const db = fill(a.b, "before the backup");
  const atBackup = listTree(join(a.b, "sources"));
  const backup = await takeBackup({ studyDir: a.b, backupDir: a.backups, reason: "daily", clock: () => new Date(Date.now() - 3600_000) });
  assert.ok(backup.ok, backup.error ?? "");
  logEvent(db, "test_event", { tag: "after the backup" });
  writeFileSync(join(a.b, "notes", "three.md"), "# Three\n");
  gitIn(join(a.b, "notes"), "add", "-A");
  gitIn(join(a.b, "notes"), "commit", "-q", "-m", "third");
  writeFileSync(join(a.b, "sources", "later.html"), "<p>later</p>");
  return { db, backup, atBackup, now: listTree(a.b) };
}

const commits = (dir: string): string[] => gitIn(join(dir, "notes"), "log", "--format=%s").trim().split("\n");
const studied = (dir: string): number => eventTags(join(dir, DB_FILE_NAME)).length;
const restoreFolders = (dir: string): string[] => readdirSync(dir).filter((n) => n.startsWith("before-restore-") || n.startsWith("restoring-"));

test("a restore puts the record back to the backup, and a second restore from the same list undoes it", async () => {
  const a = area();
  const { db, backup, atBackup } = await studiedSinceBackup(a);
  try {
    const { transfer, spies } = transferFor(a, a.b, { stop: () => db.close() });
    assert.deepEqual((await transfer.backups()).map((b) => [b.name, b.reason, b.ok]), [[backup.name, "daily", true]]);
    assert.deepEqual(await transfer.restore(backup.name), { state: "restarting" });
    assert.equal(spies.restarts, 1);
    assert.equal(studied(a.b), 5);
    assert.deepEqual(commits(a.b), ["second", "first"]);
    assert.deepEqual(listTree(join(a.b, "sources")), atBackup);
    assert.equal(readFileSync(join(a.b, "notes", "one.md"), "utf8"), "# One before the backup\n", "the notes' line ends are as they were");
    openStudyDb({ [STUDY_DIR_ENV]: a.b }).close();

    // The record it replaced is in the list, and is kept in the study folder too.
    const list = await transfer.backups();
    assert.deepEqual(list.map((b) => b.reason), ["before-restore", "daily"]);
    assert.equal(restoreFolders(a.b).length, 1);
    assert.equal(studied(join(a.b, restoreFolders(a.b)[0]!)), 6);

    // The undo runs a moment later, as after the restart: two restores in one second would share a folder's name.
    const later = transferFor(a, a.b, { clock: () => new Date(Date.now() + 5000) });
    assert.deepEqual(await later.transfer.restore(list[0]!.name), { state: "restarting" });
    assert.equal(studied(a.b), 6);
    assert.deepEqual(commits(a.b), ["third", "second", "first"]);
    assert.ok(existsSync(join(a.b, "sources", "later.html")));
    assert.equal(restoreFolders(a.b).length, 2);
  } finally {
    if (db.isOpen) db.close();
    a.remove();
  }
});

test("a bad backup is refused before anything closes: damaged, incomplete, from a newer app, failed, or gone", async () => {
  const a = area();
  const { db, backup, now } = await studiedSinceBackup(a);
  try {
    const { transfer, spies } = transferFor(a, a.b);
    const kept = join(a.backups, backup.name);
    const refused = async (name: string, reason: RegExp): Promise<void> => {
      const result = await transfer.restore(name);
      assert.equal(result.state, "failed");
      if (result.state !== "failed") return;
      assert.match(result.reason, reason);
      assert.equal(result.restarting, false);
      assert.deepEqual(listTree(a.b), now);
      assert.equal(studied(a.b), 6);
      assert.deepEqual([spies.stops, spies.restarts, spies.backups.length], [0, 0, 0]);
    };
    // A name that is only the start of the backup's name is not the backup the user pressed.
    await refused(backup.name.slice(0, 10), /no longer in the backups folder/);
    rmSync(join(kept, "sources", "page.html"));
    await refused(backup.name, /only 1 of its 2 source files; nothing was changed/);
    rmSync(join(kept, "notes.bundle"));
    await refused(backup.name, /notes are missing; nothing was changed/);
    const newer = openDbFile(join(kept, DB_FILE_NAME), [...MIGRATIONS, { version: newestKnownSchema() + 1, name: "from the future", sql: "CREATE TABLE future (id INTEGER)" }]);
    newer.close();
    await refused(backup.name, /newer version of Otto's Library/);
    writeFileSync(join(kept, DB_FILE_NAME), "not a database ".repeat(1000));
    await refused(backup.name, /database failed its check .*nothing was changed/);
    const record = JSON.parse(readFileSync(join(kept, "backup.json"), "utf8")) as BackupRecord;
    writeFileSync(join(kept, "backup.json"), JSON.stringify({ ...record, ok: false, error: "the disk was full" }));
    await refused(backup.name, /failed its checks \(the disk was full\)/);
  } finally {
    db.close();
    a.remove();
  }
});

test("a restore changes nothing when the current record cannot be backed up first", async () => {
  const a = area();
  const { db, backup, now } = await studiedSinceBackup(a);
  try {
    const { transfer, spies } = transferFor(a, a.b, { backup: async (reason) => ({ ...backup, reason, ok: false, error: "the disk is full" }) });
    const result = await transfer.restore(backup.name);
    assert.equal(result.state, "failed");
    if (result.state === "failed") {
      assert.match(result.reason, /could not be backed up \(the disk is full\), so nothing was changed/);
      assert.equal(result.restarting, false);
    }
    assert.deepEqual(listTree(a.b), now);
    assert.equal(spies.stops + spies.restarts, 0);
  } finally {
    db.close();
    a.remove();
  }
});

test("a restore that is stopped half way leaves the record as it was, and the app restarts on it", { skip: process.platform === "win32" ? false : "a folder with an open file can be moved on this system" }, async () => {
  const a = area();
  const { db, backup, now } = await studiedSinceBackup(a);
  // Another program reads a source: Windows refuses to move the sources, after the database and the notes have moved.
  const held = openSync(join(a.b, "sources", "page.html"), "r");
  try {
    const { transfer, spies } = transferFor(a, a.b, { stop: () => db.close() });
    const result = await transfer.restore(backup.name);
    assert.equal(result.state, "failed");
    if (result.state === "failed") {
      assert.match(result.reason, /could not be moved .*sources.*Nothing was changed\. The app is restarting\./s);
      assert.equal(result.restarting, true);
    }
    assert.equal(spies.restarts, 1);
    assert.deepEqual(listTree(a.b), now);
    assert.equal(studied(a.b), 6);
    assert.deepEqual(spies.backups.map((b) => b.reason), ["before-restore"]);
  } finally {
    closeSync(held);
    if (db.isOpen) db.close();
    a.remove();
  }
});

test("the zip leaves out the records that restores kept in the study folder", { skip }, async () => {
  const a = area();
  const db = fill(a.a, "x");
  try {
    for (const name of ["before-restore-2026-12-05T10-00-00Z", "restoring-2026-12-05T10-00-00Z"]) {
      mkdirSync(join(a.a, name));
      writeFileSync(join(a.a, name, DB_FILE_NAME), "an earlier record");
    }
    const zip = join(a.zips, "r.zip");
    await exportStudyRecord({ studyDir: a.a, zipPath: zip, appVersion: "1", tempRoot: a.work });
    assert.deepEqual([...new Set(zipEntries(zip).map((e) => e.split("/")[0]))].sort(), [EXPORT_MANIFEST, "notes", "sources", DB_FILE_NAME].sort());
  } finally {
    db.close();
    a.remove();
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkDatabaseFile } from "../src/core/backup/check.ts";
import { listBackups, type BackupRecord } from "../src/core/backup/record.ts";
import { restoreBackup } from "../src/core/backup/restore.ts";
import { selectBackupsToKeep } from "../src/core/backup/retention.ts";
import { createBackupService } from "../src/core/backup/service.ts";
import { takeBackup } from "../src/core/backup/take.ts";
import { DB_FILE_NAME, openStudyDb } from "../src/core/db.ts";
import { logEvent } from "../src/core/events.ts";
import { STUDY_DIR_ENV } from "../src/core/study-folder.ts";
import { fillSharedRecord, sharedRecord } from "./helpers/shared-record.ts";

/** A study folder and an empty backups folder, both in the temp folder. */
function setup() {
  const root = mkdtempSync(join(tmpdir(), "otto-backup-test-"));
  const studyDir = join(root, "study");
  const backupDir = join(root, "backups");
  mkdirSync(studyDir);
  return { root, studyDir, backupDir, remove: () => rmSync(root, { recursive: true, force: true }) };
}

function gitIn(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { cwd: dir, encoding: "utf8" });
}

/** Makes notes/ a repository with two commits, the second on a second branch. */
function makeNotesRepo(studyDir: string): void {
  const notes = join(studyDir, "notes");
  mkdirSync(notes);
  gitIn(notes, "init", "-q");
  writeFileSync(join(notes, "a.md"), "first note\n");
  gitIn(notes, "add", "-A");
  gitIn(notes, "commit", "-q", "-m", "first");
  gitIn(notes, "checkout", "-q", "-b", "side");
  writeFileSync(join(notes, "b.md"), "second note\n");
  gitIn(notes, "add", "-A");
  gitIn(notes, "commit", "-q", "-m", "second");
  gitIn(notes, "checkout", "-q", "-");
}

function countEvents(dbPath: string, kind?: string): number {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const sql = kind === undefined ? "SELECT COUNT(*) AS n FROM events" : "SELECT COUNT(*) AS n FROM events WHERE kind = ?";
    const row = (kind === undefined ? db.prepare(sql).get() : db.prepare(sql).get(kind)) as { n: number };
    return row.n;
  } finally {
    db.close();
  }
}

test("a backup taken while the database is open and being written holds a consistent copy", async () => {
  const s = setup();
  const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
  // The "app": another program keeps writing to the same database file.
  const writer = spawn(process.execPath, [join(import.meta.dirname, "helpers", "writer.ts"), join(s.studyDir, DB_FILE_NAME)], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise<void>((resolve) => writer.once("exit", () => resolve()));
  try {
    await new Promise<void>((resolve, reject) => {
      writer.stdout.on("data", (chunk: Buffer) => {
        if (chunk.toString().includes("ready")) resolve();
      });
      writer.once("exit", () => reject(new Error("the writer stopped before it was ready")));
    });
    const counts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const record = await takeBackup({ studyDir: s.studyDir, backupDir: s.backupDir, reason: "test" });
      assert.ok(record.ok, record.error ?? "");
      const copy = join(s.backupDir, record.name, DB_FILE_NAME);
      assert.equal(checkDatabaseFile(copy), "ok");
      // Every transaction wrote one "a" and one "b" together, so a consistent copy has equal counts.
      const a = countEvents(copy, "a");
      assert.equal(a, countEvents(copy, "b"));
      assert.ok(a > 0);
      counts.push(a);
    }
    assert.ok(counts[2]! >= counts[0]!, "later backups hold at least what earlier ones did");
  } finally {
    writer.kill();
    await exited;
    db.close();
    s.remove();
  }
});

test("a backup holds the notes as a bundle and the sources, and its record and the manifest say so", async () => {
  const s = setup();
  const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
  try {
    makeNotesRepo(s.studyDir);
    mkdirSync(join(s.studyDir, "sources", "deep"), { recursive: true });
    writeFileSync(join(s.studyDir, "sources", "page.html"), "<p>saved</p>");
    writeFileSync(join(s.studyDir, "sources", "deep", "paper.txt"), "paper");
    const service = createBackupService({ studyDir: s.studyDir, backupDir: s.backupDir });

    const first = await service.backupNow("test");
    assert.ok(first.ok, first.error ?? "");
    assert.equal(first.notes.kind, "bundle");
    assert.equal(first.sourceFiles, 2);
    assert.ok(existsSync(join(s.backupDir, first.name, "notes.bundle")));
    assert.ok(existsSync(join(s.backupDir, first.name, "sources", "deep", "paper.txt")));

    const manifest = JSON.parse(readFileSync(join(s.backupDir, "manifest.json"), "utf8")) as { backups: BackupRecord[] };
    assert.deepEqual(manifest.backups.map((b) => b.name), [first.name]);
    assert.equal(manifest.backups[0]?.reason, "test");

    // A second backup shares the unchanged source files with the first instead of copying them again.
    const second = await service.backupNow("test");
    assert.ok(second.ok, second.error ?? "");
    assert.ok(statSync(join(s.backupDir, second.name, "sources", "page.html")).nlink > 1);
  } finally {
    db.close();
    s.remove();
  }
});

test("a notes repository with no commits yet is backed up as a plain copy", async () => {
  const s = setup();
  const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
  try {
    mkdirSync(join(s.studyDir, "notes"));
    gitIn(join(s.studyDir, "notes"), "init", "-q");
    writeFileSync(join(s.studyDir, "notes", "draft.md"), "not committed");
    const record = await takeBackup({ studyDir: s.studyDir, backupDir: s.backupDir, reason: "test" });
    assert.ok(record.ok, record.error ?? "");
    assert.equal(record.notes.kind, "copy");
    assert.equal(readFileSync(join(s.backupDir, record.name, "notes", "draft.md"), "utf8"), "not committed");
  } finally {
    db.close();
    s.remove();
  }
});

test("the check marks a damaged database copy, and a backup that fails it is kept aside, not counted as good", async () => {
  const s = setup();
  try {
    // A database large enough to have many pages, then damaged in the middle while closed.
    const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
    for (let i = 0; i < 2000; i++) logEvent(db, "filler", { text: "x".repeat(200), i });
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    const file = join(s.studyDir, DB_FILE_NAME);
    assert.equal(checkDatabaseFile(file), "ok");
    const bytes = readFileSync(file);
    bytes.fill(0xff, 8192, 8192 + 8192);
    writeFileSync(file, bytes);
    assert.notEqual(checkDatabaseFile(file), "ok");

    const service = createBackupService({ studyDir: s.studyDir, backupDir: s.backupDir });
    const record = await service.backupNow("test");
    assert.equal(record.ok, false);
    assert.ok(record.name.endsWith("-FAILED"));
    assert.ok(existsSync(join(s.backupDir, record.name)), "the failed backup is kept aside");
    assert.equal((await service.getStatus()).state, "failed");
    assert.equal((await service.getStatus()).lastGoodAt, null);
  } finally {
    s.remove();
  }
});

test("retention keeps the last 2 days, one per day for 30 days, one per month after, the newest, and a few failures", () => {
  const now = new Date(2026, 10, 24, 12, 0);
  const hoursAgo = (h: number): Date => new Date(now.getTime() - h * 3600_000);
  const at = (y: number, m: number, d: number, h: number): Date => new Date(y, m - 1, d, h, 0);
  const rec = (name: string, when: Date, ok = true): BackupRecord => ({
    name,
    at: when.toISOString(),
    reason: "test",
    ok,
    error: ok ? null : "failed",
    durationMs: 1,
    sizeBytes: 1,
    databaseCheck: ok ? "ok" : null,
    notes: { kind: "none", head: null },
    sourceFiles: null,
  });
  const records = [
    // The last 2 days: all kept.
    rec("recent-1", hoursAgo(1)),
    rec("recent-2", hoursAgo(20)),
    rec("recent-3", hoursAgo(40)),
    // 5 days ago, twice in one day: only the later one.
    rec("day5-morning", at(2026, 11, 19, 8)),
    rec("day5-evening", at(2026, 11, 19, 20)),
    // About 40 days ago, in October: one per month, the newest of the month.
    rec("oct-early", at(2026, 10, 3, 9)),
    rec("oct-late", at(2026, 10, 15, 20)),
    rec("oct-late-earlier", at(2026, 10, 15, 9)),
    // September and an old month on their own: kept as the month's one.
    rec("sep-only", at(2026, 9, 28, 9)),
    rec("sep-older", at(2026, 9, 2, 9)),
    // Failures: only the newest 3 within 14 days.
    rec("fail-1", hoursAgo(2), false),
    rec("fail-2", hoursAgo(30), false),
    rec("fail-3", hoursAgo(60), false),
    rec("fail-4", hoursAgo(90), false),
    rec("fail-ancient", at(2026, 11, 1, 9), false),
  ];
  const keep = selectBackupsToKeep(records, now);
  assert.deepEqual(
    records.filter((r) => keep.has(r.name)).map((r) => r.name).sort(),
    ["day5-evening", "fail-1", "fail-2", "fail-3", "oct-late", "recent-1", "recent-2", "recent-3", "sep-only"].sort(),
  );
  // A backup made before a restore is kept with no end, beside its day's or its month's newest.
  const before = (name: string, when: Date): BackupRecord => ({ ...rec(name, when), reason: "before-restore" });
  const restored = [rec("day5-evening", at(2026, 11, 19, 20)), before("day5-restore", at(2026, 11, 19, 8)), rec("sep-only", at(2026, 9, 28, 9)), before("sep-restore", at(2026, 9, 2, 9)), rec("now", hoursAgo(1))];
  assert.equal(selectBackupsToKeep(restored, now).size, 5);
  // The newest good backup is always kept, however old.
  const onlyOld = [rec("old-b", at(2025, 3, 2, 9)), rec("old-a", at(2025, 3, 1, 9))];
  assert.deepEqual([...selectBackupsToKeep(onlyOld, now)], ["old-b"]);
});

test("the daily check backs up only when the newest good backup is over 24 hours old, and backups taken together do not collide", async () => {
  const s = setup();
  const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
  try {
    let now = new Date("2026-11-24T08:00:00Z");
    const service = createBackupService({ studyDir: s.studyDir, backupDir: s.backupDir, clock: () => now });
    assert.ok((await service.runDailyCheck())?.ok, "no backup yet, so one is due");
    now = new Date("2026-11-25T07:00:00Z");
    assert.equal(await service.runDailyCheck(), null);
    now = new Date("2026-11-25T09:00:00Z");
    const due = await service.runDailyCheck();
    assert.equal(due?.reason, "daily");

    // Requests at once (the start-up backup, a session ending, a restore) each get their own backup, with their own reason; two with
    // one reason that wait together share one.
    const [one, two, three, four] = await Promise.all(["start", "session-ended", "before-restore", "session-ended"].map((r) => service.backupNow(r)));
    assert.deepEqual([one, two, three].map((r) => [r?.ok, r?.reason]), [[true, "start"], [true, "session-ended"], [true, "before-restore"]]);
    assert.equal(new Set([one, two, three].map((r) => r?.name)).size, 3);
    assert.equal(four?.name, two?.name);
    assert.equal((await service.getStatus()).state, "ok");
  } finally {
    db.close();
    s.remove();
  }
});

test("stopping the service waits for the backup that runs, and begins none of those that wait", async () => {
  const s = setup();
  const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
  try {
    const service = createBackupService({ studyDir: s.studyDir, backupDir: s.backupDir });
    const running = service.backupNow("start");
    const waiting = service.backupNow("session-ended");
    await service.stop();
    assert.deepEqual((await listBackups(s.backupDir)).map((r) => r.reason), ["start"]);
    assert.ok((await running).ok);
    assert.equal((await waiting).ok, false);
  } finally {
    db.close();
    s.remove();
  }
});

test("a restore puts a backup back and moves the current data aside, deleting nothing", async () => {
  const s = setup();
  try {
    const db = openStudyDb({ [STUDY_DIR_ENV]: s.studyDir });
    makeNotesRepo(s.studyDir);
    mkdirSync(join(s.studyDir, "sources"));
    writeFileSync(join(s.studyDir, "sources", "kept.txt"), "kept");
    logEvent(db, "before-backup");
    const mainBranch = gitIn(join(s.studyDir, "notes"), "rev-parse", "--abbrev-ref", "HEAD").trim();
    const record = await takeBackup({ studyDir: s.studyDir, backupDir: s.backupDir, reason: "test" });
    assert.ok(record.ok, record.error ?? "");

    // A bad day: more rows, a new commit on the notes, a deleted source.
    logEvent(db, "after-backup");
    writeFileSync(join(s.studyDir, "notes", "c.md"), "later note");
    gitIn(join(s.studyDir, "notes"), "add", "-A");
    gitIn(join(s.studyDir, "notes"), "commit", "-q", "-m", "later");
    rmSync(join(s.studyDir, "sources", "kept.txt"));
    db.close();

    const result = await restoreBackup({ studyDir: s.studyDir, backupDir: s.backupDir, query: "latest" });
    assert.deepEqual(result.restored, ["study.db", "notes", "sources"]);

    // The study folder is as it was at the backup.
    assert.equal(countEvents(join(s.studyDir, DB_FILE_NAME), "before-backup"), 1);
    assert.equal(countEvents(join(s.studyDir, DB_FILE_NAME), "after-backup"), 0);
    const notes = join(s.studyDir, "notes");
    assert.deepEqual(gitIn(notes, "log", "--format=%s").trim().split("\n"), ["first"]);
    assert.ok(gitIn(notes, "branch", "--list", "side").includes("side"), "every branch comes back");
    assert.equal(gitIn(notes, "rev-parse", "--abbrev-ref", "HEAD").trim(), mainBranch, "the same branch is checked out");
    assert.equal(readFileSync(join(s.studyDir, "sources", "kept.txt"), "utf8"), "kept");

    // What was there before is kept, not deleted.
    const aside = result.asideDir;
    assert.ok(aside !== null);
    assert.equal(countEvents(join(aside, DB_FILE_NAME), "after-backup"), 1);
    assert.ok(existsSync(join(aside, "notes", "c.md")));
  } finally {
    s.remove();
  }
});

test("backup and restore preserve both courses' requirements, sources, known depths, waiting work and shared Practice", async () => {
  const s = setup();
  const env = { [STUDY_DIR_ENV]: s.studyDir };
  const db = openStudyDb(env);
  try {
    await fillSharedRecord(db, s.studyDir);
    const before = await sharedRecord(db, s.studyDir);
    assert.deepEqual(before.lenses.map((l) => l.needs), ["Draw the switch.", "Use it on a map."]);
    assert.equal(before.skills[0]?.courses.length, 2);
    assert.equal(before.known.get("lib-01")?.depth, "Apply");
    const record = await takeBackup({ studyDir: s.studyDir, backupDir: s.backupDir, reason: "test" });
    assert.ok(record.ok, record.error ?? "");
    db.exec("DELETE FROM materials");
    db.close();
    await restoreBackup({ studyDir: s.studyDir, backupDir: s.backupDir, query: record.name });
    const restored = openStudyDb(env);
    try {
      assert.deepEqual(await sharedRecord(restored, s.studyDir), before);
    } finally {
      restored.close();
    }
  } finally {
    if (db.isOpen) db.close();
    s.remove();
  }
});

test("a failed backup cannot be restored", async () => {
  const s = setup();
  try {
    const failed = join(s.backupDir, "2026-11-24T10-00-00Z-FAILED");
    mkdirSync(failed, { recursive: true });
    const record = { name: "2026-11-24T10-00-00Z-FAILED", at: "2026-11-24T10:00:00.000Z", reason: "test", ok: false, error: "bad", durationMs: 1, sizeBytes: 0, databaseCheck: null, notes: { kind: "none", head: null }, sourceFiles: null };
    writeFileSync(join(failed, "backup.json"), JSON.stringify(record));
    assert.equal((await listBackups(s.backupDir)).length, 1);
    await assert.rejects(restoreBackup({ studyDir: s.studyDir, backupDir: s.backupDir, query: "2026-11-24T10" }), /failed its checks/);
    await assert.rejects(restoreBackup({ studyDir: s.studyDir, backupDir: s.backupDir, query: "latest" }), /no good backup/);
  } finally {
    s.remove();
  }
});

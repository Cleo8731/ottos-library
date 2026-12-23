// The backup service: decides when backups happen and keeps the backups folder tidy.
//   - one backup shortly after the app starts;
//   - the daily check, at start and every hour after: if the newest good backup is more
//     than 24 hours old, take one (it matters when the app stays open for days);
//   - backupNow(reason), for other builds to call (for example when a study session ends).
// Only one backup runs at a time; a request that arrives during one waits its turn and then
// gets a backup of its own, so it always contains what was saved before the request, and
// its record says the reason that was asked for.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { BackupStatus } from "../../shared/api.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import { listBackups, writeManifest, type BackupRecord } from "./record.ts";
import { selectBackupsToKeep } from "./retention.ts";
import { takeBackup } from "./take.ts";

const HOUR = 60 * 60 * 1000;
/** A new backup is due when the newest good one is older than this. */
export const DAILY_BACKUP_AFTER = 24 * HOUR;

export interface BackupServiceOptions {
  studyDir: string;
  backupDir: string;
  clock?: Clock;
  /** Called after each backup, good or failed. */
  onBackup?: (record: BackupRecord) => void;
  /** Called with a message when something around a backup went wrong (pruning, the manifest). */
  onProblem?: (message: string) => void;
  /** How long after start() the first backup begins, so the window opens first. */
  startDelayMs?: number;
}

export interface BackupService {
  /** Takes a backup now (after any backup already running). Never rejects: a failure comes back as a record with ok = false. */
  backupNow(reason: string): Promise<BackupRecord>;
  /** Takes a backup if the newest good one is more than 24 hours old; returns it, or null when none was due. */
  runDailyCheck(): Promise<BackupRecord | null>;
  getStatus(): Promise<BackupStatus>;
  /** Takes the start-up backup and begins the hourly check. */
  start(): void;
  /** Stops the timers and the callbacks; no waiting backup begins, and one already running finishes quietly. Resolves when nothing reads the study folder any more. */
  stop(): Promise<void>;
}

export function createBackupService(options: BackupServiceOptions): BackupService {
  const { studyDir, backupDir } = options;
  const clock = options.clock ?? systemClock;
  const startDelayMs = options.startDelayMs ?? 3000;

  /** The last backup in line: the one running, or the last of those that wait; undefined when there is none. */
  let last: Promise<BackupRecord> | undefined;
  /** The backups that wait, by reason. Two requests with one reason share a backup, since it begins after both. */
  const waiting = new Map<string, Promise<BackupRecord>>();
  let timers: NodeJS.Timeout[] = [];
  let stopped = false;
  /** When a backup could not even begin (the backups folder is unusable), so there is no record on disk to show it. */
  let couldNotBeginAt: string | null = null;

  async function run(reason: string): Promise<BackupRecord> {
    if (stopped) return failedWithoutFolder(timestamp(clock()), reason, new Error("the app is closing"));
    let record: BackupRecord;
    try {
      record = await takeBackup({ studyDir, backupDir, reason, clock });
      couldNotBeginAt = null;
    } catch (e) {
      const at = timestamp(clock());
      couldNotBeginAt = at;
      record = failedWithoutFolder(at, reason, e);
    }
    if (stopped) return record;
    try {
      await tidy();
    } catch (e) {
      options.onProblem?.(`tidying the backups folder failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    try {
      options.onBackup?.(record);
    } catch (e) {
      options.onProblem?.(`the backup callback failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    return record;
  }

  /** Deletes the backups the retention rule no longer keeps, then rewrites the manifest. */
  async function tidy(): Promise<void> {
    const all = await listBackups(backupDir);
    const keep = selectBackupsToKeep(all, clock());
    for (const r of all) {
      if (!keep.has(r.name)) await rm(join(backupDir, r.name), { recursive: true, force: true });
    }
    await writeManifest(backupDir, all.filter((r) => keep.has(r.name)));
  }

  function backupNow(reason: string): Promise<BackupRecord> {
    const shared = waiting.get(reason);
    if (shared !== undefined) return shared;
    const turn =
      last?.then(() => {
        waiting.delete(reason);
        return run(reason);
      }) ?? run(reason);
    const mine: Promise<BackupRecord> = turn.finally(() => {
      if (last === mine) last = undefined;
    });
    if (last !== undefined) waiting.set(reason, mine);
    last = mine;
    return mine;
  }

  async function runDailyCheck(): Promise<BackupRecord | null> {
    const newestGood = (await listBackups(backupDir)).find((r) => r.ok);
    const age = newestGood === undefined ? Infinity : clock().getTime() - Date.parse(newestGood.at);
    return age > DAILY_BACKUP_AFTER ? backupNow("daily") : null;
  }

  async function getStatus(): Promise<BackupStatus> {
    const all = await listBackups(backupDir);
    const newest = all[0];
    const lastGood = all.find((r) => r.ok);
    const lastGoodAt = lastGood?.at ?? null;
    if (couldNotBeginAt !== null && (newest === undefined || couldNotBeginAt > newest.at)) return { state: "failed", lastGoodAt };
    if (newest === undefined) return { state: "none", lastGoodAt };
    return { state: newest.ok ? "ok" : "failed", lastGoodAt };
  }

  function start(): void {
    stopped = false;
    const first = setTimeout(() => void backupNow("start"), startDelayMs);
    const hourly = setInterval(() => {
      runDailyCheck().catch((e: unknown) => options.onProblem?.(`the daily backup check failed: ${e instanceof Error ? e.message : String(e)}`));
    }, HOUR);
    // The timers never keep the program alive on their own.
    first.unref();
    hourly.unref();
    timers = [first, hourly];
  }

  async function stop(): Promise<void> {
    stopped = true;
    for (const t of timers) clearTimeout(t);
    timers = [];
    await last;
  }

  return { backupNow, runDailyCheck, getStatus, start, stop };
}

/** The record for a backup that could not start at all; it exists only in memory. */
function failedWithoutFolder(at: string, reason: string, e: unknown): BackupRecord {
  return {
    name: "",
    at,
    reason,
    ok: false,
    error: e instanceof Error ? e.message : String(e),
    durationMs: 0,
    sizeBytes: 0,
    databaseCheck: null,
    notes: { kind: "none", head: null },
    sourceFiles: null,
  };
}

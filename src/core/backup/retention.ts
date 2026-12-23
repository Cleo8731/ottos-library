// Which backups to keep. The rule, in one place:
//   - every good backup from the last 2 days;
//   - then the newest good backup of each calendar day, for 30 days;
//   - then the newest good backup of each calendar month, with no end;
//   - always the newest good backup, whatever its age (it is the one to restore from);
//   - every good backup taken just before a restore, with no end: it is the way back to the record the restore replaced, and
//     without this line the restored record's own backups of that day would take its place after 2 days;
//   - failed backups (kept aside for diagnosis): the newest 3, none older than 14 days.
// Anything else may be deleted. Days and months are in the computer's local time.
// The user kept this rule as it is (2026-11-27), at about 5 MB a backup.
import type { BackupRecord } from "./record.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const KEEP_ALL_FOR = 2 * DAY;
export const KEEP_DAILY_FOR = 30 * DAY;
export const KEEP_FAILED_FOR = 14 * DAY;
export const KEEP_FAILED_COUNT = 3;
/** The reason of the backup taken just before a restore (src/core/study-record/transfer.ts). */
export const BEFORE_RESTORE = "before-restore";

/** The folder names of the backups the rule keeps. */
export function selectBackupsToKeep(records: readonly BackupRecord[], now: Date): Set<string> {
  const keep = new Set<string>();
  const newestFirst = [...records].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const good = newestFirst.filter((r) => r.ok);
  const failed = newestFirst.filter((r) => !r.ok);

  const newest = good[0];
  if (newest !== undefined) keep.add(newest.name);
  for (const r of good) if (r.reason === BEFORE_RESTORE) keep.add(r.name);

  const seenDays = new Set<string>();
  const seenMonths = new Set<string>();
  for (const r of good) {
    const age = now.getTime() - new Date(r.at).getTime();
    const at = new Date(r.at);
    if (age <= KEEP_ALL_FOR) {
      keep.add(r.name);
      // A day already represented by a recent backup needs no older one.
      seenDays.add(localDay(at));
    } else if (age <= KEEP_DAILY_FOR) {
      const day = localDay(at);
      if (!seenDays.has(day)) keep.add(r.name);
      seenDays.add(day);
    } else {
      const month = localDay(at).slice(0, 7);
      if (!seenMonths.has(month)) keep.add(r.name);
      seenMonths.add(month);
    }
  }

  failed
    .filter((r) => now.getTime() - new Date(r.at).getTime() <= KEEP_FAILED_FOR)
    .slice(0, KEEP_FAILED_COUNT)
    .forEach((r) => keep.add(r.name));
  return keep;
}

/** "YYYY-MM-DD" in the computer's local time. */
function localDay(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

// Lists the backups and restores one into the study folder: `npm run restore`.
// All the work is in src/core/backup/restore.ts; this file reads the command line and prints.
import { BACKUP_DIR_ENV, backupDirPath } from "../src/core/backup/backup-folder.ts";
import { listBackups } from "../src/core/backup/record.ts";
import { restoreBackup } from "../src/core/backup/restore.ts";
import { STUDY_DIR_ENV, studyDirPath } from "../src/core/study-folder.ts";

const HELP = `Restore Otto's Library from a backup. Close the app first. While the app runs, Settings > Study record restores one too.

Usage:
  npm run restore                  list the backups, newest first
  npm run restore -- <name>        restore the backup with that name
  npm run restore -- latest        restore the newest good backup
  npm run restore -- --help        show this text

<name> is the folder name shown in the list (for example 2026-11-24T14-30-05Z).
The start of a name is enough when only one backup starts that way.

What a restore does:
  1. Copies the backup into the study folder, beside the current data, and checks it.
  2. Moves the current study.db, notes/ and sources/ into a new folder inside the
     study folder named before-restore-<time>. Nothing is deleted.
  3. Moves the backup's database, notes and sources into their place.
If a step fails, the study folder is left as it was.
To undo a restore, close the app and move those three items back from that folder.

Where things are (set the variables to use other folders):
  study folder    ${studyDirPath()}   (${STUDY_DIR_ENV})
  backups folder  ${backupDirPath()}   (${BACKUP_DIR_ENV})
`;

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return 0;
  }
  const backupDir = backupDirPath();
  if (args.length === 0) {
    const records = await listBackups(backupDir);
    console.log(`Backups in ${backupDir} (newest first, times in this computer's time zone):\n`);
    if (records.length === 0) console.log("  (none yet)");
    for (const r of records) {
      const state = r.ok ? "good" : "FAILED, cannot be restored";
      console.log(`  ${r.name}   ${formatTime(r.at)}   ${r.reason.padEnd(14)} ${formatSize(r.sizeBytes).padStart(9)}   ${state}`);
    }
    console.log("\nTo restore one: npm run restore -- <name>   (or: latest). More: npm run restore -- --help");
    return 0;
  }
  if (args.length > 1) {
    console.error("Give one backup name. See: npm run restore -- --help");
    return 1;
  }
  const query = args[0] ?? "";
  try {
    const result = await restoreBackup({ studyDir: studyDirPath(), backupDir, query });
    console.log(`Restored backup ${result.backup.name} (${formatTime(result.backup.at)}, ${result.backup.reason}) into ${studyDirPath()}.`);
    console.log(`Put back: ${result.restored.join(", ")}.`);
    console.log(result.asideDir === null ? "The study folder had no data to move aside." : `The data it replaced is in ${result.asideDir}.`);
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

process.exitCode = await main();

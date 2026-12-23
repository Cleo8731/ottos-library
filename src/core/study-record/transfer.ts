// The study record's export, import, reset and restore as the Settings tab uses them, with everything that touches Electron passed in:
// the two file dialogs, Explorer, the backup, closing the app's work, and the restart. A test drives it with plain functions.
// One thing happens at a time: an export, a replace, a reset or a restore that is running makes a second request wait for the first to end.
import { basename } from "node:path";
import { listBackups, type BackupRecord } from "../backup/record.ts";
import { restoreBackup } from "../backup/restore.ts";
import { BEFORE_RESTORE } from "../backup/retention.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { BackupLine, ChooseImportResult, ExportResult, ReplaceResult, ResetResult, RestoreResult } from "../../shared/study-record.ts";
import { exportStudyRecord } from "./export.ts";
import { discardImport, prepareImport, replaceStudyFolder, type PreparedImport } from "./import.ts";

export interface TransferDeps {
  studyDir: string;
  backupDir: string;
  appVersion: string;
  /** Opens the save dialog with this suggested file name; the path the user chose, or null for cancel. */
  chooseSavePath(suggestedName: string): Promise<string | null>;
  /** Opens the open dialog for zip files; the path the user chose, or null for cancel. */
  chooseOpenPath(): Promise<string | null>;
  /** Shows a file in Explorer. */
  showInFolder(path: string): void;
  /** Takes a backup of the current study folder now, for this reason ("before-import", "before-reset", "before-restore"); it never throws for a failed copy, but gives a record with ok = false. */
  backup(reason: string): Promise<BackupRecord>;
  /** Closes the database and everything that holds a file of the study folder (the backups, the librarian, the queues). */
  stopEverything(): void | Promise<void>;
  /** Restarts the app so everything opens the study folder fresh. */
  restart(): void;
  clock?: Clock;
  tar?: string | undefined;
  tempRoot?: string | undefined;
  newestSchema?: number | undefined;
}

/** "Otto's Library study record 2026-12-05.zip": the suggested name for an export, with the date in the computer's local time. */
export function suggestedExportName(at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `Otto's Library study record ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}.zip`;
}

/** The folder the old contents wait in while a replace or a reset runs: "before-import-2026-12-05T14-30-05Z". */
function asideName(prefix: "before-import" | "before-reset", at: Date): string {
  return `${prefix}-${at.toISOString().slice(0, 19).replaceAll(":", "-")}Z`;
}

export class StudyRecordTransfer {
  private pending: PreparedImport | undefined;
  private lastExport: string | undefined;
  private busy: Promise<unknown> = Promise.resolve();
  private readonly clock: Clock;
  private readonly deps: TransferDeps;

  constructor(deps: TransferDeps) {
    this.deps = deps;
    this.clock = deps.clock ?? systemClock;
  }

  /** Runs one operation after the one before it ends. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const next = this.busy.then(work, work);
    this.busy = next.catch(() => undefined);
    return next;
  }

  exportRecord(): Promise<ExportResult> {
    return this.alone(async () => {
      const chosen = await this.deps.chooseSavePath(suggestedExportName(this.clock()));
      if (chosen === null) return { state: "cancelled" };
      try {
        const summary = await exportStudyRecord({ studyDir: this.deps.studyDir, zipPath: chosen, appVersion: this.deps.appVersion, clock: this.clock, tar: this.deps.tar, tempRoot: this.deps.tempRoot });
        this.lastExport = chosen;
        return { state: "done", fileName: basename(chosen), ...summary };
      } catch (e) {
        return { state: "failed", reason: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  showExport(): void {
    if (this.lastExport !== undefined) this.deps.showInFolder(this.lastExport);
  }

  chooseImport(): Promise<ChooseImportResult> {
    return this.alone(async () => {
      const chosen = await this.deps.chooseOpenPath();
      if (chosen === null) return { state: "cancelled" };
      await this.dropPending();
      const result = await prepareImport({ zipPath: chosen, tar: this.deps.tar, tempRoot: this.deps.tempRoot, newestSchema: this.deps.newestSchema });
      if (!result.ok) return { state: "refused", fileName: basename(chosen), reason: result.reason };
      this.pending = result.prepared;
      const { fileName, exportedAt, appVersion } = result.prepared;
      return { state: "ready", offer: { fileName, exportedAt, appVersion } };
    });
  }

  cancelImport(): Promise<void> {
    return this.alone(() => this.dropPending());
  }

  /**
   * The user's Replace. A backup of the current record comes first; only if it is good does anything close or change.
   * Once the database is closed the app cannot go on, so every outcome from there on restarts it: on the new record when
   * the swap worked, on the earlier one (put back by replaceStudyFolder) when it did not.
   */
  replace(): Promise<ReplaceResult> {
    return this.alone(async () => {
      const prepared = this.pending;
      if (prepared === undefined) return { state: "failed", reason: "No file is chosen. Choose the zip again.", restarting: false };

      let backup: BackupRecord;
      try {
        backup = await this.deps.backup("before-import");
      } catch (e) {
        return { state: "failed", reason: `The backup of the current record could not be made (${e instanceof Error ? e.message : String(e)}), so nothing was replaced.`, restarting: false };
      }
      if (!backup.ok) {
        return { state: "failed", reason: `The backup of the current record failed (${backup.error ?? "unknown problem"}), so nothing was replaced.`, restarting: false };
      }

      try {
        await this.deps.stopEverything();
        await replaceStudyFolder(this.deps.studyDir, prepared, asideName("before-import", this.clock()));
      } catch (e) {
        await this.dropPending();
        this.deps.restart();
        return { state: "failed", reason: `The record could not be replaced (${e instanceof Error ? e.message : String(e)}). The app is restarting on the record you had; the backup ${backup.name} is also kept.`, restarting: true };
      }
      await this.dropPending();
      this.deps.restart();
      return { state: "restarting" };
    });
  }

  /**
   * The user's Reset: the study folder is emptied, so the app starts again as on a new computer (the first run). The order is the
   * same as for Replace: a good backup of the current record first, then the work closes, then everything in the study folder
   * moves aside and the aside folder is deleted. If a move fails, what moved is put back and the app restarts on the record it had.
   */
  reset(): Promise<ResetResult> {
    return this.alone(async () => {
      let backup: BackupRecord;
      try {
        backup = await this.deps.backup("before-reset");
      } catch (e) {
        return { state: "failed", reason: `The backup of the current record could not be made (${e instanceof Error ? e.message : String(e)}), so nothing was deleted.`, restarting: false };
      }
      if (!backup.ok) {
        return { state: "failed", reason: `The backup of the current record failed (${backup.error ?? "unknown problem"}), so nothing was deleted.`, restarting: false };
      }

      try {
        await this.deps.stopEverything();
        await replaceStudyFolder(this.deps.studyDir, null, asideName("before-reset", this.clock()));
      } catch (e) {
        this.deps.restart();
        return { state: "failed", reason: `The record could not be reset (${e instanceof Error ? e.message : String(e)}). The app is restarting on the record you had; the backup ${backup.name} is also kept.`, restarting: true };
      }
      this.deps.restart();
      return { state: "restarting" };
    });
  }

  /** Every backup, the newest first. */
  async backups(): Promise<BackupLine[]> {
    return (await listBackups(this.deps.backupDir)).map(({ name, at, reason, ok, error }) => ({ name, at, reason, ok, error }));
  }

  /**
   * The user's Restore: the study record goes back to a backup. The backup is copied and checked first, then the current record is
   * backed up, so that the restore can be undone from the same list; until both are good, nothing closes or changes. From there on the
   * app cannot go on, so every outcome restarts it: on the backup when the swap worked, on the record it had when it did not.
   */
  restore(name: string): Promise<RestoreResult> {
    return this.alone(async () => {
      let closed = false;
      try {
        // Only the backup the user pressed: restoreBackup would also take the start of a name, for the command line.
        if (!(await this.backups()).some((b) => b.name === name)) throw new Error("This backup is no longer in the backups folder. Nothing was changed.");
        await restoreBackup({
          studyDir: this.deps.studyDir,
          backupDir: this.deps.backupDir,
          query: name,
          clock: this.clock,
          beforeSwap: async () => {
            const backup = await this.deps.backup(BEFORE_RESTORE);
            if (!backup.ok) throw new Error(`The record as it is now could not be backed up (${backup.error ?? "unknown problem"}), so nothing was changed. With the app closed, "npm run restore" in the app's folder can still put a backup back.`);
            closed = true;
            await this.deps.stopEverything();
          },
        });
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        if (!closed) return { state: "failed", reason, restarting: false };
        this.deps.restart();
        return { state: "failed", reason: `${reason} The app is restarting.`, restarting: true };
      }
      this.deps.restart();
      return { state: "restarting" };
    });
  }

  private async dropPending(): Promise<void> {
    const prepared = this.pending;
    this.pending = undefined;
    // A temporary folder that cannot be deleted now is left for the system to clear.
    if (prepared !== undefined) await discardImport(prepared).catch(() => undefined);
  }
}

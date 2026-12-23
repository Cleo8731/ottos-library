// Settings > Study record: saving the whole study record as one zip file, replacing this computer's record with one, and putting a
// backup back.
// This is what the window and the main process agree on. The window never sees a file's path; it gets file names, sizes and outcomes.

/** What the window can ask for. `OttoApi` extends this. */
export interface StudyRecordApi {
  /** Where the study folder is on this computer. */
  getStudyRecordInfo(): Promise<StudyRecordInfo>;
  /** Opens the save dialog and, if the user picks a file, writes the study record into it as a zip. This can take a while for a large record. */
  exportStudyRecord(): Promise<ExportResult>;
  /** Shows the zip written by the last export in Explorer. */
  showExportedStudyRecord(): Promise<void>;
  /** Opens the open dialog and, if the user picks a zip, unpacks it into a temporary folder and checks it. Nothing in the study folder changes. */
  chooseStudyRecordImport(): Promise<ChooseImportResult>;
  /** Replaces the study record with the one chosen, after a backup of the current one; then the app restarts. */
  replaceStudyRecord(): Promise<ReplaceResult>;
  /** Drops the chosen file without importing it. */
  cancelStudyRecordImport(): Promise<void>;
  /** Empties the study folder, after a backup of the current record; then the app restarts on the first-run screen. The window must have checked the typed words with `isResetConfirmation` first. */
  resetStudyRecord(): Promise<ResetResult>;
  /** Every backup of the study record on this computer, the newest first. */
  listStudyRecordBackups(): Promise<BackupLine[]>;
  /** Puts the study record back to the backup with this name, after a backup of the current one; then the app restarts. */
  restoreStudyRecordBackup(name: string): Promise<RestoreResult>;
}

/** One backup, as the list shows it. */
export interface BackupLine {
  /** The backup's own name, which Restore sends back. */
  name: string;
  /** When it was made, ISO 8601. */
  at: string;
  /** Why it was made, as the app wrote it down; `backupReason` says it in words. */
  reason: string;
  /** False when the copy did not pass its checks, so it cannot be restored. */
  ok: boolean;
  /** What went wrong with one that failed. */
  error: string | null;
}

export interface StudyRecordInfo {
  /** The study folder's path. */
  folder: string;
}

export type ExportResult =
  | { state: "cancelled" }
  | { state: "done"; fileName: string; sizeBytes: number; fileCount: number }
  | { state: "failed"; reason: string };

/** What the confirm step says about the chosen file. */
export interface ImportOffer {
  fileName: string;
  /** When the zip was exported, ISO 8601; null for a zip with no otto-export.json. */
  exportedAt: string | null;
  /** The app version that exported it; null when not known. */
  appVersion: string | null;
}

export type ChooseImportResult =
  | { state: "cancelled" }
  /** The file is not a study record this app can use, in plain words. Nothing was changed. */
  | { state: "refused"; fileName: string; reason: string }
  | { state: "ready"; offer: ImportOffer };

export type ReplaceResult =
  /** The record is replaced and the app is about to restart. */
  | { state: "restarting" }
  /** Nothing was replaced. `restarting` is true when the app had already closed its database, so it restarts on the earlier record. */
  | { state: "failed"; reason: string; restarting: boolean };

/** The same two outcomes as a replace: the folder is emptied and the app is about to restart, or nothing was emptied. */
export type ResetResult = ReplaceResult;

/** The same two outcomes as a replace: the backup is in place and the app is about to restart, or nothing was changed. */
export type RestoreResult = ReplaceResult;

export const STUDY_RECORD_CHANNELS = {
  getStudyRecordInfo: "otto:get-study-record-info",
  exportStudyRecord: "otto:export-study-record",
  showExportedStudyRecord: "otto:show-exported-study-record",
  chooseStudyRecordImport: "otto:choose-study-record-import",
  replaceStudyRecord: "otto:replace-study-record",
  cancelStudyRecordImport: "otto:cancel-study-record-import",
  resetStudyRecord: "otto:reset-study-record",
  listStudyRecordBackups: "otto:list-study-record-backups",
  restoreStudyRecordBackup: "otto:restore-study-record-backup",
} as const;

/** The words the user types before a reset goes ahead. */
export const RESET_CONFIRMATION_PHRASE = "Otto's Library";

/**
 * Whether the typed text confirms a reset: the phrase exactly, in capitals as written, with spaces at either end ignored.
 * A curly apostrophe (what a phone or a word processor types) counts as the straight one.
 */
export function isResetConfirmation(typed: string): boolean {
  return typed.trim().replaceAll("\u2019", "'") === RESET_CONFIRMATION_PHRASE;
}

/** A file size in plain words: "812 KB", "5.3 MB", "1.2 GB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** What asked for each kind of backup, in the user's words. A lesson's backup names the lesson, so it is matched by its form below. */
const BACKUP_REASONS: Readonly<Record<string, string>> = {
  start: "When the app opened",
  daily: "Daily",
  "review sitting finished": "After a Review sitting",
  "practice item finished": "After a Practice problem",
  "practice conversation finished": "After a Practice conversation",
  "before-update": "Before an update",
  "before-import": "Before a zip replaced the record",
  "before-reset": "Before a reset",
  "before-restore": "Before a restore",
  "before-formula-pass": "Before the maths was rewritten",
};

/** Why a backup was made, in words: "Before an update". A reason this list does not know is shown as the backup has it. */
export function backupReason(reason: string): string {
  if (/^lesson .+ finished$/.test(reason)) return "After a lesson";
  return BACKUP_REASONS[reason] ?? reason;
}

/** The backups of one stretch of time. */
export interface BackupGroup {
  id: "today" | "yesterday" | "month" | "older";
  label: string;
  backups: BackupLine[];
}

/** The backups by how long ago they were made, in the order given; a stretch with none is left out. */
export function groupBackups(backups: readonly BackupLine[], now: Date): BackupGroup[] {
  const dayStart = (daysAgo: number): number => new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime();
  const [today, yesterday, month] = [dayStart(0), dayStart(1), dayStart(30)];
  const groups: BackupGroup[] = [
    { id: "today", label: "Today", backups: [] },
    { id: "yesterday", label: "Yesterday", backups: [] },
    { id: "month", label: "Last 30 days", backups: [] },
    { id: "older", label: "Older", backups: [] },
  ];
  for (const backup of backups) {
    const at = Date.parse(backup.at);
    const id = at >= today ? "today" : at >= yesterday ? "yesterday" : at >= month ? "month" : "older";
    groups.find((g) => g.id === id)?.backups.push(backup);
  }
  return groups.filter((g) => g.backups.length > 0);
}

/** When a backup was made, for its row: "2:33 PM" under Today and Yesterday, whose name says the day, else "Thu, Dec 17, 9:14 PM", with the year when it is another one. */
export function backupTime(at: string, now: Date): string {
  const made = new Date(at);
  const time = { hour: "numeric", minute: "2-digit" } as const;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if ([now, yesterday].some((day) => day.toDateString() === made.toDateString())) return made.toLocaleTimeString(undefined, time);
  return made.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", ...(made.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }), ...time });
}

/** "Thursday, December 17, 2026 at 9:14 PM": a backup's time in full. */
export function backupTimeInFull(at: string): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

/** The question a restore asks first. */
export function restoreConfirmText(at: string): string {
  return `This puts the study record back to ${backupTimeInFull(at)}. What you studied since then is no longer in it. A backup of the current record is made first, so you can go back to it from this list.`;
}

/** " (exported December 5, 2026)" for a zip that says when it was made; "" otherwise. */
function exportedOn(offer: ImportOffer): string {
  const exported = offer.exportedAt === null ? null : new Date(offer.exportedAt);
  return exported === null || Number.isNaN(exported.getTime()) ? "" : ` (exported ${exported.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })})`;
}

/** The sentence the confirm step in Settings opens with. */
export function importConfirmText(offer: ImportOffer): string {
  return `This replaces the study record on this computer with the one in ${offer.fileName}${exportedOn(offer)}. A backup of the current record is made first, so you can go back to it.`;
}

/** The same step on the welcome screen, where the computer has no record of its own yet, so nothing of the user's is replaced. */
export function welcomeImportText(offer: ImportOffer): string {
  return `Study with the record in ${offer.fileName}${exportedOn(offer)}? The app restarts on it, with its courses, notes, schedules and history, and skips this page.`;
}

// Settings > Study record: saving the whole study record as one zip file, and replacing this computer's record with one.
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

export const STUDY_RECORD_CHANNELS = {
  getStudyRecordInfo: "otto:get-study-record-info",
  exportStudyRecord: "otto:export-study-record",
  showExportedStudyRecord: "otto:show-exported-study-record",
  chooseStudyRecordImport: "otto:choose-study-record-import",
  replaceStudyRecord: "otto:replace-study-record",
  cancelStudyRecordImport: "otto:cancel-study-record-import",
  resetStudyRecord: "otto:reset-study-record",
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
  return `Study with the record in ${offer.fileName}${exportedOn(offer)}? The app restarts on it, with its courses, notes, goals and history, and skips this page.`;
}

// Settings > Study record: save the whole study record (the database, the notes with their history, the sources) as one zip
// file, replace this computer's record with one from such a zip, and put a backup back (Backups.tsx). This is how the record moves to another computer; each
// computer keeps its own. Import asks first, in this tab, and the app restarts when the record is replaced.
// Reset (the user, 2026-12-06) empties the record after a backup, so the app starts again at its welcome screen. Its window asks the
// user to type "Otto's Library" first, so one stray click can never delete a record.
import { useEffect, useRef, useState } from "react";
import { formatFileSize, importConfirmText, isResetConfirmation, RESET_CONFIRMATION_PHRASE, type BackupLine, type ImportOffer } from "../../shared/study-record.ts";
import { HelpTip } from "../HelpTip.tsx";
import { forgetLasting, lasting, useLasting, useUntilSeen, whenLeft } from "../lasting.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { useWork } from "../WorkButton.tsx";
import { BackupsView, useBackups, type RestoreState } from "./Backups.tsx";

export type ExportState =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "done"; fileName: string; sizeBytes: number }
  | { kind: "failed"; reason: string };

export type ImportState =
  | { kind: "idle" }
  /** The open dialog is up, or the chosen file is being unpacked and checked. */
  | { kind: "choosing" }
  | { kind: "refused"; fileName: string; reason: string }
  /** The file is a study record; the user is asked whether to replace. */
  | { kind: "confirm"; offer: ImportOffer }
  | { kind: "replacing" }
  | { kind: "restarting" }
  | { kind: "failed"; reason: string; restarting: boolean };

export type ResetState =
  | { kind: "idle" }
  /** The window is open; nothing has happened yet. */
  | { kind: "asking" }
  | { kind: "resetting" }
  | { kind: "restarting" }
  | { kind: "failed"; reason: string; restarting: boolean };

interface ViewProps {
  /** The study folder's path; null while it is being read. */
  folder: string | null;
  exporting: ExportState;
  importing: ImportState;
  onExport: () => void;
  onShowExport: () => void;
  onChooseImport: () => void;
  onReplace: () => void;
  onCancelImport: () => void;
  resetting: ResetState;
  onOpenReset: () => void;
  onCloseReset: () => void;
  onReset: () => void;
  /** The backups, the newest first; null while they are being read. */
  backups: readonly BackupLine[] | null;
  /** Why the backups could not be read. */
  backupsProblem: string | null;
  restoring: RestoreState;
  onAskRestore: (name: string) => void;
  onCancelRestore: () => void;
  onRestore: (name: string) => void;
}

/** The window that asks for "Otto's Library" before the record is deleted. */
function ResetWindow({ state, onClose, onReset }: { state: ResetState; onClose: () => void; onReset: () => void }) {
  const [typed, setTyped] = useState("");
  const working = state.kind === "resetting" || state.kind === "restarting" || (state.kind === "failed" && state.restarting);
  const matches = isResetConfirmation(typed);
  return (
    <SettingsWindow title="Reset the study record" size="small" onClose={working ? null : onClose}>
      <div className="record-reset">
        <p className="record-reset-warning">
          <strong>This deletes your whole study record:</strong> every course and its plan, every note and source, every lesson and practice schedule, and all your Review and Practice history. The app
          then restarts at its welcome screen, as on a new computer.
        </p>
        <p>A backup of the record is taken first, and Backups on this tab can restore it. To keep a copy for good, close this and use Save as zip first.</p>
        <p className="record-reset-kept">
          The settings kept in the record go back to their defaults: each job&apos;s model and effort, the Advanced switches and the usage stop. This computer&apos;s own settings stay, such as
          the Deepgram key and the look.
        </p>
        <label htmlFor="record-reset-typed" className="record-reset-label">
          Type <strong>{RESET_CONFIRMATION_PHRASE}</strong> to confirm
        </label>
        <input
          id="record-reset-typed"
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          disabled={working}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches && !working) onReset();
          }}
        />
        <div className="settings-status" role="status">
          {state.kind === "resetting" && <p>Backing up the record, then deleting it. Do not close the app.</p>}
          {state.kind === "restarting" && <p>The study record is deleted. The app is restarting…</p>}
          {state.kind === "failed" && <p className="settings-problem">{state.reason}</p>}
        </div>
        <div className="record-reset-buttons">
          <button type="button" className="quiet" disabled={working} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="danger" disabled={!matches || working} onClick={onReset}>
            {state.kind === "resetting" ? "Resetting…" : "Reset the study record"}
          </button>
        </div>
      </div>
    </SettingsWindow>
  );
}

/** The tab's content for a given state; the section below holds the state and calls the bridge. */
export function StudyRecordView({ folder, exporting, importing, onExport, onShowExport, onChooseImport, onReplace, onCancelImport, resetting, onOpenReset, onCloseReset, onReset, backups, backupsProblem, restoring, onAskRestore, onCancelRestore, onRestore }: ViewProps) {
  const chooser = useRef<HTMLButtonElement>(null);
  const cancelImport = (): void => {
    onCancelImport();
    requestAnimationFrame(() => chooser.current?.focus());
  };
  const resetBusy = resetting.kind !== "idle";
  const importBusy = importing.kind === "choosing" || importing.kind === "confirm" || importing.kind === "replacing" ||
    importing.kind === "restarting" || (importing.kind === "failed" && importing.restarting) || resetBusy;
  const restoreBusy = restoring.kind !== "idle" && (restoring.kind !== "failed" || restoring.restarting);
  /** One piece of work on the record at a time: while one asks or runs, no other can begin. */
  const busy = exporting.kind === "working" || importBusy || restoreBusy;
  return (
    <>
      <p className="settings-record-folder">
        <span>Kept in</span> <code>{folder ?? "Looking for the folder…"}</code>
      </p>

      <h2 className="settings-heading">
        Save the study record
        <HelpTip
          label="About: the study record's zip"
          tip="The zip holds your answers and reviews, the notes with their history, and the saved sources. It does not hold your keys, the look you chose or the backups. To move to another computer, replace the record there with it."
        />
      </h2>
      <div className="settings-key-buttons">
        <button type="button" className="primary" disabled={busy} onClick={onExport}>
          {exporting.kind === "working" ? "Saving…" : "Save as zip…"}
        </button>
      </div>
      <div className="settings-status" role="status">
        {exporting.kind === "working" && <p>Copying the record and zipping it. A large record takes a while.</p>}
        {exporting.kind === "failed" && <p className="settings-problem">{exporting.reason}</p>}
        {exporting.kind === "done" && (
          <p>
            Saved {exporting.fileName} ({formatFileSize(exporting.sizeBytes)}).{" "}
            <button type="button" className="settings-default" onClick={onShowExport}>
              Show in Explorer
            </button>
          </p>
        )}
      </div>

      <h2 className="settings-heading">
        Replace the study record from a zip
        <HelpTip label="About: replacing the study record" tip="It takes a zip that Save as zip made. Nothing changes until you press Replace." />
      </h2>
      <div className="settings-key-buttons">
        <button ref={chooser} type="button" className="quiet" disabled={busy} onClick={onChooseImport}>
          {importing.kind === "choosing" ? "Checking…" : "Choose a zip…"}
        </button>
      </div>
      {importing.kind === "confirm" && (
        <div className="record-confirm" role="alertdialog" aria-labelledby="import-confirm-text" onKeyDown={(e) => {
          if (e.key === "Escape") cancelImport();
        }}>
          <p id="import-confirm-text" className="settings-codex">
            {importConfirmText(importing.offer)}
          </p>
          <div className="settings-key-buttons">
            <button type="button" className="quiet" autoFocus onClick={cancelImport}>
              Cancel
            </button>
            <button type="button" className="danger" onClick={onReplace}>
              Replace
            </button>
          </div>
        </div>
      )}
      <div className="settings-status" role="status">
        {importing.kind === "refused" && (
          <p className="settings-problem">
            {importing.fileName}: {importing.reason}
          </p>
        )}
        {importing.kind === "replacing" && <p>Backing up the current record, then replacing it. Do not close the app.</p>}
        {importing.kind === "restarting" && <p>The study record is replaced. The app is restarting on it…</p>}
        {importing.kind === "failed" && <p className="settings-problem">{importing.reason}</p>}
      </div>

      <h2 className="settings-heading">Reset the study record</h2>
      <p className="settings-lead">Delete the whole record and start again from the welcome screen. A backup is taken first.</p>
      <div className="settings-key-buttons">
        <button type="button" className="quiet danger-quiet" disabled={busy} onClick={onOpenReset}>
          Reset the study record…
        </button>
      </div>
      {resetBusy && <ResetWindow state={resetting} onClose={onCloseReset} onReset={onReset} />}

      <BackupsView
        backups={backups}
        problem={backupsProblem}
        restoring={restoring}
        busy={exporting.kind === "working" || importBusy}
        onAsk={onAskRestore}
        onCancel={onCancelRestore}
        onRestore={onRestore}
      />
    </>
  );
}

/** The names the four pieces of work are kept under. */
const EXPORT = "study-record/export";
const IMPORT = "study-record/import";
const RESET = "study-record/reset";
const RESTORE = "study-record/restore";
const IDLE = { kind: "idle" } as const;

export function StudyRecordSection() {
  const [folder, setFolder] = useState<string | null>(null);
  const work = useWork("settings/record");
  // Saving, opening, resetting and restoring go on when Settings is closed, so the app keeps how each stands (lasting.ts). What a save
  // or a restore ended with is kept until this tab has shown it; the reset's and the restore's question end with the tab.
  const [exporting, setExporting] = useUntilSeen<ExportState>(EXPORT, IDLE, (s) => s.kind === "working");
  const [importing, setImporting] = useLasting<ImportState>(IMPORT, IDLE);
  const [resetting, setResetting] = useUntilSeen<ResetState>(RESET, IDLE, (s) => s.kind === "resetting" || s.kind === "restarting");
  const [restore, setRestore] = useUntilSeen<RestoreState>(RESTORE, IDLE, (s) => s.kind === "restoring" || s.kind === "restarting");
  // A restore that failed may have left a new backup, so the list is read again each time a restore moves on.
  const { backups, problem: backupsProblem } = useBackups(restore.kind);
  // The question goes when its backup has left the list (an old one, deleted by the rule of what is kept).
  const restoring = restore.kind === "asking" && backups?.every((b) => b.name !== restore.name) === true ? IDLE : restore;
  useEffect(() => {
    void window.otto.getStudyRecordInfo().then((info) => setFolder(info.folder));
    // A file chosen earlier and never confirmed is not kept when the tab is left; one still being checked, or being put in, goes on.
    return () =>
      whenLeft(IMPORT, () => {
        const now = lasting<ImportState>(IMPORT, IDLE);
        const seen = now.kind === "confirm" || now.kind === "refused" || (now.kind === "failed" && !now.restarting);
        if (!seen) return;
        void window.otto.cancelStudyRecordImport();
        forgetLasting(IMPORT);
      });
  }, []);

  async function save(): Promise<void> {
    setExporting({ kind: "working" });
    const result = await window.otto.exportStudyRecord();
    if (result.state === "cancelled") setExporting({ kind: "idle" });
    else if (result.state === "failed") setExporting({ kind: "failed", reason: result.reason });
    else setExporting({ kind: "done", fileName: result.fileName, sizeBytes: result.sizeBytes });
  }

  async function choose(): Promise<void> {
    setImporting({ kind: "choosing" });
    const result = await window.otto.chooseStudyRecordImport();
    if (result.state === "cancelled") setImporting({ kind: "idle" });
    else if (result.state === "refused") setImporting({ kind: "refused", fileName: result.fileName, reason: result.reason });
    else setImporting({ kind: "confirm", offer: result.offer });
  }

  async function replace(): Promise<void> {
    setImporting({ kind: "replacing" });
    const result = await window.otto.replaceStudyRecord();
    setImporting(result.state === "restarting" ? { kind: "restarting" } : { kind: "failed", reason: result.reason, restarting: result.restarting });
  }

  async function reset(): Promise<void> {
    setResetting({ kind: "resetting" });
    const result = await window.otto.resetStudyRecord();
    setResetting(result.state === "restarting" ? { kind: "restarting" } : { kind: "failed", reason: result.reason, restarting: result.restarting });
  }

  async function putBack(name: string): Promise<void> {
    setRestore({ kind: "restoring", name });
    const result = await window.otto.restoreStudyRecordBackup(name);
    setRestore(result.state === "restarting" ? { kind: "restarting", name } : { kind: "failed", name, reason: result.reason, restarting: result.restarting });
  }

  return (
    <StudyRecordView
      folder={folder}
      exporting={exporting}
      importing={importing}
      onExport={() => void work.run(save)}
      onShowExport={() => void window.otto.showExportedStudyRecord()}
      onChooseImport={() => void work.run(choose)}
      onReplace={() => void work.run(replace)}
      onCancelImport={() => {
        void window.otto.cancelStudyRecordImport();
        setImporting({ kind: "idle" });
      }}
      resetting={resetting}
      onOpenReset={() => setResetting({ kind: "asking" })}
      onCloseReset={() => setResetting({ kind: "idle" })}
      onReset={() => void reset()}
      backups={backups}
      backupsProblem={backupsProblem}
      restoring={restoring}
      onAskRestore={(name) => setRestore({ kind: "asking", name })}
      onCancelRestore={() => setRestore({ kind: "idle" })}
      onRestore={(name) => void work.run(() => putBack(name))}
    />
  );
}

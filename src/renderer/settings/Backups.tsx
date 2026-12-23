// Settings > Study record: the backups of the study record, the newest first, and Restore on each good one, which puts the record back to
// it. The backups stand in groups by how long ago they were made. Only the newest group starts expanded, so a long list stays short and
// every backup is one press away. Restore asks first, under the backup's own row, and the app restarts when the backup is in place.
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { backupReason, backupTime, backupTimeInFull, groupBackups, restoreConfirmText, type BackupGroup, type BackupLine } from "../../shared/study-record.ts";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { useLasting } from "../lasting.ts";
import { RowButton, RowState } from "../TableParts.tsx";
import "../courses/plan-yes.css";

/** How a restore stands, and of which backup. */
export type RestoreState =
  | { kind: "idle" }
  /** The question is open; nothing has happened yet. */
  | { kind: "asking"; name: string }
  | { kind: "restoring"; name: string }
  | { kind: "restarting"; name: string }
  | { kind: "failed"; name: string; reason: string; restarting: boolean };

/** How often the list is read again, so it follows a backup made while it is open. */
const REFRESH_MS = 60_000;
/** Until the first backup there is (a few seconds after a first start), the list is read sooner. */
const FIRST_BACKUP_WAIT_MS = 2_000;

/** What the backups folder holds: null until the first answer. It is read again each time `after` changes. */
export function useBackups(after: unknown): { backups: BackupLine[] | null; problem: string | null } {
  const [backups, setBackups] = useState<BackupLine[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async (): Promise<void> => {
      let wait = REFRESH_MS;
      try {
        const now = await window.otto.listStudyRecordBackups();
        if (!live) return;
        setBackups(now);
        setProblem(null);
        if (now.length === 0) wait = FIRST_BACKUP_WAIT_MS;
      } catch {
        // The list read before stays on the page, and the reason is in Settings > Log, as for every request that fails.
        if (!live) return;
        setProblem("The backups folder could not be read.");
      }
      timer = setTimeout(() => void refresh(), wait);
    };
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [after]);
  return { backups, problem };
}

interface Props {
  /** The newest first; null while they are being read. */
  backups: readonly BackupLine[] | null;
  /** Why the backups could not be read. */
  problem?: string | null;
  restoring: RestoreState;
  /** Other work on the study record runs, or asks: no restore can begin. */
  busy: boolean;
  onAsk: (name: string) => void;
  onCancel: () => void;
  onRestore: (name: string) => void;
}

const restoreButtonId = (name: string): string => `restore-${name}`;

/** The question before a restore, then how the restore goes, in one place under the backup's row. */
function RestoreStep({ backup, state, onCancel, onRestore }: { backup: BackupLine | undefined; state: RestoreState; onCancel: () => void; onRestore: (name: string) => void }) {
  if (state.kind === "asking" && backup !== undefined) {
    return (
      <div className="record-confirm" role="alertdialog" aria-labelledby="restore-confirm-text" onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}>
        <p id="restore-confirm-text">{restoreConfirmText(backup.at)}</p>
        <div className="settings-key-buttons">
          <button type="button" className="quiet" autoFocus onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="danger" onClick={() => onRestore(backup.name)}>
            Restore
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="settings-status" role="status">
      {state.kind === "restoring" && <p>Checking this backup and backing up the current record, then restoring. Do not close the app.</p>}
      {state.kind === "restarting" && <p>The backup is restored. The app is restarting on it…</p>}
      {state.kind === "failed" && <p className="settings-problem">{state.reason}</p>}
    </div>
  );
}

export function BackupsView({ backups, problem = null, restoring, busy, onAsk, onCancel, onRestore }: Props) {
  // Which groups the user expanded or collapsed; the newest starts expanded. Kept while the app runs, as every fold of a table is.
  const [folds, setFolds] = useLasting<Partial<Record<BackupGroup["id"], boolean>>>("study-record/backup-groups", {});
  const now = new Date();
  const groups = groupBackups(backups ?? [], now);
  const isOpen = (group: BackupGroup): boolean => folds[group.id] ?? group === groups[0];
  const anyOpen = groups.some(isOpen);
  const working = restoring.kind === "restoring" || restoring.kind === "restarting" || (restoring.kind === "failed" && restoring.restarting);
  const concerned = restoring.kind === "idle" ? undefined : restoring.name;

  const cancel = (): void => {
    onCancel();
    if (concerned !== undefined) requestAnimationFrame(() => document.getElementById(restoreButtonId(concerned))?.focus());
  };
  /** A question in a group that is collapsed goes with it. */
  const fold = (changed: readonly BackupGroup[], open: boolean): void => {
    setFolds((was) => ({ ...was, ...Object.fromEntries(changed.map((g) => [g.id, open])) }));
    if (!open && restoring.kind === "asking" && changed.some((g) => g.backups.some((b) => b.name === restoring.name))) onCancel();
  };

  return (
    <>
      <h2 className="settings-heading">
        Backups
        <HelpTip label="About: backups" tip="Every backup of the last 2 days is kept, then one a day for 30 days, then one a month. A backup made before a restore is always kept." />
      </h2>
      {problem !== null && (
        <div className="settings-status" role="status">
          <p className="settings-problem">{problem}</p>
        </div>
      )}
      {backups?.length === 0 && <p className="settings-lead">No backup yet.</p>}
      {groups.length > 0 && (
        <div className="record-backups">
          <table className="plan-table grouped">
            <thead>
              <tr>
                <th scope="col" className="plan-col-name">
                  {groups.length > 1 && (
                    <button type="button" className="plan-all-chev" aria-expanded={anyOpen} aria-label={anyOpen ? "Collapse all backups" : "Expand all backups"} title={anyOpen ? "Collapse all" : "Expand all"} onClick={() => fold(groups, !anyOpen)}>
                      <ChevronRight {...ICON} size={16} className="chev" />
                    </button>
                  )}
                  Backup
                </th>
                <th scope="col">Made</th>
                <th scope="col" className="record-backup-act">
                  <span className="visually-hidden">Restore</span>
                </th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.id}>
                <tr className="plan-section-row">
                  <th scope="rowgroup" colSpan={3} className="plan-name">
                    <RowButton open={isOpen(group)} onToggle={() => fold([group], !isOpen(group))}>
                      <span className="name">{group.label}</span>
                      <span className="plan-count">({group.backups.length})</span>
                      {!isOpen(group) && group.backups.some((b) => !b.ok) && <RowState tone="bad">Failed</RowState>}
                    </RowButton>
                  </th>
                </tr>
                {isOpen(group) &&
                  group.backups.map((backup) => [
                    <tr key={backup.name} className="plan-item-row">
                      <th scope="row" className="plan-name">
                        <span className="name">{backupTime(backup.at, now)}</span>
                        {!backup.ok && (
                          <RowState tone="bad" about={`This copy did not pass its checks, so it cannot be restored.${backup.error === null ? "" : ` ${backup.error}`}`}>
                            Failed
                          </RowState>
                        )}
                      </th>
                      <td>{backupReason(backup.reason)}</td>
                      <td className="record-backup-act">
                        {backup.ok && (
                          <button
                            type="button"
                            id={restoreButtonId(backup.name)}
                            className="quiet small"
                            aria-label={`Restore the backup of ${backupTimeInFull(backup.at)}`}
                            disabled={busy || working || (restoring.kind === "asking" && concerned === backup.name)}
                            onClick={() => onAsk(backup.name)}
                          >
                            Restore
                          </button>
                        )}
                      </td>
                    </tr>,
                    concerned === backup.name && (
                      <tr key={`${backup.name}-restore`}>
                        <td colSpan={3} className="record-backup-step">
                          <RestoreStep backup={backup} state={restoring} onCancel={cancel} onRestore={onRestore} />
                        </td>
                      </tr>
                    ),
                  ])}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {/* A restore whose backup has left the list (an old one, deleted while the question was open) still says how it went. */}
      {concerned !== undefined && backups?.every((b) => b.name !== concerned) === true && <RestoreStep backup={undefined} state={restoring} onCancel={cancel} onRestore={onRestore} />}
    </>
  );
}

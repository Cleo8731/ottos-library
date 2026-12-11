// The backup notice on Home (M13.3). When backups work it is one quiet line with the time
// of the last one; when the latest backup failed it says so, says the study data is still
// safe on this computer, and says the next backup will try again.
import { useEffect, useState } from "react";
import type { BackupStatus } from "../shared/api.ts";
import "./backup-notice.css";

/** How often Home asks again, so the line follows a backup that finishes while it is open. */
const REFRESH_MS = 60_000;
/** Until the first backup of this run has finished (a few seconds after start), Home asks sooner. */
const FIRST_BACKUP_WAIT_MS = 2_000;

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function BackupNotice() {
  const [status, setStatus] = useState<BackupStatus | undefined>(undefined);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = (): void => {
      void window.otto.getBackupStatus().then((s) => {
        if (!live) return;
        setStatus(s);
        timer = setTimeout(refresh, s.state === "none" ? FIRST_BACKUP_WAIT_MS : REFRESH_MS);
      });
    };
    refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  if (status === undefined || status.state === "none") return null;
  if (status.state === "failed") {
    return (
      <div className="backup-notice backup-notice-failed" role="status">
        <p className="backup-notice-title">The last backup did not work.</p>
        <p>
          Your study data is still safe on this computer. The next backup will try again.
          {status.lastGoodAt === null ? "" : ` The last good backup was ${formatTime(status.lastGoodAt)}.`}
        </p>
      </div>
    );
  }
  return <p className="backup-line">{status.lastGoodAt === null ? "" : `Last backup: ${formatTime(status.lastGoodAt)}`}</p>;
}

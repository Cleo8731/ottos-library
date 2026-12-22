// The backups on Home (M13.3). While they work, one quiet line at the page's foot has the time of the last one. When the
// latest failed, a banner over the boxes says so instead, where it is seen when Home opens: that the study data is still safe
// on this computer, that the next backup will try again, and when the last good one was.
import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackupStatus } from "../shared/api.ts";
import { ICON } from "./icons.tsx";
import "./goals/goals.css";
import "./backup-notice.css";

/** How often Home asks again, so the line follows a backup that finishes while it is open. */
const REFRESH_MS = 60_000;
/** Until the first backup of this run has finished (a few seconds after start), Home asks sooner. */
const FIRST_BACKUP_WAIT_MS = 2_000;

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** How the backups stand, asked again as they run; undefined until the first answer. */
function useBackupStatus(): BackupStatus | undefined {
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
  return status;
}

/** The line at Home's foot while backups work. */
export function BackupNotice() {
  const status = useBackupStatus();
  if (status?.state !== "ok" || status.lastGoodAt === null) return null;
  return <p className="backup-line">Last backup: {formatTime(status.lastGoodAt)}</p>;
}

export function BackupFailedView({ lastGoodAt }: { lastGoodAt: string | null }) {
  return (
    <div className="goal-banners">
      <section className="goal-banner backup-failed" role="status" aria-label="The last backup did not work">
        <p className="goal-banner-question">
          <TriangleAlert {...ICON} size={15} className="banner-mark" />
          <b className="banner-name">The last backup did not work.</b> Your study data is still safe on this computer. The next backup will try again.{" "}
          {lastGoodAt !== null && <span className="backup-last-good">{`The last good backup was ${formatTime(lastGoodAt)}.`}</span>}
        </p>
      </section>
    </div>
  );
}

/** Home's banner when the latest backup failed; nothing otherwise. */
export function BackupFailed() {
  const status = useBackupStatus();
  return status?.state === "failed" ? <BackupFailedView lastGoodAt={status.lastGoodAt} /> : null;
}

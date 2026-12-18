// Settings > Installation (the user, 2026-12-07): the installed version, "Update automatically" (on by default), where the last look
// for a newer version stands, Check now, and Update now while an update is offered. The rules are in src/shared/updates.ts.
import { useState } from "react";
import type { UpdateView } from "../../shared/updates.ts";
import { useDraft } from "../applying.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { UpdateWindow, useUpdates } from "../updates/Updates.tsx";

/** When the app last looked, in the user's own clock: the time today, else the day and time. */
function lookedAt(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? `today at ${time}` : `${at.toLocaleDateString([], { month: "short", day: "numeric" })} at ${time}`;
}

/** Where updates stand, in a sentence. */
export function updateStatus(view: UpdateView): string {
  if (view.phase === "checking") return "Looking for a newer version…";
  if (view.phase === "downloading") return `Downloading version ${view.version}: ${view.percent ?? 0}%`;
  if (view.phase === "ready") return `Version ${view.version} is downloaded and ready to install.`;
  if (view.phase === "installing") return `Installing version ${view.version}…`;
  if (view.phase === "available") return `Version ${view.version} is out.`;
  if (view.checkedAt === null) return "The app has not looked for a newer version yet.";
  return `This is the newest version. The app last looked ${lookedAt(view.checkedAt)}.`;
}

export function InstallationSection() {
  const view = useUpdates();
  const [open, setOpen] = useState(false);
  // The switch waits for Apply (applying.tsx); the buttons below do their work at once.
  const [auto, setAuto] = useDraft("installation/auto", view?.auto ?? false, { name: "Update automatically", save: (on) => window.otto.setAutoUpdates(on).then(() => undefined) });
  if (view === undefined) return null;
  return (
    <>
      <p className="settings-record-lead">
        You have version {view.current} of Otto&apos;s Library.
        {!view.supported && " This copy runs from the project folder, not from an installed app, so it cannot update itself."}
      </p>
      <div className="settings-named settings-targets">
        <label className="settings-switch">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          <b>Update automatically</b>
        </label>
        <HelpTip
          label="About: Update automatically"
          tip="When the app opens and finds a newer version, it backs up your study record, installs the update and opens again. While you study it only shows the Update button at the top right of the window. Off: an update installs only when you press that button."
        />
      </div>
      {view.supported && (
        <>
          <div className="settings-install-status" role="status">
            <p>{updateStatus(view)}</p>
            {view.problem !== null && <p className="settings-problem">{view.problem}</p>}
          </div>
          <div className="settings-install-buttons">
            <button type="button" className="quiet" disabled={view.phase === "checking" || view.phase === "downloading" || view.phase === "installing"} onClick={() => void window.otto.checkForUpdates()}>
              {view.phase === "checking" ? "Looking…" : "Check now"}
            </button>
            {view.offered && (
              <button type="button" className="primary" onClick={() => setOpen(true)}>
                Update now…
              </button>
            )}
          </div>
        </>
      )}
      {open && view.version !== null && <UpdateWindow view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

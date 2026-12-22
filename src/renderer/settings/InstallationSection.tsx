// Settings > Installation (the user, 2026-12-07): the installed version, "Update automatically" (on by default), where the last look
// for a newer version stands, Check now, and Update now while an update is offered. The rules are in src/shared/updates.ts.
import { useState } from "react";
import type { UpdateView } from "../../shared/updates.ts";
import { useDraft } from "../applying.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { UpdateWindow, useUpdates } from "../updates/Updates.tsx";
import { SettingSwitch } from "./SettingSwitch.tsx";

/** When the app last looked, in the user's own clock: the time today, else the day and time. */
function lookedAt(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? `today at ${time}` : `${at.toLocaleDateString([], { month: "short", day: "numeric" })} at ${time}`;
}

/** Where updates stand, in a sentence. */
export function updateStatus(view: UpdateView): string | null {
  if (view.phase === "checking") return "Looking for a newer version…";
  if (view.phase === "downloading") return `Downloading version ${view.version}: ${view.percent ?? 0}%`;
  if (view.phase === "ready") return `Version ${view.version} is downloaded and ready to install.`;
  if (view.phase === "installing") return `Installing version ${view.version}…`;
  if (view.phase === "available") return `Version ${view.version} is out.`;
  if (view.problem !== null) return null;
  if (view.checkedAt === null) return "The app has not looked for a newer version yet.";
  return `This is the newest version. The app last looked ${lookedAt(view.checkedAt)}.`;
}

export function InstallationSection() {
  const view = useUpdates();
  const check = useWork("settings/update-check");
  const [open, setOpen] = useState(false);
  // The switch waits for Apply (applying.tsx); the buttons below do their work at once.
  const [auto, setAuto] = useDraft("installation/auto", view?.auto ?? false, { name: "Update automatically", save: (on) => window.otto.setAutoUpdates(on).then(() => undefined) });
  if (view === undefined) return null;
  const status = updateStatus(view);
  return (
    <>
      <p className="settings-record-lead">
        You have version {view.current} of Otto&apos;s Library.
        {!view.supported && " This copy runs from the project folder, not from an installed app, so it cannot update itself."}
      </p>
      <SettingSwitch
        name="Update automatically"
        on={auto}
        onChange={setAuto}
        tip="Install updates when the app opens, after a backup. While you study, or with automatic updates off, you decide when to install."
      />
      {view.supported && (
        <>
          <div className="settings-install-status" role="status">
            {status && <p>{status}</p>}
            {view.problem !== null && <p className="settings-problem">{view.problem}</p>}
          </div>
          <div className="settings-install-buttons">
            <WorkButton className="quiet" working={check.working} workingLabel="Checking…" doneLabel="Checked"
              failed={check.failed || view.problem !== null} disabled={view.phase === "checking" || view.phase === "downloading" || view.phase === "installing"}
              onClick={() => void check.run(() => window.otto.checkForUpdates())}>
              Check now
            </WorkButton>
            {view.offered && (
              <button type="button" className="primary" onClick={() => setOpen(true)}>
                {view.phase === "downloading" || view.phase === "installing" ? "Show progress" : "Update now…"}
              </button>
            )}
          </div>
          {check.error && <WorkError>{check.error}</WorkError>}
        </>
      )}
      {open && view.version !== null && <UpdateWindow view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

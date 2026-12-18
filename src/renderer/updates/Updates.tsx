// Updates of the installed app, in the window (the user, 2026-12-07; the rules are in src/shared/updates.ts): the title strip's
// "Update" button, shown only when an update can be installed, with its window that asks first; and the update screen the app
// shows at its start while it installs an update found then.
import { ArrowDown } from "lucide-react";
import { useEffect, useState } from "react";
import type { UpdateView } from "../../shared/updates.ts";
import { beforeClosingTheApp } from "../applying.tsx";
import { SettingsWindow } from "../SettingsWindow.tsx";
import "./updates.css";

/** Where updates stand, kept current by the main process; undefined until the first answer. */
export function useUpdates(): UpdateView | undefined {
  const [view, setView] = useState<UpdateView | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void window.otto.getUpdates().then((v) => {
      if (live) setView(v);
    });
    const off = window.otto.onUpdatesChanged(setView);
    return () => {
      live = false;
      off();
    };
  }, []);
  return view;
}

/** The button's tooltip: where the update stands now. */
export function updateTip(view: UpdateView): string {
  const v = view.version ?? "";
  if (view.phase === "installing") return `Installing version ${v}…`;
  if (view.phase === "downloading") return `Downloading version ${v}: ${view.percent ?? 0}%`;
  if (view.phase === "ready") return `Version ${v} is ready to install`;
  return `Version ${v} is out: update the app`;
}

/**
 * The title strip's update button, "Update" with a down arrow, a little to the left of the window's own three buttons. It stands
 * outside the app's tree (main.tsx), so it shows on every screen, the welcome page included, but only while an update is offered;
 * the update screen at the start is already installing one, so it has none. It opens the window that asks first.
 */
export function UpdateButton() {
  const view = useUpdates();
  const [open, setOpen] = useState(false);
  if (view === undefined || !view.offered || view.atStart) return null;
  return (
    <>
      <button type="button" className="update-button" title={updateTip(view)} onClick={() => setOpen(true)}>
        <ArrowDown aria-hidden="true" />
        Update
      </button>
      {open && <UpdateWindow view={view} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The download's bar and its words, while it runs; the backup and the install after it. */
function UpdateProgress({ view }: { view: UpdateView }) {
  if (view.phase === "downloading") {
    const percent = view.percent ?? 0;
    return (
      <div className="update-progress" role="status">
        <span className="update-meter" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </span>
        <p>Downloading version {view.version}: {percent}%</p>
      </div>
    );
  }
  if (view.phase === "installing") {
    return (
      <div className="update-progress" role="status">
        <p>Taking a backup of your study record, then the app closes and the update installs…</p>
      </div>
    );
  }
  return null;
}

/** What the release says is new, when it says anything. */
function UpdateNotes({ notes }: { notes: string | null }) {
  if (notes === null) return null;
  return (
    <div className="update-notes">
      <h3>What&apos;s new</h3>
      <p>{notes}</p>
    </div>
  );
}

/** The window the Update button opens: the version, what is new, what happens on Update now, and the choice. */
export function UpdateWindow({ view, onClose }: { view: UpdateView; onClose: () => void }) {
  const busy = view.phase === "installing" || (view.phase === "downloading" && view.problem === null);
  const pressed = view.phase === "installing";
  const downloaded = view.phase === "ready" || view.phase === "installing";
  return (
    <SettingsWindow title={`Update to version ${view.version}`} size="small" onClose={pressed ? () => undefined : onClose}>
      <div className="update-window">
        <p className="update-lead">
          You have version {view.current}. {downloaded ? `Version ${view.version} is downloaded and ready to install.` : `Version ${view.version} is out.`}
        </p>
        <UpdateNotes notes={view.notes} />
        <p className="update-how">
          {downloaded ? "Update now" : "Update now downloads it, then"} takes a backup of your study record and closes the app. Windows shows the installer&apos;s progress, and the app
          opens again by itself when it is done.
        </p>
        {view.auto && (view.phase === "ready" || view.phase === "available") && <p className="update-later">If you wait, the update installs the next time you open the app.</p>}
        <UpdateProgress view={view} />
        {view.problem !== null && <p className="update-problem">{view.problem}</p>}
        <div className="update-buttons">
          <button type="button" className="quiet" disabled={pressed} onClick={onClose}>
            Not now
          </button>
          {/* Updating closes the app, so a settings change not applied is asked about first. */}
          <button type="button" className="primary" disabled={busy} onClick={() => beforeClosingTheApp(() => void window.otto.installUpdate())}>
            {view.phase === "downloading" ? "Downloading…" : view.phase === "installing" ? "Installing…" : "Update now"}
          </button>
        </div>
      </div>
    </SettingsWindow>
  );
}

/**
 * The update screen at the app's start: a newer version was found as the app opened, with automatic updates on. It downloads it (or
 * takes the one downloaded earlier), takes a backup and installs it, and the app opens again by itself. "Open without updating" opens
 * the app as it is; the update then waits for the title strip's button or the next start.
 */
export function UpdateStartScreen({ view }: { view: UpdateView }) {
  // Pressed Open without updating: the app opens its study record, then this window loads again as the app.
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    document.title = "Updating Otto's Library";
  }, []);
  const failed = view.problem !== null && view.phase !== "installing" && view.phase !== "downloading";
  return (
    <main className="first-run update-start">
      <section className="first-run-card glass" aria-labelledby="update-start-title">
        <h1 id="update-start-title">Updating to version {view.version}</h1>
        <p className="lead">
          A newer version of Otto&apos;s Library is out, and automatic updates are on. The app installs it now, after a backup of your study record, and then opens again by itself.
        </p>
        <UpdateProgress view={view} />
        {failed && <p className="update-problem">{view.problem}</p>}
        <UpdateNotes notes={view.notes} />
        {opening && <p role="status">Opening the app…</p>}
        {view.phase !== "installing" && !opening && (
          <div className="button-row">
            {failed && (
              <button type="button" className="primary" onClick={() => void window.otto.installUpdate()}>
                Try again
              </button>
            )}
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setOpening(true);
                void window.otto.skipUpdateAtStart();
              }}
            >
              Open without updating
            </button>
          </div>
        )}
      </section>
    </main>
  );
}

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
        <p>Downloading… {percent}%</p>
      </div>
    );
  }
  if (view.phase === "installing") {
    return (
      <div className="update-progress" role="status">
        {/* The window has no button now, so the turning mark is what shows that the work goes on. */}
        <p className="update-working">
          <span className="work-spinner" aria-hidden="true" />
          Backing up your study record. The app will close to install the update, then reopen.
        </p>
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
  const installing = view.phase === "installing";
  const downloading = view.phase === "downloading";
  const ready = view.phase === "ready";
  return (
    <SettingsWindow title={`${installing || downloading ? "Updating" : "Update"} to version ${view.version}`} size="small" onClose={installing ? null : onClose}>
      <div className="update-window">
        <p className="update-lead">You have version {view.current}.{ready && !view.problem && " The update is ready to install."}</p>
        {view.problem && <p className="update-problem" role="alert">{view.problem}</p>}
        <UpdateProgress view={view} />
        {!installing && (
          <p>{ready ? "After a backup of your study record" : "After the download and a backup of your study record"}, the app will close to install the update, then reopen.</p>
        )}
        {view.auto && !installing && !downloading && !view.problem && <p>If you wait, the update installs the next time you open the app.</p>}
        <UpdateNotes notes={view.notes} />
        {!installing && (
          <div className="update-buttons">
            <button type="button" className="quiet" onClick={onClose}>
              {downloading ? "Hide progress" : "Not now"}
            </button>
            {/* Once requested, hiding progress does not interrupt the installation. */}
            {!downloading && (
              <button type="button" className="primary" onClick={() => beforeClosingTheApp(() => void window.otto.installUpdate())}>
                {view.problem ? "Try again" : "Update now"}
              </button>
            )}
          </div>
        )}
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
        <h1 id="update-start-title">{failed ? "Could not update" : "Updating"} to version {view.version}</h1>
        {!failed && view.phase !== "installing" && (
          <p>Automatic updates are on. After a backup of your study record, Otto’s Library will install the update and reopen.</p>
        )}
        <UpdateProgress view={view} />
        {failed && <p className="update-problem" role="alert">{view.problem}</p>}
        <UpdateNotes notes={view.notes} />
        {opening && <p role="status">Opening the app…</p>}
        {view.phase !== "installing" && !opening && (
          <div className="button-row">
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
            {failed && (
              <button type="button" className="primary" onClick={() => void window.otto.installUpdate()}>
                Try again
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

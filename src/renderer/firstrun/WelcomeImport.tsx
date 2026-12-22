// The welcome screen's other way in (the user, 2026-12-06): a study record saved as a zip on another computer (Settings > Study
// record > Save as zip) is opened here, so a new installation starts on it instead of on the form. It is the same import as in
// Settings: the zip is unpacked and checked first, nothing changes until the user says yes, and the app then restarts on the record,
// which has its first run done, so the welcome screen does not come back.
import { FolderOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ICON } from "../icons.tsx";
import { welcomeImportText } from "../../shared/study-record.ts";
import type { ImportState } from "../settings/StudyRecordSection.tsx";

export function WelcomeImport({ onPending }: { onPending: (pending: boolean) => void }) {
  const [state, setState] = useState<ImportState>({ kind: "idle" });
  const opener = useRef<HTMLButtonElement>(null);
  const opening = state.kind === "replacing" || state.kind === "restarting" || (state.kind === "failed" && state.restarting);
  const pending = state.kind === "choosing" || state.kind === "confirm" || opening;
  useEffect(() => onPending(pending), [onPending, pending]);

  // A file chosen and never confirmed is dropped if the welcome screen goes away.
  useEffect(() => () => void window.otto.cancelStudyRecordImport(), []);

  async function choose(): Promise<void> {
    setState({ kind: "choosing" });
    const result = await window.otto.chooseStudyRecordImport();
    if (result.state === "cancelled") setState({ kind: "idle" });
    else if (result.state === "refused") setState({ kind: "refused", fileName: result.fileName, reason: result.reason });
    else setState({ kind: "confirm", offer: result.offer });
  }

  async function use(): Promise<void> {
    setState({ kind: "replacing" });
    const result = await window.otto.replaceStudyRecord();
    setState(result.state === "restarting" ? { kind: "restarting" } : { kind: "failed", reason: result.reason, restarting: result.restarting });
  }

  function cancel(): void {
    void window.otto.cancelStudyRecordImport();
    setState({ kind: "idle" });
    requestAnimationFrame(() => opener.current?.focus());
  }

  return (
    <section className="welcome-import" aria-label="Open a saved study record">
      {!opening && state.kind !== "confirm" && (
        <div className="welcome-import-row">
          <p>Have you used Otto&apos;s Library before? You can go on with a study record you saved as a zip.</p>
          <button ref={opener} type="button" className="quiet" disabled={pending} onClick={() => void choose()}>
            <FolderOpen {...ICON} size={16} aria-hidden="true" />
            {state.kind === "choosing" ? "Checking…" : "Open a saved record…"}
          </button>
        </div>
      )}
      {state.kind === "confirm" && (
        <div className="welcome-import-confirm" role="group" aria-labelledby="welcome-import-text" onKeyDown={(e) => {
          if (e.key === "Escape") cancel();
        }}>
          <p id="welcome-import-text">{welcomeImportText(state.offer)}</p>
          <div className="action-row">
            <button type="button" className="quiet" autoFocus onClick={cancel}>
              Cancel
            </button>
            <button type="button" className="primary" onClick={() => void use()}>
              Use this record
            </button>
          </div>
        </div>
      )}
      <div role="status">
        {state.kind === "refused" && (
          <p className="welcome-import-problem">
            {state.fileName}: {state.reason}
          </p>
        )}
        {state.kind === "replacing" && <p className="welcome-import-note">Opening the record. Do not close the app.</p>}
        {state.kind === "restarting" && <p className="welcome-import-note">The app is restarting with your study record…</p>}
        {state.kind === "failed" && <p className="welcome-import-problem">{state.reason}</p>}
      </div>
    </section>
  );
}

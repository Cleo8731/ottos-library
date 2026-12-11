// The two small windows a Practice item opens from its bottom bar (the user, 2026-12-06). Skip asks why: "I already know this"
// (Too easy, move me up while the skill is climbing; I know this once it is mastered) or "Too hard, I give up" (Give up). Report
// says what is wrong with the problem and marks it broken: nothing counts, the problem is not used again, and another one for the
// rung is written. Each window has an X (and Escape) that leaves without doing anything.
import { useState, type ReactElement } from "react";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { WorkButton } from "../WorkButton.tsx";

interface SkipProps {
  /** The skill is still climbing its ladder: "I already know this" moves the user up a rung. */
  climbing: boolean;
  onKnow: () => void;
  onGiveUp: () => Promise<void>;
  onClose: () => void;
}

/** Skip: two ways to leave the item, each done at once when pressed. */
export function SkipWindow({ climbing, onKnow, onGiveUp, onClose }: SkipProps): ReactElement {
  const [givingUp, setGivingUp] = useState(false);
  return (
    <SettingsWindow title="Skip this problem" size="small" onClose={onClose}>
      <div className="item-window-choices">
        <button type="button" className="item-window-choice" disabled={givingUp} onClick={onKnow}>
          <strong>I already know this</strong>
          <span>{climbing ? "You move up to the next rung." : "It counts as known and comes back later."}</span>
        </button>
        <button
          type="button"
          className="item-window-choice"
          disabled={givingUp}
          onClick={() => {
            setGivingUp(true);
            void onGiveUp().finally(() => setGivingUp(false));
          }}
        >
          <strong>{givingUp ? "Giving up…" : "Too hard, I give up"}</strong>
          <span>It counts as not yet, and the reference solution opens.</span>
        </button>
      </div>
    </SettingsWindow>
  );
}

/** The kinds of report, each saved as the start of the reason the problem was marked broken. */
const REPORT_KINDS = ["The statement is wrong or unclear", "A test or the reference answer is wrong", "I cannot get to it (a paid site, a missing figure)", "Something else"] as const;

interface ReportProps {
  /** Marks the problem broken with the reason; it resolves when the call ends (the item screen closes on success). */
  onSend: (reason: string) => Promise<void>;
  onClose: () => void;
}

/** Report: what is wrong, a few words if the user likes, and Send the report. */
export function ReportWindow({ onSend, onClose }: ReportProps): ReactElement {
  const [kind, setKind] = useState<string | null>(null);
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  async function send(): Promise<void> {
    if (kind === null) return;
    setSending(true);
    await onSend(details.trim() === "" ? kind : `${kind}: ${details.trim()}`);
    setSending(false);
  }
  return (
    <SettingsWindow title="Report this problem" size="small" onClose={onClose}>
      <fieldset className="item-outcomes item-window-kinds" disabled={sending}>
        <legend className="label">What is wrong with it?</legend>
        {REPORT_KINDS.map((k) => (
          <label key={k} className={kind === k ? "chosen" : ""}>
            <input type="radio" name="report-kind" checked={kind === k} onChange={() => setKind(k)} />
            <span>{k}</span>
          </label>
        ))}
      </fieldset>
      <label htmlFor="item-report-details" className="field-label">
        Anything to add? (optional)
      </label>
      <textarea id="item-report-details" className="item-window-details" rows={3} value={details} disabled={sending} onChange={(e) => setDetails(e.target.value)} />
      <p className="muted item-window-note">Nothing counts. This problem is set aside, and a new one for this rung is written.</p>
      <div className="action-row">
        <WorkButton className="primary" working={sending} workingLabel="Sending…" tick={false} disabled={kind === null || sending} onClick={() => void send()}>
          Send the report
        </WorkButton>
      </div>
    </SettingsWindow>
  );
}

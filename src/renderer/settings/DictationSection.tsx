// Settings > Microphone (M20.3): the Deepgram key that the microphone in Practice's boxes and in the conversation needs. The key is
// pasted into a box here, checked with Deepgram and kept locked on this computer. It is never shown again; the section only says
// that one is saved, and offers to replace or remove it.
import { useEffect, useState } from "react";
import { dictationStatusMessage, type DictationStatus, type SaveKeyResult } from "../../shared/dictation.ts";

interface ViewProps {
  /** Null while it is being read. */
  status: DictationStatus | null;
  /** What is typed in the box. */
  draft?: string;
  onDraft?: (text: string) => void;
  /** True while the pasted key is being checked with Deepgram. */
  checking?: boolean;
  /** Why the last save did not work, in plain words. */
  problem?: string | null;
  /** True after Replace: a saved key shows the box again. */
  replacing?: boolean;
  onSave?: () => void;
  onReplace?: () => void;
  onCancelReplace?: () => void;
  onRemove?: () => void;
}

/** The section's content for a given state. */
export function DictationView({ status, draft = "", onDraft, checking = false, problem = null, replacing = false, onSave, onReplace, onCancelReplace, onRemove }: ViewProps) {
  if (status === null) return <p className="settings-codex">Looking for the Deepgram key…</p>;
  const message = dictationStatusMessage(status);
  const saved = status.keySet && status.source === "settings";
  const showBox = !saved || replacing;
  return (
    <>
      <div role="status">
        <p className={message.problem ? "settings-codex problem" : "settings-codex"}>{message.text}</p>
      </div>
      {saved && (
        <div className="settings-key-buttons">
          <button type="button" className="quiet" disabled={checking || replacing} onClick={onReplace}>
            Replace
          </button>
          <button type="button" className="quiet" disabled={checking} onClick={onRemove}>
            Remove
          </button>
        </div>
      )}
      {showBox && (
        <form
          className="settings-key-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSave?.();
          }}
        >
          <div className="settings-field">
            <label htmlFor="deepgram-key">Deepgram key</label>
            <div className="settings-key-row">
              <input id="deepgram-key" type="password" autoComplete="off" spellCheck={false} value={draft} disabled={checking} onChange={(e) => onDraft?.(e.target.value)} aria-describedby="deepgram-key-help" />
              <button type="submit" className="primary" disabled={checking || draft.trim() === ""}>
                {checking ? "Checking…" : "Save"}
              </button>
              {replacing && (
                <button type="button" className="quiet" disabled={checking} onClick={onCancelReplace}>
                  Cancel
                </button>
              )}
            </div>
          </div>
          {problem !== null && (
            <p className="settings-codex problem" role="alert">
              {problem}
            </p>
          )}
          <p id="deepgram-key-help" className="settings-switch-detail">
            Get a key in{" "}
            <a href="https://console.deepgram.com" target="_blank" rel="noreferrer">
              Deepgram&apos;s console
            </a>
            , with Member permission. It is kept locked on this computer and never shown again.
          </p>
        </form>
      )}
    </>
  );
}

export function DictationSection() {
  const [status, setStatus] = useState<DictationStatus | null>(null);
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  useEffect(() => {
    void window.otto.getDictationStatus().then(setStatus);
  }, []);

  async function save(): Promise<void> {
    setChecking(true);
    setProblem(null);
    let result: SaveKeyResult;
    try {
      result = await window.otto.saveDictationKey(draft);
    } finally {
      setChecking(false);
    }
    if (result.ok) {
      // The pasted text is dropped from the window as soon as it is kept.
      setDraft("");
      setReplacing(false);
      setStatus(result.status);
    } else {
      setProblem(result.message);
    }
  }

  return (
    <DictationView
      status={status}
      draft={draft}
      onDraft={setDraft}
      checking={checking}
      problem={problem}
      replacing={replacing}
      onSave={() => void save()}
      onReplace={() => {
        setReplacing(true);
        setProblem(null);
      }}
      onCancelReplace={() => {
        setReplacing(false);
        setDraft("");
        setProblem(null);
      }}
      onRemove={() => {
        setProblem(null);
        void window.otto.removeDictationKey().then(setStatus);
      }}
    />
  );
}

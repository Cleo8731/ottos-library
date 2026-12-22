// Settings > Microphone (M20.3): the Deepgram key that the microphone in Practice's boxes and in the conversation needs. The key is
// pasted into a box here and waits for Apply, as every setting does (applying.tsx); Apply checks it with Deepgram and keeps it locked
// on this computer. It is never shown again; the section only says that one is saved, and offers to replace or remove it. Remove
// asks first, because a removed key cannot be read back; the yes is done at once, as a button's work is.
import { useEffect, useState } from "react";
import { dictationStatusMessage, type DictationStatus } from "../../shared/dictation.ts";
import { useApplyScope, useDraft } from "../applying.tsx";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";

interface ViewProps {
  /** Null while it is being read. */
  status: DictationStatus | null;
  /** What is typed in the box. */
  draft?: string;
  onDraft?: (text: string) => void;
  /** True while the pasted key is being checked with Deepgram. */
  checking?: boolean;
  /** Why the last save did not work, in plain words, where no Apply bar says it. */
  problem?: string | null;
  /** True after Replace: a saved key shows the box again. */
  replacing?: boolean;
  onReplace?: () => void;
  onCancelReplace?: () => void;
  onRemove?: () => void;
}

/** The section's content for a given state. */
export function DictationView({ status, draft = "", onDraft, checking = false, problem = null, replacing = false, onReplace, onCancelReplace, onRemove }: ViewProps) {
  const removal = useRemoveAsk();
  if (status === null) return <p className="settings-codex">Looking for the Deepgram key…</p>;
  const saved = status.keySet && status.source === "settings";
  // A key pasted and not applied keeps the box open, also after a visit to another tab.
  const showBox = !saved || replacing || draft !== "";
  return (
    <>
      <div role="status" className="settings-key-status">
        <p className="settings-codex">{dictationStatusMessage(status)}</p>
      </div>
      {saved && !removal.asking && (
        <div className="settings-key-buttons">
          <button type="button" className="quiet" disabled={checking || showBox} onClick={onReplace}>
            Replace
          </button>
          <button ref={removal.opener} type="button" className="quiet danger-quiet" disabled={checking} onClick={removal.ask}>
            Remove
          </button>
        </div>
      )}
      {saved && removal.asking && (
        <div className="settings-key-remove">
          <RemoveAsk
            question="Remove the key? The microphone stops working until you paste a key again, and the app cannot show you this one."
            onKeep={removal.keep}
            onRemove={() => {
              removal.close();
              onRemove?.();
            }}
          />
        </div>
      )}
      {showBox && (
        <div className="settings-key-form">
          <div className="settings-field">
            <label htmlFor="deepgram-key">Deepgram key</label>
            <div className="settings-key-row">
              <input id="deepgram-key" type="password" autoComplete="off" spellCheck={false} value={draft} disabled={checking} autoFocus={replacing} onChange={(e) => onDraft?.(e.target.value)} aria-describedby="deepgram-key-help" />
              {saved && (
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
        </div>
      )}
    </>
  );
}

export function DictationSection() {
  const [status, setStatus] = useState<DictationStatus | null>(null);
  const [replacing, setReplacing] = useState(false);
  const checking = useApplyScope()?.applying ?? false;
  useEffect(() => {
    void window.otto.getDictationStatus().then(setStatus);
  }, []);
  const [draft, setDraft, problem] = useDraft("microphone/key", "", {
    name: "Deepgram key",
    same: (a, b) => a.trim() === b.trim(),
    save: async (key) => {
      const result = await window.otto.saveDictationKey(key);
      if (!result.ok) return result.message;
      setReplacing(false);
      setStatus(result.status);
      return null;
    },
  });

  return (
    <DictationView
      status={status}
      draft={draft}
      onDraft={setDraft}
      checking={checking}
      problem={problem}
      replacing={replacing}
      onReplace={() => setReplacing(true)}
      onCancelReplace={() => {
        setReplacing(false);
        setDraft("");
      }}
      onRemove={() => {
        setDraft("");
        void window.otto.removeDictationKey().then(setStatus);
      }}
    />
  );
}

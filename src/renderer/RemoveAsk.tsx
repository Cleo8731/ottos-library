// The question before something is removed for good: a goal, a schedule, a checking container, an idea of a course. It stands in the place
// of the button that was pressed. Keep comes first and has the keyboard, so a second press in the same place never removes the thing, and
// Escape keeps it too. Keeping it gives the keyboard back to the Remove button.
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { WorkButton, WorkError } from "./WorkButton.tsx";
import "./remove-ask.css";

interface Props {
  /** What is asked, with what else goes when the thing does. */
  question: ReactNode;
  /** The button that removes it. */
  action?: string;
  /** What that button says while it works. */
  doing?: string;
  /** True while it is being removed. */
  working?: boolean;
  /** Why it could not be removed. */
  error?: string | null;
  onKeep: () => void;
  onRemove: () => void;
}

export function RemoveAsk({ question, action = "Remove", doing = "Removing…", working = false, error = null, onKeep, onRemove }: Props) {
  return (
    <div
      className="remove-ask"
      role="group"
      aria-label={typeof question === "string" ? question : action}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !working) onKeep();
      }}
    >
      <p>{question}</p>
      <button type="button" className="quiet" autoFocus disabled={working} onClick={onKeep}>
        Keep
      </button>
      <WorkButton className="quiet danger-quiet" working={working} workingLabel={doing} tick={false} onClick={onRemove}>
        {action}
      </WorkButton>
      {error !== null && <WorkError>{error}</WorkError>}
    </div>
  );
}

/** Whether the question is open, for a Remove button that gives its place to it. `opener` goes on that button. */
export function useRemoveAsk(): { asking: boolean; opener: RefObject<HTMLButtonElement | null>; ask: () => void; keep: () => void; close: () => void } {
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return {
    asking,
    opener,
    ask: () => setAsking(true),
    keep: () => {
      setAsking(false);
      requestAnimationFrame(() => opener.current?.focus());
    },
    close: () => setAsking(false),
  };
}

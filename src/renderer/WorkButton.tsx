// The button for a press that starts a model's work (milestone 4, M3). It answers at once, in place: while the work runs it shows a small
// spinner and a label that says what is happening, it cannot be pressed again. Each face takes its own width. When the
// work ends and the page stays, it shows a short tick. WorkError is the failure's place: one line directly under the button, with Try again.
// Whether the work runs is not the button's to keep, nor its page's: see lasting.ts.
import { Check } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from "react";

/** How long the tick stays after work ends. */
const TICK_MS = 600;

interface WorkButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** The work is running: the button shows the spinner and the working label and cannot be pressed. */
  working: boolean;
  /** What is happening, in the button's own words (for example "Writing a hint…"). */
  workingLabel: string;
  /** The word beside the tick when the work ends and the page stays. */
  doneLabel?: string;
  /** False where the page moves on by itself when the work ends: there is no tick to show. */
  tick?: boolean;
  /** The work failed: the tick is skipped (the error shows under the button). */
  failed?: boolean;
  /** The button's label when it is at rest. */
  children: ReactNode;
}

/** Only the face that is showing is in the page. The button is as wide as that face, so a long working label never widens it at rest. */
export function WorkButton({ working, workingLabel, doneLabel = "Done", tick = true, failed = false, disabled, className, children, ...rest }: WorkButtonProps): ReactElement {
  // Choose the next face during render so the first commit after a success already shows the tick.
  const [face, setFace] = useState<"working" | "done" | "rest">(working ? "working" : "rest");
  if (working && face !== "working") setFace("working");
  if (!working && face === "working") setFace(tick && !failed ? "done" : "rest");
  useEffect(() => {
    if (face !== "done") return;
    const timer = setTimeout(() => setFace("rest"), TICK_MS);
    return () => clearTimeout(timer);
  }, [face]);
  return (
    <button type="button" {...rest} className={`work-button ${className ?? ""}`.trim()} data-state={face} disabled={working || disabled} aria-busy={working}>
      <span className="work-face">
        {face === "working" && <span className="work-spinner" aria-hidden="true" />}
        {face === "done" && <Check className="work-tick" size={14} strokeWidth={2.5} aria-hidden="true" />}
        {face === "rest" ? children : face === "working" ? workingLabel : doneLabel}
      </span>
    </button>
  );
}

/**
 * A failure: its words on one line (longer words wrap) directly under the button that was pressed, with Try again beside them, or the
 * `action` that answers this one. A span, so it may stand inside a paragraph.
 */
export function WorkError({ children, action = "Try again", onRetry }: { children: ReactNode; action?: string; onRetry?: (() => void) | undefined }): ReactElement {
  return (
    <span className="work-error" role="alert">
      <span>{children}</span>
      {onRetry !== undefined && (
        <button type="button" className="quiet small" onClick={onRetry}>
          {action}
        </button>
      )}
    </span>
  );
}

// The state of the work a button shows is the app's, not the page's (lasting.ts): useWork runs a call under a name and keeps how it stands,
// usePressed remembers which button of a row was pressed.
export { usePressed, useWork } from "./lasting.ts";

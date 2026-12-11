// The button for a press that starts a model's work (milestone 4, M3). It answers at once, in place: while the work runs it shows a small
// spinner and a label that says what is happening, it cannot be pressed again. Each face takes its own width. When the
// work ends and the page stays, it shows a short tick. WorkError is the failure's place: one line directly under the button, with Try again.
// Whether the work runs is not the button's to keep, nor its page's: see lasting.ts.
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from "react";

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
  const [ticking, setTicking] = useState(false);
  const wasWorking = useRef(working);
  useEffect(() => {
    const ended = wasWorking.current && !working;
    wasWorking.current = working;
    if (working) {
      setTicking(false);
      return undefined;
    }
    if (!ended || failed || !tick) return undefined;
    setTicking(true);
    const timer = setTimeout(() => setTicking(false), TICK_MS);
    return () => clearTimeout(timer);
    // The tick starts when the work ends; a later change of `failed` or `tick` must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working]);

  const state = working ? "working" : ticking ? "done" : "rest";
  return (
    <button type="button" {...rest} className={`work-button ${className ?? ""}`.trim()} data-state={state} disabled={working || disabled} aria-busy={working}>
      <span className="work-face">
        {state === "working" && <span className="work-spinner" aria-hidden="true" />}
        {state === "done" && <Check className="work-tick" size={14} strokeWidth={2.5} aria-hidden="true" />}
        {state === "rest" ? children : state === "working" ? workingLabel : doneLabel}
      </span>
    </button>
  );
}

/** A failure: its words on one line (longer words wrap) directly under the button that was pressed, with Try again beside them. A span, so it may stand inside a paragraph. */
export function WorkError({ children, onRetry }: { children: ReactNode; onRetry?: (() => void) | undefined }): ReactElement {
  return (
    <span className="work-error" role="alert">
      <span>{children}</span>
      {onRetry !== undefined && (
        <button type="button" className="quiet small" onClick={onRetry}>
          Try again
        </button>
      )}
    </span>
  );
}

// The state of the work a button shows is the app's, not the page's (lasting.ts): useWork runs a call under a name and keeps how it stands,
// usePressed remembers which button of a row was pressed.
export { usePressed, useWork } from "./lasting.ts";

import type { ReactElement, ReactNode } from "react";
import { WorkButton } from "../WorkButton.tsx";

interface Props {
  children: ReactNode;
  busy: boolean;
  retryDisabled: boolean;
  retrying: boolean;
  leaving: boolean;
  onRetry: () => void;
  onLeave: () => void;
  skip?: ReactNode;
}

/** A saved submission can still be checked or left uncounted. Keep those choices with Submit, even below a long report. */
export function CheckFailure({ children, busy, retryDisabled, retrying, leaving, onRetry, onLeave, skip }: Props): ReactElement {
  return (
    <div className="practice-problem item-check-failure" role="alert">
      <p>{children}</p>
      <div className="button-row">
        <WorkButton className="quiet" working={retrying} workingLabel="Checking…" tick={false} disabled={busy || retryDisabled} onClick={onRetry}>
          Try again
        </WorkButton>
        {skip}
        <WorkButton className="quiet" working={leaving} workingLabel="Moving on…" tick={false} disabled={busy} onClick={onLeave}>
          Count nothing and move on
        </WorkButton>
      </div>
    </div>
  );
}

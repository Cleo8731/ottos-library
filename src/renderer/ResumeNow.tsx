// Resume now (the user, 2026-12-07): the app's background writing (notes, lessons, Review questions, Practice problems and ladders) goes on
// past the usage
// stop until the window that holds it resets. It sits beside every line that says the usage stop holds work.
import type { ReactElement } from "react";
import { useWork, WorkButton, WorkError } from "./WorkButton.tsx";

/** The button's tooltip: what it does, and what it risks. */
export const RESUME_NOW_TITLE =
  "Background writing goes on now, past the usage stop, until the usage window resets. If your usage reaches 100%, Claude stops all work, yours too, until the reset.";

/** True when this window's preload has Resume now (a window opened before this build does not, nor a test's render outside a window). */
export const canResumeNow = (): boolean => typeof window !== "undefined" && typeof window.otto?.resumePastUsageStop === "function";

export function ResumeNowButton({ className = "quiet small" }: { className?: string }): ReactElement | null {
  const work = useWork("resume-now");
  if (!canResumeNow()) return null;
  // One flex item for the notice it sits in: the button, and a failure's line under it.
  return (
    <span className="resume-now">
      <WorkButton className={className} working={work.working} workingLabel="Resuming…" doneLabel="Resumed" failed={work.error !== null} title={RESUME_NOW_TITLE} onClick={() => void work.run(() => window.otto.resumePastUsageStop())}>
        {work.error === null ? "Resume now" : "Try again"}
      </WorkButton>
      {work.error !== null && <WorkError>{work.error}</WorkError>}
    </span>
  );
}

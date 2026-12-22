// Something of a course that failed, as one red box: what failed, the reason, and the buttons that answer it. A plan that stopped,
// new concepts that could not be planned, a refine that failed and checking tools that could not be found are said this way.
// Its styles are in courses.css (.failed), shared with a note that could not be written (Progress.tsx).
import type { ReactNode } from "react";
import type { BannerTarget } from "../banner-target.ts";

export function FailedBox({ target, title, reason, children }: { target: BannerTarget; title: string; reason: string | null; children: ReactNode }) {
  return (
    <div className="failed" data-destination={target} role="group" aria-label={title}>
      <p>
        <b>{title}</b>
      </p>
      {reason !== null && <p>{reason}</p>}
      <div className="button-row">{children}</div>
    </div>
  );
}

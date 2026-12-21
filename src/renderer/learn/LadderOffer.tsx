// The page after a skill's lesson offers to plan its section's Practice ladders (the user, 2026-12-17; drawn with Astra in
// docs/reviews/practice-planner-consult/session-2/). It is there only while ladders are planned when the user asks (Settings >
// Advanced) and the skill has none. Its row is the section's row in Practice's ladders: the section's name, its state, and Plan
// it now, which is the same press as Practice's and shows the same work.
import { useEffect, useState, type ReactElement } from "react";
import type { LadderOfferPlace, LadderOfferState } from "../../shared/practice.ts";
import { HelpTip } from "../HelpTip.tsx";
import { readForWork, useWork } from "../lasting.ts";
import { PLAN_IT_NOW_ABOUT } from "../practice/PracticeLadders.tsx";
import { RowState, type RowTone } from "../TableParts.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";

const STATE: Record<LadderOfferState["status"], { text: string; tone: RowTone }> = {
  not_planned: { text: "Not planned yet", tone: "wait" },
  planning: { text: "Planning", tone: "changed" },
  planned: { text: "Planned", tone: "ok" },
  failed: { text: "Did not work out", tone: "bad" },
};

export function LadderOffer({ place }: { place: LadderOfferPlace }): ReactElement | null {
  const { subject, section } = place;
  const [state, setState] = useState<LadderOfferState | null>(null);
  // The same key as Practice's Plan it now, so a press on either page shows on both.
  const plan = useWork(`ladders-missing/${subject}/${section}`, state);
  useEffect(() => {
    let latest = 0;
    const read = (): void => {
      const asked = ++latest;
      void readForWork(window.otto.getLadderOffer(subject, section)).then((next) => {
        if (asked === latest) setState(next);
      });
    };
    read();
    const stop = window.otto.onPracticeChanged(read);
    return () => {
      latest++;
      stop();
    };
  }, [subject, section]);
  if (state === null) return null;
  const tag = STATE[state.status];
  const open = state.status !== "planned";
  return (
    <section className="tray-section" aria-label="Practice ladders">
      <h2 className="tray-head">Practice ladders</h2>
      <div className="tray">
        <div className="tray-card learn-item">
          <div className="learn-item-main">
            <p className="learn-row-name">
              <span className="learn-row-title">{state.section}</span>
              <RowState tone={tag.tone}>{tag.text}</RowState>
            </p>
            {state.status === "failed" && state.note !== null && <p className="learn-caption problem">{state.note}</p>}
            {/* The fact the press turns on: while the usage stop holds the ladder planner, a press runs past it. */}
            {open && state.status !== "planning" && state.pastStop && <p className="learn-caption">This will run past your usage stop.</p>}
          </div>
          {open && (
            <span className="learn-act-cell">
              <span className="learn-offer-act">
                <WorkButton
                  className="quiet small"
                  working={state.status === "planning" || plan.working}
                  workingLabel="Planning…"
                  doneLabel="Started"
                  failed={plan.error !== null}
                  onClick={() => void plan.run(() => window.otto.planPracticeSection(subject, section, "missing"))}
                >
                  Plan it now
                </WorkButton>
                <HelpTip label="About: Plan it now" tip={`${PLAN_IT_NOW_ABOUT} You can also plan them later, in the course's Practice.`} place="below-end" />
              </span>
              {plan.error !== null && <WorkError>{plan.error}</WorkError>}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

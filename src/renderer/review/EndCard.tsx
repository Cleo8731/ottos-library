// What Review says when no question is being asked: after a sitting, or when Review opens with nothing to ask (RD-21,
// RD-28, RD-43). It is a short message centred under the page's title (the title already says Review, so the card has no
// heading of its own): one sentence, what is left today, with "Continue quiz" and "Done" (RD-52, K-7); when the
// day's limit left due reviews out it offers "Keep going: 10 more | All N", and when questions could not be written it
// says so, with Try again. After a finished re-teach it says so first (RD-52).
import type { ReactElement } from "react";
import type { EndSummary } from "../../shared/review-session.ts";
import { PageMessage } from "../PageMessage.tsx";
import { usePressed, useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { ResumeNowButton } from "../ResumeNow.tsx";

/** How many due reviews "10 more" asks for. The user's own figure (RD-21). */
const KEEP_GOING_STEP = 10;

/** "23 questions", "1 question". */
const questions = (n: number): string => `${n} ${n === 1 ? "question" : "questions"}`;

/** The headline for how Review ended. */
function headline(end: EndSummary): string {
  if (end.how === "nothing_due") return "Nothing is due for review today.";
  if (end.how === "done_today") return end.left.questions > 0 ? `${questions(end.left.questions)} left today.` : "Review done for today.";
  if (end.how === "nothing_asked") return "Nothing was answered.";
  return end.answered > 0 ? `That is this sitting: you answered ${questions(end.answered)}.` : "That is this sitting.";
}

interface Props {
  end: EndSummary;
  busy: boolean;
  onHome: () => void;
  onContinueQuiz: () => void;
  onKeepGoing: (count: number | "all") => void;
  onTryAgain: () => Promise<unknown>;
}

export function EndCard({ end, busy, onHome, onContinueQuiz, onKeepGoing, onTryAgain }: Props): ReactElement {
  const left = end.left.questions;
  const minutes = Math.max(1, Math.round(end.left.minutes));
  const press = usePressed<"continue" | "more" | "all">("review-end", busy);
  const again = useWork("review-end/again");
  return (
    <PageMessage className="review-end" title={headline(end)} label={end.how === "finished" || end.how === "nothing_asked" ? "The end of the sitting" : "Review for today"}>
      {end.reteach !== null && (
        <p>
          You finished your re-teach ({end.reteach.units === 1 ? "one short lesson" : `${end.reteach.units} short lessons`}). The questions it covered are closed, and tomorrow's review is the real test.
        </p>
      )}
      {left > 0 && (
        <>
          {end.how !== "done_today" && (
            <p>
              {questions(left)} left today, about {minutes} {minutes === 1 ? "minute" : "minutes"}.
            </p>
          )}
          <p className="review-actions button-row">
            <WorkButton
              className="primary"
              working={press.working("continue")}
              workingLabel="Getting your questions ready…"
              tick={false}
              disabled={busy}
              onClick={() => {
                press.press("continue");
                onContinueQuiz();
              }}
            >
              Continue quiz
            </WorkButton>
            <button type="button" className="quiet" disabled={busy} onClick={onHome}>
              Done
            </button>
          </p>
        </>
      )}
      {left === 0 && (
        <>
          {end.keepGoing !== null && (
            <div className="keep-going">
              <p>
                Today's limit left {questions(end.keepGoing.available)} that are due. Keep going?
              </p>
              <p className="review-actions button-row">
                {end.keepGoing.available > KEEP_GOING_STEP && (
                  <WorkButton
                    className="quiet"
                    working={press.working("more")}
                    workingLabel="Getting your questions ready…"
                    tick={false}
                    disabled={busy}
                    onClick={() => {
                      press.press("more");
                      onKeepGoing(KEEP_GOING_STEP);
                    }}
                  >
                    Keep going: {KEEP_GOING_STEP} more
                  </WorkButton>
                )}
                <WorkButton
                  className="quiet"
                  working={press.working("all")}
                  workingLabel="Getting your questions ready…"
                  tick={false}
                  disabled={busy}
                  onClick={() => {
                    press.press("all");
                    onKeepGoing("all");
                  }}
                >
                  {end.keepGoing.available > KEEP_GOING_STEP ? `All ${end.keepGoing.available}` : `Keep going: all ${end.keepGoing.available}`}
                </WorkButton>
              </p>
            </div>
          )}
          {/* A sitting that has just ended is closed with Done. Review opened with nothing to ask has nothing to close. */}
          {(end.how === "finished" || end.how === "nothing_asked") && (
            <p className="review-actions button-row">
              <button type="button" className="primary" onClick={onHome}>
                Done
              </button>
            </p>
          )}
        </>
      )}
      {end.couldNotWrite > 0 && (
        <div className="review-notice" role="status">
          <p>
            {questions(end.couldNotWrite)} could not be written; {end.couldNotWrite === 1 ? "it waits" : "they wait"} for tomorrow.
          </p>
          <WorkButton className="quiet" working={again.working} workingLabel="Trying again…" failed={again.error !== null} doneLabel="Asked" onClick={() => void again.run(onTryAgain)}>
            {end.couldNotWrite === 1 ? "Try again" : "Try all again"}
          </WorkButton>
          {again.error !== null && <WorkError>{again.error}</WorkError>}
        </div>
      )}
      {end.held !== null && (
        <div className="review-notice" role="status">
          <p>Writing questions ahead is paused. {end.held}</p>
          <ResumeNowButton className="quiet" />
        </div>
      )}
    </PageMessage>
  );
}

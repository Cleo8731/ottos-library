// Home's Review box (RD-43): "Review: 23 questions, about 9 minutes" with Start Review, or Continue Review for a paused
// sitting; "Review done for today" with Keep going when the limit left due reviews out; quiet "Goals" and "Why" links at the header's right;
// and the notices that apply: minutes not set yet, a saved conversation or re-teach, questions being written, questions that
// could not be written.
// "Why" shows the scheduler's numbers for the day's plan (M15), always with the real numbers, in a window over the app.
import { readForWork, WorkView } from "../lasting.ts";
import { HomeBox } from "./HomeBox.tsx";
import { pointAt, useDestination } from "../banner-target.ts";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { HomeNotice } from "./HomeNotice.tsx";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";
import type { DayPlan, PlanCandidate } from "../../shared/review.ts";
import { percentOf } from "../../shared/review.ts";
import type { HomeReview } from "../../shared/review-session.ts";
import { formatDay } from "../goals/format-day.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { ResumeNowButton } from "../ResumeNow.tsx";
import { SettingsWindow } from "../SettingsWindow.tsx";
import "./home.css";

/** How many due reviews "10 more" asks for: the user's own figure (RD-21). */
const KEEP_GOING_STEP = 10;

const questions = (n: number): string => `${n} ${n === 1 ? "question" : "questions"}`;
/** What a saved conversation or re-teach says on Home, with how many concepts the conversation is about (RD-43). */
function savedLine(saved: NonNullable<HomeReview["saved"]>): string {
  if (saved.step === "write_reteach") return "Your conversation is finished, and your re-teach is waiting to be written.";
  if (saved.step === "reteach") return "Your re-teach is written and waiting for you to read it.";
  return `Your conversation about ${saved.concepts === 1 ? "one concept" : `${saved.concepts} concepts`} is saved.`;
}

const aboutMinutes = (m: number): string => {
  const n = Math.max(1, Math.round(m));
  return `about ${n} ${n === 1 ? "minute" : "minutes"}`;
};

interface Props {
  /** Opens Review, starting or resuming its sitting. */
  onOpenReview: () => void;
  /** Opens Review with a sitting of the due reviews the limit left out. */
  onKeepGoing: (count: number | "all") => void;
  onOpenGoals: () => void;
}

/** What the card shows for a state of the day; separate from the loading so it can be drawn from made-up data. */
export function ReviewCardView({ review, onOpenReview, onKeepGoing, onOpenGoals, onTryAgain, whyButton }: Props & { review: HomeReview; onTryAgain: () => Promise<unknown>; whyButton: ReactNode }): ReactElement {
  const again = useWork("review-card/again");
  const links = (
    <>
      <button type="button" className="settings-default" onClick={onOpenGoals}>
        Goals
      </button>
      {review.minutesSet && whyButton}
    </>
  );
  return (
    <HomeBox mode="review" aside={links}>
      {!review.minutesSet ? (
        <HomeNotice
          tone="warn"
          action={
            <button type="button" className="primary" onClick={() => {
              pointAt("review", "minutes");
              onOpenReview();
            }}>
              Set my minutes
            </button>
          }
        >
          How many minutes a day can you give Review?
        </HomeNotice>
      ) : review.state === "none" ? (
        // Nothing is due: plain words on the tray, as in the other boxes, since it is not an item.
        <p className="home-empty muted">Nothing is due for review today.</p>
      ) : (
        <div className="home-tile home-today">
          {(review.state === "start" || review.state === "continue") && (
            <>
              <p className="home-review-line">
                <strong>{questions(review.left.questions)}</strong>, {aboutMinutes(review.left.minutes)}
                {review.state === "continue" && " left"}
              </p>
              <button type="button" className="primary" onClick={onOpenReview}>
                {review.state === "continue" ? "Continue Review" : "Start Review"}
              </button>
            </>
          )}
          {review.state === "done" && (
            <>
              <p className="home-review-line">
                <strong>Review done for today</strong>
              </p>
              {review.keepGoing !== null && (
                <span className="keep-going-buttons">
                  {review.keepGoing.available > KEEP_GOING_STEP && (
                    <button type="button" className="quiet" onClick={() => onKeepGoing(KEEP_GOING_STEP)}>
                      Keep going: {KEEP_GOING_STEP} more
                    </button>
                  )}
                  <button type="button" className="quiet" onClick={() => onKeepGoing("all")}>
                    {review.keepGoing.available > KEEP_GOING_STEP ? `All ${review.keepGoing.available}` : `Keep going: all ${review.keepGoing.available}`}
                  </button>
                </span>
              )}
            </>
          )}
        </div>
      )}
      {/* Questions being written ahead are the app's own work and are not said here; a stop that holds them is, with its way on. */}
      {review.held !== null && (
        <HomeNotice tone="paused" action={<ResumeNowButton />}>
          Writing questions ahead is paused. {review.held}
        </HomeNotice>
      )}
      {review.saved !== null && (
        <HomeNotice
          tone="waiting"
          action={
            <button type="button" className="quiet" onClick={onOpenReview}>
              Continue
            </button>
          }
        >
          {savedLine(review.saved)}
        </HomeNotice>
      )}
      {review.couldNotWrite > 0 && (
        <HomeNotice
          tone="warn"
          action={
            <WorkButton className="quiet" working={again.working} workingLabel="Trying again…" failed={again.error !== null} doneLabel="Asked" onClick={() => void again.run(onTryAgain)}>
              {review.couldNotWrite === 1 ? "Try again" : "Try all again"}
            </WorkButton>
          }
        >
          {questions(review.couldNotWrite)} could not be written; {review.couldNotWrite === 1 ? "it waits" : "they wait"} for tomorrow.
        </HomeNotice>
      )}
      {again.error !== null && <WorkError>{again.error}</WorkError>}
    </HomeBox>
  );
}

/** The words for why a due concept was or was not asked today. */
function resultOf(t: PlanCandidate): string {
  if (t.cut === "answered_today") return "Answered today";
  if (t.cut === "skipped_today") return "Skipped today";
  if (t.cut === "taught_today") return "Taught today";
  if (t.cut === "no_question") return "Question could not be written";
  return t.fit ? `Asked, number ${t.place ?? "?"}` : "Left out by the limit";
}

/** "Why": the day's plan with its trace (RD-17), always with the real numbers. */
export function WhyPlan({ plan }: { plan: DayPlan }): ReactElement {
  const root = useDestination<HTMLDivElement>("review/why");
  const retry = useWork("review-card/again");
  const failed = plan.trace.filter((t) => t.cut === "no_question").length;
  const button = (
    <WorkButton className="quiet" working={retry.working} workingLabel="Trying again…" tick={false} onClick={() => void retry.run(() => window.otto.tryWritingAgain())}>
      {failed === 1 ? "Try again" : "Try all again"}
    </WorkButton>
  );
  const rows = [...plan.trace].sort((a, b) => (a.place ?? 9999) - (b.place ?? 9999) || a.dueDay.localeCompare(b.dueDay));
  return (
    <div className="why-plan window-scroll" ref={root}>
      {failed > 1 && <RetryBanner target="questions" text={`${questions(failed)} could not be written`}>{button}</RetryBanner>}
      {retry.error !== null && <WorkError>{retry.error}</WorkError>}
      <p>
        The day's limit is {plan.limitMinutes} minutes. {plan.heldMinutes} are already held by questions shown today, so the plan had {plan.roomMinutes} to fill. {plan.order.length}{" "}
        {plan.order.length === 1 ? "review is" : "reviews are"} asked and {plan.leftOut.length} left out by the limit.
        {plan.putFirstOverLimit && " The put-first goals alone need more than the limit."}
      </p>
      {rows.length > 0 && (
        <table>
            <thead>
              <tr>
                <th scope="col">Concept</th>
                <th scope="col">Due</th>
                <th scope="col">Recall</th>
                <th scope="col">Target</th>
                <th scope="col">Minutes</th>
                <th scope="col">What happened</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.noteId}>
                  <th scope="row">{t.title}</th>
                  <td>{formatDay(t.dueDay)}</td>
                  <td>{percentOf(t.recall)}</td>
                  <td>{percentOf(t.target)}</td>
                  <td>{t.minutes.toFixed(1)}</td>
                  <td data-destination={t.cut === "no_question" ? "questions" : undefined}>
                    {resultOf(t)}{t.cut === "no_question" && failed === 1 && <> {button}</>}
                  </td>
                </tr>
              ))}
            </tbody>
        </table>
      )}
    </div>
  );
}

/** Home's Review card, loaded from the main process and refreshed as questions are written. */
export function ReviewCard({ onOpenReview, onKeepGoing, onOpenGoals }: Props): ReactElement | null {
  const [review, setReview] = useState<HomeReview | null>(null);
  const [plan, setPlan] = useState<DayPlan | null | undefined>(undefined);
  const [showWhy, setShowWhy] = useState(false);

  const load = useCallback((): void => {
    void readForWork(window.otto.getHomeReview()).then(setReview);
  }, []);
  useEffect(() => {
    // Home opened: what is due is found, so a new study day with the app left open finds it too.
    void window.otto.homeOpened().then(load);
    return window.otto.onReviewChanged(load);
  }, [load]);

  useEffect(() => {
    if (showWhy) void window.otto.getReviewWhy().then(setPlan);
  }, [showWhy, review]);

  // While the day is being read the box shows only its heading, so the grid does not shift when the numbers arrive.
  if (review === null) return <HomeBox mode="review" />;
  // "Why" opens the day's plan in a window over the app: Home's boxes keep one size, and the plan's table needs more room than a box.
  const whyButton = (
    <button type="button" className="settings-default" onClick={() => {
      if (review.couldNotWrite > 0) pointAt("review/why", "questions");
      setPlan(undefined);
      setShowWhy(true);
    }}>
      Why
    </button>
  );
  return (
    <>
      <WorkView value={review}>
        <ReviewCardView review={review} onOpenReview={onOpenReview} onKeepGoing={onKeepGoing} onOpenGoals={onOpenGoals} onTryAgain={() => window.otto.tryWritingAgain()} whyButton={whyButton} />
      </WorkView>
      {showWhy && plan !== undefined && (
        <SettingsWindow title="Today's review plan" size="wide" onClose={() => setShowWhy(false)}>
          {plan === null ? <p className="muted">There is no plan yet. Set your daily review time first.</p> : <WhyPlan plan={plan} />}
        </SettingsWindow>
      )}
    </>
  );
}

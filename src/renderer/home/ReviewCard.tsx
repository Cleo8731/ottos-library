// Home leads to the same day as the side bar, except for a named sitting already in progress.
import { readForWork, WorkView } from "../lasting.ts";
import { HomeBox } from "./HomeBox.tsx";
import { pointAt, useDestination } from "../banner-target.ts";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { HomeNotice } from "./HomeNotice.tsx";
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { DayPlan, PlanCandidate } from "../../shared/review.ts";
import { percentOf } from "../../shared/review.ts";
import type { HomeReview } from "../../shared/review-session.ts";
import { formatDay } from "../goals/format-day.ts";
import { SettingsWindow } from "../SettingsWindow.tsx";
import { showReview } from "../nav.ts";
import { Count, emptyLine, estimate, InProgress, planLine, QuestionsLeft, RetryQuestions, ReviewNotices } from "../review/ReviewParts.tsx";
import "./home.css";

export function ReviewLinks({ onOpenGoals, why }: { onOpenGoals: () => void; why: ReactNode }) {
  return <>
    <button type="button" className="settings-default" onClick={onOpenGoals}>Goals</button>
    {why}
  </>;
}

export function ReviewCardView({ review, onOpenGoals, whyButton }: {
  review: HomeReview; onOpenGoals: () => void; whyButton: ReactNode;
}) {
  const { active, mixed, minutesSet } = review;
  const { left, earlier, extras, failure } = mixed;
  const open = <button type="button" className="primary" onClick={() => showReview()}>Open Review</button>;
  function tile() {
    if (!minutesSet) return <HomeNotice tone="waiting" action={
      <button type="button" className="primary" onClick={() => {
        pointAt("review", "minutes");
        showReview();
      }}>Set my minutes</button>
    }>How many minutes a day can you give Review?</HomeNotice>;
    if (active) return <>
      <div className="home-tile home-today"><InProgress day={review} active={active} /></div>
      {!!left.questions && <p className="home-empty muted">Questions left today<Count n={left.questions} /> · {estimate(left.minutes)}</p>}
    </>;
    if (left.questions) return <div className="home-tile home-today home-review-work"><QuestionsLeft left={left} action={open} /></div>;
    if (earlier || extras) return <div className="home-tile home-today">
      <div className="home-review-line">
        {!!earlier && <strong>From before<Count n={earlier} /></strong>}
        {!earlier && !failure && <strong>{planLine(mixed)}</strong>}
        {!!extras && <div>More due<Count n={extras} /></div>}
      </div>
      {open}
    </div>;
    return failure ? null : <p className="home-empty muted">{emptyLine(review)}</p>;
  }
  return <HomeBox mode="review" aside={<ReviewLinks onOpenGoals={onOpenGoals} why={minutesSet && whyButton} />}>
    {tile()}
    <ReviewNotices failure={failure} held={review.held} open={() => {
      pointAt("review", "questions");
      showReview();
    }} />
  </HomeBox>;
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
export function WhyPlan({ plan, retrying = false }: { plan: DayPlan; retrying?: boolean }): ReactElement {
  const root = useDestination<HTMLDivElement>("review/why");
  const ids = plan.trace.filter((t) => t.cut === "no_question").map((t) => t.noteId);
  const failed = ids.length;
  const button = <RetryQuestions ids={ids} retrying={retrying} />;
  const rows = [...plan.trace].sort((a, b) => (a.place ?? 9999) - (b.place ?? 9999) || a.dueDay.localeCompare(b.dueDay));
  return (
    <div className="why-plan window-scroll" ref={root}>
      {failed > 1 && <RetryBanner target="questions" text={`Questions that couldn't be written (${failed})`}>{button}</RetryBanner>}
      <p>
        The day's limit is {plan.limitMinutes} minutes. {plan.heldMinutes} are already held by questions shown today, so the plan had {plan.roomMinutes} to fill. {plan.order.length}{" "}
        {plan.order.length === 1 ? "review is" : "reviews are"} asked and {plan.leftOut.length} left out by the limit.
        {plan.putFirstOverLimit && " The put-first goals alone need more than the limit."}
      </p>
      {!!plan.extraMinutes && <p>Extra questions use about {Math.max(1, Math.round(plan.extraMinutes))} {plan.extraMinutes < 1.5 ? "minute" : "minutes"} outside the plan.</p>}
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
                  <td data-destination={t.cut === "no_question" ? "questions" : undefined} data-destination-id={t.noteId}>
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


/** The day's plan can open over Home, the course choices or the finish page. */
export function useWhyPlan(revision: object | null, retrying = false) {
  const [plan, setPlan] = useState<DayPlan | null | undefined>();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!show) return;
    let current = true;
    void window.otto.getReviewWhy().then((value) => current && setPlan(value));
    return () => { current = false; };
  }, [show, revision]);
  const open = () => {
    setPlan(undefined);
    setShow(true);
  };
  return {
    button: <button type="button" className="settings-default" onClick={open}>Why</button>,
    failure: (id?: string) => {
      pointAt("review/why", "questions", id);
      open();
    },
    modal: show && plan !== undefined && <SettingsWindow title="Today's review plan" size="wide" onClose={() => setShow(false)}>
      {plan === null ? <p className="muted">There is no plan yet.</p> : <WhyPlan plan={plan} retrying={retrying} />}
    </SettingsWindow>,
  };
}

export function ReviewCard({ onOpenGoals }: { onOpenGoals: () => void }): ReactElement {
  const [review, setReview] = useState<HomeReview | null>(null);
  const why = useWhyPlan(review, review?.mixed.failure?.retrying);
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    void readForWork(window.otto.getHomeReview()).then((value) => request === latest.current && setReview(value));
  }, []);
  useEffect(() => {
    void window.otto.homeOpened().then(load);
    return window.otto.onReviewChanged(load);
  }, [load]);
  if (!review) return <HomeBox mode="review" />;
  return <WorkView value={review}>
    <ReviewCardView review={review} onOpenGoals={onOpenGoals} whyButton={why.button} />
    {why.modal}
  </WorkView>;
}

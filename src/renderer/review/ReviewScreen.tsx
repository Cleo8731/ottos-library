// The overview reads the day. Only the place named by a saved sitting may ask for a question.
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { PageTitle } from "../ModeMark.tsx";
import type { Response } from "../../shared/lesson.ts";
import type { HomeReview, ReviewView, SkippedNotice } from "../../shared/review-session.ts";
import { forgetLasting, readForWork, setLasting, useActions, useLasting, WorkView } from "../lasting.ts";
import { finishReviewPlace, reportAt, showReview, useReviewPlace } from "../nav.ts";
import { ReviewLinks, useWhyPlan } from "../home/ReviewCard.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { ReviewOverview } from "./ReviewOverview.tsx";
import { useShowTargets } from "../retention-targets.ts";
import { stepActivity, useActivity } from "../lifetime/time-count.ts";
import { ConversationScreen } from "./Conversation.tsx";
import { MinutesNeeded, REVIEW_MINUTES_SAVED } from "./DailyReviewTime.tsx";
import { EndCard } from "./EndCard.tsx";
import { QuizView, SkippedBar } from "./QuizView.tsx";
import { ReteachScreen } from "./Reteach.tsx";
import { ReviewScreenView } from "./ReviewRows.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import "../learn/learn.css";
import "./review.css";

interface Props {
  onOpenGoals: () => void;
}

export function ReviewScreen({ onOpenGoals }: Props) {
  const at = useReviewPlace();
  if (at === "") return <DayPage onOpenGoals={onOpenGoals} />;
  const id = Number(at.replace("end/", ""));
  return <Sitting key={id} id={id} finished={at.startsWith("end/")} />;
}

function Opening({ failed, retry }: { failed: boolean; retry: () => void }) {
  return failed ? <PageMessage title="Today's reviews couldn't be opened.">
    <p className="button-row">
      <button type="button" className="quiet" onClick={retry}>Try again</button>
    </p>
  </PageMessage> : <p className="muted">Opening Review…</p>;
}

function rememberResult(view: ReviewView) {
  if (view.kind === "end") setLasting("review/result", view.end.sessionId, null);
  return view;
}

function DayPage({ onOpenGoals }: Props) {
  const [day, setDay] = useState<HomeReview | null>(null);
  const [failed, setFailed] = useState(false);
  const [result] = useLasting<number | null>("review/result", null);
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const request = ++latest.current;
    void readForWork(window.otto.getReviewOverview()).then((value) => {
      if (request !== latest.current) return;
      setDay(value);
      setFailed(false);
    }, () => { if (request === latest.current) setFailed(true); });
  }, []);
  useEffect(() => {
    refresh();
    const stop = window.otto.onReviewChanged(refresh);
    window.addEventListener(REVIEW_MINUTES_SAVED, refresh);
    return () => {
      latest.current++;
      stop();
      window.removeEventListener(REVIEW_MINUTES_SAVED, refresh);
    };
  }, [refresh]);
  const { run } = useActions("review", refresh);
  const why = useWhyPlan(day, day?.mixed.failure?.retrying);
  const finish = () => {
    if (!day?.active) return;
    const { sessionId } = day.active;
    void run(() => window.otto.finishQuizForNow(sessionId).then(rememberResult), (view) => {
      if (view.kind === "overview") refresh();
      else if (view.kind === "end") finishReviewPlace(sessionId);
      else showReview(sessionId);
    });
  };
  return <main className="screen review">
    <KeptScroll place={day ? "review/day" : null} keep className="panel panel-pad glass review-overview-panel" data-design-rules="">
      <div className="review-overview-title">
        <PageTitle mode="review">Review</PageTitle>
        {result !== null && !day?.active && <button type="button" className="quiet" onClick={() => finishReviewPlace(result)}>See result</button>}
        <ReviewLinks onOpenGoals={onOpenGoals} why={day?.minutesSet && why.button} />
      </div>
      {!day || failed ? <Opening failed={failed} retry={refresh} /> : !day.minutesSet ? <MinutesNeeded /> :
        <WorkView value={day}><ReviewOverview day={day} refresh={refresh} onFinish={finish} openFailure={why.failure} /></WorkView>}
    </KeptScroll>
    {why.modal}
  </main>;
}

function Sitting({ id, finished }: { id: number; finished: boolean }) {
  const [view, display] = useState<ReviewView | null>(null);
  const [failed, setFailed] = useState(false);
  const [skipped, setSkipped] = useLasting<SkippedNotice | null>(`review/skip/${id}`, null);
  const [today, setToday] = useState("");
  const showTargets = useShowTargets();
  const why = useWhyPlan(view, view?.kind === "end" && view.end.failure?.retrying);
  const serial = useRef(0);
  const latest = useRef<ReviewView | null>(null);
  const setView = useCallback((v: ReviewView) => {
    serial.current++;
    setFailed(false);
    if (v.kind === "overview" || v.kind === "minutes_needed") {
      reportAt("review", "", true);
      return;
    }
    if (v.kind === "end" && latest.current?.kind !== "end") {
      finishReviewPlace(id);
      forgetLasting("review/result");
    }
    if (v.kind === "quiz" && latest.current?.kind === "end") reportAt("review", String(id), true);
    latest.current = v;
    display(v);
  }, [id]);

  const read = useCallback((resume = false) => {
    const request = ++serial.current;
    const fetch = async (): Promise<ReviewView> => {
      if ((finished && latest.current === null) || latest.current?.kind === "end") {
        const end = await window.otto.getReviewEnd(id);
        return end ? { kind: "end", end } : { kind: "overview" };
      }
      return resume ? window.otto.resumeReview(id) : window.otto.getReviewView(id);
    };
    void fetch().then((v) => {
      if (request === serial.current) setView(v);
    }, () => {
      if (request !== serial.current) return;
      display(null);
      setFailed(true);
    });
  }, [id, finished, setView]);
  const actions = useActions("review", () => read());
  const { busy, problem } = actions;
  const run = (action: () => Promise<ReviewView>) => actions.run(() => action().then(rememberResult), setView);
  useActivity(stepActivity(view, busy));

  useEffect(() => {
    void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
    read(true);
    const stop = window.otto.onReviewChanged(() => {
      if (latest.current?.kind !== "review") read();
    });
    return () => {
      serial.current++;
      stop();
      if (latest.current?.kind === "review") void window.otto.reviewScreenLeft(id);
    };
  }, [id, read]);

  function body(): ReactElement | null {
    if (!view || failed) return <Opening failed={failed} retry={() => read(true)} />;
    switch (view.kind) {
      case "overview":
      case "minutes_needed":
        return null;
      case "writing":
        return (
          <PageMessage title={`Writing question ${Math.min(view.done + 1, view.total)} of ${view.total}`}>
            <p className="learn-spinner">
              <span className="spinner" aria-hidden="true" />
              A question usually takes about a minute.
            </p>
            <p className="button-row">
              <button type="button" className="quiet" disabled={busy} onClick={() => void run(() => window.otto.finishQuizForNow(id))}>Finish for now</button>
            </p>
          </PageMessage>
        );
      case "quiz":
        return (
          <QuizView
            key={view.question.answerId}
            question={view.question}
            number={view.number}
            total={view.total}
            corner={view.corner}
            showTargets={showTargets}
            busy={busy}
            onSubmit={(response: Response) => {
              setSkipped(null);
              void run(() => window.otto.submitReviewAnswer(view.question.answerId, response));
            }}
            onSkip={() =>
              void actions.run(async () => {
                const r = await window.otto.skipReviewQuestion(view.question.answerId);
                setSkipped(r.skipped);
                return rememberResult(r.view);
              }, setView)
            }
            onFinish={() => void run(() => window.otto.finishQuizForNow(view.sessionId))}
            onCornerBack={() => void window.otto.cornerBackToNormal(view.question.noteId)}
            onCornerMore={() => void window.otto.cornerSeeMoreOften(view.question.noteId)}
          />
        );
      case "review":
        return (
          <ReviewScreenView
            key={view.sessionId}
            screen={view.screen}
            busy={busy}
            today={today}
            onTick={(noteId, ticked, note) => void window.otto.setReviewTick(view.sessionId, noteId, ticked, note)}
            onKeyWrong={(answerId, line) => void run(() => window.otto.keyIsWrong(view.sessionId, answerId, line))}
            onContinue={() => void run(() => window.otto.continueReview(view.sessionId))}
          />
        );
      case "conversation":
        return (
          <ConversationScreen
            name={`review/${view.sessionId}`}
            mode="review"
            activity="Talking it through"
            conversation={view.conversation}
            busy={busy}
            onReply={(turnNumber, reply, thinking) => void run(() => window.otto.probeReply(view.sessionId, turnNumber, reply, thinking))}
            onContinue={() => void run(() => window.otto.probeContinue(view.sessionId))}
            onTeachMeNow={() => void run(() => window.otto.teachMeNow(view.sessionId))}
            onLeave={() => void run(() => window.otto.leaveConversation(view.sessionId))}
          />
        );
      case "reteach":
        return (
          <ReteachScreen
            name={`review/${view.sessionId}`}
            mode="review"
            problem={problem}
            reteach={view.reteach}
            busy={busy}
            onWrite={() => void run(() => window.otto.writeReteach(view.sessionId))}
            onLeave={() => void run(() => window.otto.leaveConversation(view.sessionId))}
            onFinish={(reteachId) => void run(() => window.otto.finishReteach(reteachId))}
          />
        );
      case "end":
        return <EndCard end={view.end} openFailure={why.failure} />;
    }
  }

  // A re-teach is its own panel: a lesson page while it is read (Reteach.tsx).
  if (view?.kind === "reteach") return <main className="screen review">{body()}</main>;
  const ownHead = view?.kind === "conversation";
  return (
    <main className="screen review">
      {/* The page keeps where it was scrolled to for each question and each sitting's answers, and a new one starts at its top (KeptScroll). */}
      <KeptScroll keep place={reviewPlace(view)} className="panel panel-pad glass review-panel" data-design-rules="">
        {/* The title row. The "Skipped" notice sits at its right, out of the page's flow, so it does not push the question down.
            A conversation is a page of its own, with its own head (TaskHead.tsx), so the row steps aside. */}
        {!ownHead && (
          <div className="review-head">
            <PageTitle mode="review">Review</PageTitle>
            {skipped !== null && (view?.kind === "quiz" || (view?.kind === "end" && view.end.how === "nothing_asked") || view?.kind === "review") && (
              <SkippedBar
                skipped={skipped}
                showTargets={showTargets}
                busy={busy}
                onUndo={() =>
                  void actions.run(
                    () => window.otto.undoReviewSkip(skipped.answerId),
                    (v) => {
                      setSkipped(null);
                      setView(v);
                    },
                  )
                }
              />
            )}
          </div>
        )}
        {problem !== null && view?.kind !== "end" && (
          <p className="learn-problem" role="alert">
            {problem}
          </p>
        )}
        {body()}
      </KeptScroll>
      {why.modal}
    </main>
  );
}

/** What Review's page shows, for the place it is scrolled to: one question, one sitting's answers, the conversation, the end. */
function reviewPlace(view: ReviewView | null): string | null {
  if (view === null) return null;
  switch (view.kind) {
    case "quiz":
      return `review/question/${view.question.answerId}`;
    case "review":
    case "conversation":
    case "reteach":
      return `review/${view.sessionId}/${view.kind}`;
    case "end":
      return `review/end/${view.end.sessionId}`;
    default:
      return `review/${view.kind}`;
  }
}

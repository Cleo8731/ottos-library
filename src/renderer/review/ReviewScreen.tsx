// The Review mode (RD-29): one mode across all subjects, in fixed steps. Opening it starts or resumes a sitting from what
// the main process saved; leaving pauses it. This file shows whichever step the sitting is at: "Writing question 1 of
// 5" while questions are written, the quiz, the review screen, the probing conversation, the re-teach and the end.
// The conversation's and the re-teach's calls run in the main process; this asks for the screen again as they go. An action that is
// still running when the user leaves Review holds the buttons when they come back (lasting.ts).
import { PageTitle } from "../ModeMark.tsx";
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { Response } from "../../shared/lesson.ts";
import type { OpenReviewOptions, ReviewView, SkippedNotice } from "../../shared/review-session.ts";
import { useActions } from "../lasting.ts";
import { useShowTargets } from "../retention-targets.ts";
import { useActivity } from "../lifetime/time-count.ts";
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
  /** What opened Review: Home's "Keep going" asks for a sitting of the reviews the limit left out. */
  intent?: OpenReviewOptions | undefined;
  onHome: () => void;
}

/** The views of a quiz under way, as Stats counts time on Review. */
const QUIZ_KINDS: ReadonlySet<ReviewView["kind"]> = new Set(["quiz", "review", "conversation", "reteach"]);

export function ReviewScreen({ intent, onHome }: Props): ReactElement {
  const [view, setView] = useState<ReviewView | null>(null);
  const [skipped, setSkipped] = useState<SkippedNotice | null>(null);
  const [today, setToday] = useState("");
  const showTargets = useShowTargets();
  // A quiz's questions, its feedback, talking it through and a re-teach are time on Review for Stats.
  useActivity(view !== null && QUIZ_KINDS.has(view.kind) ? "review" : null);
  // The latest view, for the callbacks that outlive a render (the change listener, the cleanup).
  const latest = useRef<ReviewView | null>(null);
  latest.current = view;

  useEffect(() => {
    let current = true;
    void window.otto.getAppInfo().then((i) => current && setToday(i.studyDay));
    void window.otto.openReview(intent).then((v) => current && setView(v));
    // Questions, conversation turns and the re-teach are written while Review is open: a screen that waits for them takes the new view.
    const stop = window.otto.onReviewChanged(() => {
      const kind = latest.current?.kind;
      if (kind === "writing" || kind === "quiz" || kind === "conversation" || kind === "reteach") void window.otto.getReviewView().then((v) => current && setView(v));
    });
    return () => {
      current = false;
      stop();
      // Leaving the review screen records its reading time.
      if (latest.current?.kind === "review") void window.otto.reviewScreenLeft(latest.current.sessionId);
    };
    // The opening is for the intent Review was opened with.
  }, []);

  // One action of the sitting at a time, with its buttons held meanwhile; a failure is told, never hidden. There is one sitting, so one name.
  const { busy, problem, run } = useActions("review", () => void window.otto.getReviewView().then(setView));

  /** Opens Review again, so it plans the day with the minutes just saved. */
  const reopen = (): void => void run(() => window.otto.openReview(intent), setView);

  // Minutes saved in the Review settings window while no day is planned plan it now; during a sitting they wait for the next opening.
  const reopenRef = useRef(reopen);
  reopenRef.current = reopen;
  useEffect(() => {
    const saved = (): void => {
      if (latest.current?.kind === "minutes_needed") reopenRef.current();
    };
    window.addEventListener(REVIEW_MINUTES_SAVED, saved);
    return () => window.removeEventListener(REVIEW_MINUTES_SAVED, saved);
  }, []);

  function body(): ReactElement | null {
    if (view === null) return <p className="muted">Opening Review…</p>;
    switch (view.kind) {
      case "minutes_needed":
        return <MinutesNeeded onSaved={reopen} />;
      case "writing":
        return (
          <section className="review-writing label-block" aria-live="polite">
            <h2 className="label">Getting your questions ready</h2>
            <p className="learn-spinner writing-line">
              <span className="spinner" aria-hidden="true" />
              Writing question {Math.min(view.done + 1, view.total)} of {view.total}
            </p>
            <p className="muted">Review starts as soon as the first one is ready.</p>
          </section>
        );
      case "quiz":
        return (
          <QuizView
            key={view.question.answerId}
            question={view.question}
            number={view.number}
            total={view.total}
            canFinish={view.canFinish}
            corner={view.corner}
            showTargets={showTargets}
            busy={busy}
            onSubmit={(response: Response) => {
              setSkipped(null);
              void run(() => window.otto.submitReviewAnswer(view.question.answerId, response), setView);
            }}
            onSkip={() =>
              void run(
                () => window.otto.skipReviewQuestion(view.question.answerId),
                (r) => {
                  setSkipped(r.skipped);
                  setView(r.view);
                },
              )
            }
            onFinish={() => void run(() => window.otto.finishQuizForNow(view.sessionId), setView)}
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
            onKeyWrong={(answerId, line) => void run(() => window.otto.keyIsWrong(view.sessionId, answerId, line), setView)}
            onContinue={() => void run(() => window.otto.continueReview(view.sessionId), setView)}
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
            onReply={(turnNumber, reply, thinking) => void run(() => window.otto.probeReply(view.sessionId, turnNumber, reply, thinking), setView)}
            onContinue={() => void run(() => window.otto.probeContinue(view.sessionId), setView)}
            onTeachMeNow={() => void run(() => window.otto.teachMeNow(view.sessionId), setView)}
            onLeave={() => void run(() => window.otto.leaveConversation(view.sessionId), setView)}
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
            onWrite={() => void run(() => window.otto.writeReteach(view.sessionId), setView)}
            onLeave={() => void run(() => window.otto.leaveConversation(view.sessionId), setView)}
            onFinish={(reteachId) => void run(() => window.otto.finishReteach(reteachId), setView)}
          />
        );
      case "end":
        return (
          <EndCard
            end={view.end}
            busy={busy}
            onHome={onHome}
            onContinueQuiz={() => void run(() => window.otto.openReview(), setView)}
            onKeepGoing={(count) => void run(() => window.otto.openReview({ keepGoing: count }), setView)}
            onTryAgain={() => window.otto.tryWritingAgain()}
          />
        );
    }
  }

  // A re-teach is its own panel: a lesson page while it is read (Reteach.tsx).
  if (view?.kind === "reteach") return <main className="screen review">{body()}</main>;
  const ownHead = view?.kind === "conversation";
  return (
    <main className="screen review">
      {/* The page keeps where it was scrolled to for each question and each sitting's answers, and a new one starts at its top (KeptScroll). */}
      <KeptScroll place={reviewPlace(view)} className="panel panel-pad glass review-panel" data-design-rules="">
        {/* The title row. The "Skipped" notice sits at its right, out of the page's flow, so it does not push the question down.
            A conversation is a page of its own, with its own head (TaskHead.tsx), so the row steps aside. */}
        {!ownHead && (
          <div className="review-head">
            <PageTitle mode="review">Review</PageTitle>
            {skipped !== null && (view?.kind === "quiz" || view?.kind === "end" || view?.kind === "review") && (
              <SkippedBar
                skipped={skipped}
                showTargets={showTargets}
                busy={busy}
                onUndo={() =>
                  void run(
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
        {problem !== null && (
          <p className="learn-problem" role="alert">
            {problem}
          </p>
        )}
        {body()}
      </KeptScroll>
    </main>
  );
}

/** What Review's page shows, for the place it is scrolled to: one question, one sitting's answers, the conversation, the end. */
function reviewPlace(view: ReviewView | null): string | null {
  if (view === null) return null;
  switch (view.kind) {
    case "quiz":
      return `review/${view.sessionId}/question/${view.number}`;
    case "review":
    case "conversation":
    case "reteach":
      return `review/${view.sessionId}/${view.kind}`;
    default:
      return `review/${view.kind}`;
  }
}

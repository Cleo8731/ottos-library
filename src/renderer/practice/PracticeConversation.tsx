// The probing conversation and the re-teach in Practice (PD-30): Review's own conversation and re-teach screens, given one practice item. This
// screen is its own panel. It asks the main process for the open conversation and shows whichever part it is at (the conversation, the re-teach, the end card); the
// calls run in the main process and the screen asks again as they go. It ends with the ladder's next step in words and, for a mastered skill
// whose assessment found more than a slip, Back to rung N as one click (PD-21).
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { ConversationEnd, PracticeConversationView } from "../../shared/practice-conversation.ts";
import { useActions } from "../lasting.ts";
import { stepActivity, useActivity } from "../lifetime/time-count.ts";
import { placeIsOver } from "../nav.ts";
import { PageMessage } from "../PageMessage.tsx";
import { ConversationScreen } from "../review/Conversation.tsx";
import { ReteachScreen } from "../review/Reteach.tsx";
import "../learn/learn.css";
import "../review/review.css";
import "./item.css";

interface Props {
  /** Opens the entry's next item (the end card's Next item). */
  onNext: (entryId: number) => void;
  /** The end card's Done: to the Practice lists. */
  onDone: () => void;
  /** The conversation changed what the lists show (the ladder moved): the page works them out again. */
  onChanged: () => void;
  /** The view to start with, when the screen was opened by starting a conversation (it has the view already). */
  initial?: PracticeConversationView | undefined;
}

export function PracticeConversationScreen({ onNext, onDone, onChanged, initial }: Props): ReactElement {
  const [view, setView] = useState<PracticeConversationView | null>(initial ?? null);
  // The latest view, for the change listener that outlives a render.
  const latest = useRef<PracticeConversationView | null>(view);
  latest.current = view;

  useEffect(() => {
    let current = true;
    // A screen opened by starting a conversation has its view already; one opened from Home's card asks for the open conversation.
    void window.otto.getPracticeConversation().then((v) => current && (initial === undefined || v.kind !== "none") && setView(v));
    // Turns and the re-teach are written while this screen is open: a part that waits for them takes the new view. A view that says no
    // conversation is open (it ended meanwhile) leaves what is shown as it is.
    const stop = window.otto.onPracticeChanged(() => {
      const kind = latest.current?.kind;
      if (kind === "conversation" || kind === "reteach") void window.otto.getPracticeConversation().then((v) => current && v.kind !== "none" && setView(v));
    });
    return () => {
      current = false;
      stop();
    };
    // Opened once for the conversation that is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One action at a time, with the buttons held meanwhile, also after the user has left this page and come back; a failure is told, never
  // hidden. One conversation is open at a time, so one name.
  const { busy, problem, run } = useActions("practice-conversation", () => void window.otto.getPracticeConversation().then((v) => v.kind !== "none" && setView(v)));
  useActivity(stepActivity(view, busy));

  const take = (next: PracticeConversationView): void => {
    setView(next);
    if (next.kind === "end") onChanged();
  };

  // An ended conversation is not a place to come back to: the lists, or the next item, take its entry in the app's list of places.
  const ended = view?.kind === "end";
  useEffect(() => {
    if (ended) placeIsOver();
  }, [ended]);

  function body(): ReactElement | null {
    if (view === null) return <p className="muted">Opening your conversation…</p>;
    switch (view.kind) {
      case "none":
        return (
          <PageMessage title="No conversation is open." label="No conversation">
            <p>A conversation starts from a result, with Find what went wrong or Teach me.</p>
          </PageMessage>
        );
      case "conversation":
        return (
          <ConversationScreen
            name={`practice/${view.sessionId}`}
            mode="practice"
            activity={view.label}
            title={view.title}
            footer={<LeaveLine busy={busy} onLeave={() => void run(() => window.otto.leavePracticeConversation(view.sessionId), take)} />}
            conversation={view.conversation}
            busy={busy}
            onReply={(turnNumber, reply, thinking) => void run(() => window.otto.replyPracticeConversation(view.sessionId, turnNumber, reply, thinking), take)}
            onContinue={() => void run(() => window.otto.continuePracticeConversation(view.sessionId), take)}
            onTeachMeNow={() => void run(() => window.otto.teachMeNowPractice(view.sessionId), take)}
            onLeave={() => void run(() => window.otto.leavePracticeConversation(view.sessionId), take)}
          />
        );
      case "reteach":
        return (
          <ReteachScreen
            name={`practice/${view.sessionId}`}
            mode="practice"
            problem={problem}
            footer={view.reteach.state === "reading" ? <LeaveLine busy={busy} onLeave={() => void run(() => window.otto.leavePracticeConversation(view.sessionId), take)} /> : undefined}
            reteach={view.reteach}
            busy={busy}
            finishNote="That is the end of your re-teach. Finishing it ends the conversation, and your next problem is written with what it found."
            onWrite={() => void run(() => window.otto.writePracticeReteach(view.sessionId), take)}
            onLeave={() => void run(() => window.otto.leavePracticeConversation(view.sessionId), take)}
            onFinish={(reteachId) => void run(() => window.otto.finishPracticeReteach(reteachId), take)}
          />
        );
      case "end":
        return <EndCard end={view.end} onNext={() => onNext(view.end.entryId)} onDone={onDone} onTaken={onChanged} />;
    }
  }

  // A re-teach is its own panel: a lesson page while it is read (Reteach.tsx).
  if (view?.kind === "reteach") return body() as ReactElement;
  return (
    <div className="panel panel-pad glass">
      <div className="practice-conversation review-panel">
        {problem !== null && (
          <p className="learn-problem" role="alert">
            {problem}
          </p>
        )}
        {body()}
      </div>
    </div>
  );
}

/** A quiet way out, always there: the conversation ends where it is and the entry's next item is written. */
function LeaveLine({ busy, onLeave }: { busy: boolean; onLeave: () => void }): ReactElement {
  return (
    <p className="practice-conv-leave">
      <button type="button" className="lesson-button quiet" disabled={busy} onClick={onLeave}>
        Leave it for now
      </button>
      <span className="muted">The conversation ends here, and your next problem is written without the rest of it.</span>
    </p>
  );
}

/** What it ended with: the ladder's next step in words, the skills named weak, and Back to rung N for a mastered skill (PD-21, PD-30). */
export function EndCard({ end, onNext, onDone, onTaken }: { end: ConversationEnd; onNext: () => void; onDone: () => void; onTaken?: () => void }): ReactElement {
  const [taken, setTaken] = useState(end.back?.taken ?? false);
  const [problem, setProblem] = useState<string | null>(null);
  const [going, setGoing] = useState(false);

  async function goBack(conversationId: number): Promise<void> {
    setGoing(true);
    setProblem(null);
    const done = await window.otto.takePracticeBack(conversationId);
    setGoing(false);
    if (done.ok) {
      setTaken(true);
      onTaken?.();
    } else setProblem(done.reason);
  }

  return (
    <section className="review-note label-block practice-end" aria-label="The end of the conversation">
      <h2 className="label">{end.how === "left" ? "You left the conversation" : "That is the end of it"}</h2>
      <p>
        <strong>{end.title}</strong>
        {end.how === "left" ? ": the conversation ended here." : ": your re-teach is finished."}
      </p>
      {end.stepLine !== null && <p className="practice-end-step">{end.stepLine}</p>}
      {end.weak.length > 0 && (
        <ul className="practice-end-weak">
          {end.weak.map((w) => (
            <li key={w.title}>
              <strong>{w.title}</strong>: {w.why}
              {!w.listed && <span className="muted"> It is not started yet, so nothing is brought forward for it.</span>}
            </li>
          ))}
        </ul>
      )}
      {end.back !== null && !taken && (
        <div className="practice-end-back">
          <p>
            Send {end.title} back to rung {end.back.rung} of {end.back.rungCount}? It returns to In progress there, and each rung from there up needs two clean passes. Or leave it where it is.
          </p>
          <button type="button" className="quiet" disabled={going} onClick={() => void goBack((end.back as NonNullable<ConversationEnd["back"]>).conversationId)}>
            {going ? "Sending it back…" : `Back to rung ${end.back.rung}`}
          </button>
        </div>
      )}
      {end.back !== null && taken && (
        <p className="muted" role="status">
          You sent {end.title} back to rung {end.back.rung}. It is in progress again.
        </p>
      )}
      {problem !== null && (
        <p className="practice-problem" role="alert">
          {problem}
        </p>
      )}
      <p className="review-actions button-row">
        <button type="button" className="primary" onClick={onNext}>
          Next item
        </button>
        <button type="button" className="quiet" onClick={onDone}>
          Done
        </button>
      </p>
    </section>
  );
}

// The quiz (RD-30): one question at a time. An answer locks on submit, and nothing is shown (no grade, no right answer)
// until the review screen. Under each question one row of actions: Skip at the left, apart from Submit so a misclick is
// harmless; "I don't know" (muted) and then Submit at the right. A question taller than the window keeps the row at the
// bottom of the panel (the bottom bar). The keys 1 to 9, 0, S and Enter press them (M5), and the
// next question takes the focus. "Finish for now and see answers" shows once a question of the sitting is answered. A
// concept the user skipped before comes up with a small notice in the corner.
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { ConceptSkip } from "../../shared/goals.ts";
import type { Response } from "../../shared/lesson.ts";
import { percentOf } from "../../shared/review.ts";
import type { QuizQuestion, SkippedNotice } from "../../shared/review-session.ts";
import { moveFocusInto, shortcutOf, useAnswerKeys } from "../answer-keys.ts";
import { skipWords } from "../goals/SkipLine.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { KeyChip } from "../KeyChip.tsx";
import { useLasting } from "../lasting.ts";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { canSubmit, draftAfterNumber, initialDraft, QuizForm, responseOf, type Draft } from "./QuizForms.tsx";
import { questionFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";

/** The notice after a Skip. With "Show retention targets" on it also gives the concept's new target (RD-57). */
export function SkippedBar({ skipped, showTargets, onUndo, busy }: { skipped: SkippedNotice; showTargets: boolean; onUndo: () => void; busy: boolean }): ReactElement {
  const target = showTargets && skipped.target !== null ? ` Its target is now ${percentOf(skipped.target)}.` : "";
  return (
    <div className="skipped-bar" role="status">
      <span>
        Skipped: {skipped.title}. It will come up a little less often.{target}
      </span>
      <button type="button" className="quiet small" disabled={busy} onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}

/** The small notice in the corner when a concept with a skip comes up (Q-5). */
export function CornerNotice({ skip, showTargets, onBack, onMore, busy }: { skip: ConceptSkip; showTargets: boolean; onBack: () => void; onMore: () => void; busy: boolean }): ReactElement {
  return (
    <aside className="corner-notice" aria-label="This concept was skipped before">
      <p>{skipWords(skip, showTargets)}</p>
      <div className="corner-actions">
        <button type="button" className="quiet small" disabled={busy} onClick={onBack}>
          Back to normal
        </button>
        <button type="button" className="quiet small" disabled={busy} onClick={onMore}>
          See it more often again
        </button>
      </div>
    </aside>
  );
}

interface Props {
  question: QuizQuestion;
  number: number;
  total: number;
  canFinish: boolean;
  corner: ConceptSkip | null;
  showTargets: boolean;
  busy: boolean;
  onSubmit: (response: Response) => void;
  onSkip: () => void;
  onFinish: () => void;
  onCornerBack: () => void;
  onCornerMore: () => void;
}

export function QuizView({ question, number, total, canFinish, corner, showTargets, busy, onSubmit, onSkip, onFinish, onCornerBack, onCornerMore }: Props): ReactElement {
  // The corner notice goes away once one of its buttons is pressed; a new question brings its own.
  const [cornerClosed, setCornerClosed] = useState(false);
  // The answer being made is the user's until it is sent or skipped: the app keeps it, by the question (lasting.ts), so leaving Review
  // and coming back shows the order, the pairs or the words as they were.
  const [draft, setDraft] = useLasting<Draft>(`quiz-draft/${question.answerId}`, initialDraft(question.body));
  const response = responseOf(question.body, draft);
  const submit = (): void => {
    if (!busy && response !== null) onSubmit(response);
  };
  useAnswerKeys({
    option: (n) => {
      if (!busy) setDraft((d) => draftAfterNumber(question.body, d, n));
    },
    idk: () => {
      if (!busy) onSubmit({ kind: "idk" });
    },
    skip: () => {
      if (!busy) onSkip();
    },
    main: submit,
  });
  // A new question takes the focus (its first option), so the arrow keys work at once and the next answer needs no mouse.
  const block = useRef<HTMLElement>(null);
  useEffect(() => {
    if (block.current !== null) moveFocusInto(block.current, 'input:not(:disabled), [tabindex="0"]');
  }, []);
  return (
    <div className="quiz">
      <section ref={block} className="lesson-block question-block role-block role-question open" data-question={question.answerId} aria-label="Question">
        <p className="role-label">
          {question.subject === "" ? "" : `${question.subject} · `}Question {number} of {total}
          {question.body.format === "match" && <HelpTip label="How to join the pairs" place="above-start" tip="Press an item and then its partner, or drag from one to the other. To change a pair, join one of its items again." />}
        </p>
        <FiguresOf owner={questionFigures(question.questionId)}>
          <LessonMarkdown text={question.stem} />
        </FiguresOf>
        {/* The answers and the row of buttons under them are as wide as the longest answer, not the page (review.css). */}
        <div className="quiz-answer">
          <QuizForm questionId={question.answerId} stem={question.stem} body={question.body} draft={draft} onDraft={setDraft} disabled={busy} />
          <div className="quiz-actions bottom-bar action-row">
            <button type="button" className="lesson-button quiet skip row-start" disabled={busy} aria-keyshortcuts={shortcutOf("S")} onClick={onSkip}>
              Skip
              <KeyChip keys="S" />
            </button>
            <button type="button" className="lesson-button quiet" disabled={busy} aria-keyshortcuts={shortcutOf("0")} onClick={() => onSubmit({ kind: "idk" })}>
              I don't know
              <KeyChip keys="0" />
            </button>
            <button type="button" className="lesson-button primary" disabled={busy || !canSubmit(question.body, draft) || response === null} aria-keyshortcuts={shortcutOf("Enter")} onClick={submit}>
              Submit
              <KeyChip keys="Enter" />
            </button>
          </div>
        </div>
      </section>
      {canFinish && (
        <p className="quiz-finish">
          <button type="button" className="lesson-button" disabled={busy} onClick={onFinish}>
            Finish for now and see answers
          </button>
        </p>
      )}
      {corner !== null && !cornerClosed && (
        <CornerNotice
          skip={corner}
          showTargets={showTargets}
          busy={busy}
          onBack={() => {
            setCornerClosed(true);
            onCornerBack();
          }}
          onMore={() => {
            setCornerClosed(true);
            onCornerMore();
          }}
        />
      )}
    </div>
  );
}

// The re-teach (RD-39, RD-40): written once when the conversation ends, one unit for each cause, each drawn like a lesson (the
// lesson page's own header, blocks, questions and sources). A re-teach left half-read opens at the unit the user stopped on,
// with the practice answers they gave; those answers are help, never recorded as grades. Finish at the end closes the rows the
// re-teach covers. A conversation that finished but whose re-teach could not be written waits here with "Write my re-teach".
// Each unit is drawn on the lesson's own page (LessonFrame), under the line every study task has that says where the user is
// (TaskHead.tsx). The screen is its own panel: a lesson page while it is read, a plain panel while it is written or waits.
import { useState, type ReactElement, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import type { Mode } from "../../shared/api.ts";
import type { Answers, SavedAnswer } from "../../shared/lesson.ts";
import type { ReteachUnitView, ReteachView } from "../../shared/probe.ts";
import { LessonFrame } from "../learn/LessonPage.tsx";
import { TaskBar, TaskHead } from "../TaskHead.tsx";
import { usePressed, WorkButton } from "../WorkButton.tsx";

interface ReaderProps {
  /** The mode the re-teach is held in. */
  mode: Mode;
  /** What follows the lesson on this mode's page (Practice's way out). */
  footer?: ReactNode;
  /** Why the last press failed, when it did. */
  problem: string | null;
  reteachId: number;
  units: ReteachUnitView[];
  unitAt: number;
  answers: Record<number, Answers>;
  busy: boolean;
  onFinish: () => void;
  /** What the end says, in place of Review's. */
  finishNote?: string | undefined;
}

/** The written re-teach, one unit at a time, each on the lesson's own page (LessonFrame). A new unit opens at its top. */
function ReteachReader({ mode, footer, problem, reteachId, units, unitAt, answers: saved, busy, onFinish, finishNote }: ReaderProps): ReactElement {
  const [at, setAt] = useState(Math.min(Math.max(unitAt, 0), units.length - 1));
  const [answers, setAnswers] = useState<Record<number, Answers>>(saved);
  const unit = units[at] as ReteachUnitView;
  const given = answers[at] ?? {};

  function answer(questionId: string, saved: SavedAnswer): void {
    const next = { ...answers, [at]: { ...given, [questionId]: saved } };
    setAnswers(next);
    void window.otto.saveReteachProgress(reteachId, at, next);
  }

  function go(to: number): void {
    setAt(to);
    void window.otto.saveReteachProgress(reteachId, to, answers);
  }

  const count = units.length === 1 ? "One short lesson" : `Lesson ${at + 1} of ${units.length}`;
  const covers = unit.covers.length > 0 ? ` · for ${unit.covers.map((c) => c.title).join(", ")}` : "";
  return (
    <LessonFrame
      key={at}
      name={`reteach/${reteachId}/unit-${at}`}
      lesson={unit.lesson}
      byline={unit.byline}
      answers={given}
      onAnswer={answer}
      where={<TaskBar mode={mode} activity="Your re-teach" detail={`${count}${covers}`} />}
      endName={at < units.length - 1 ? "Next lesson" : undefined}
      end={
        <div className="reteach-nav action-row">
          {at === units.length - 1 && <p className="reteach-finish-note">{finishNote ?? "That is the end of your re-teach. The answers it covered are done for today; tomorrow's review is the real test."}</p>}
          {at > 0 && (
            <button type="button" className="lesson-button quiet row-start" disabled={busy} onClick={() => go(at - 1)}>
              Previous: {(units[at - 1] as ReteachUnitView).title}
            </button>
          )}
          {at < units.length - 1 ? (
            <button type="button" className="lesson-button primary" disabled={busy} onClick={() => go(at + 1)}>
              Next: {(units[at + 1] as ReteachUnitView).title}
            </button>
          ) : (
            <button type="button" className="lesson-button primary" disabled={busy} onClick={onFinish}>
              Finish
            </button>
          )}
        </div>
      }
      foot={
        <>
          {problem !== null && (
            <p className="lesson-problem" role="alert">
              {problem}
            </p>
          )}
          {footer}
        </>
      }
    />
  );
}

interface Props {
  /** The app's name for the conversation this re-teach follows, such as "review/88" (lasting.ts). */
  name: string;
  /** The mode the re-teach is held in. */
  mode: Mode;
  /** What follows the lesson on this mode's page (Practice's way out). */
  footer?: ReactNode;
  /** Why the last press failed, when it did. */
  problem?: string | null;
  reteach: ReteachView;
  busy: boolean;
  onWrite: () => void;
  onFinish: (reteachId: number) => void;
  /** "Skip the re-teach", offered when a call has stopped it. The conversation before it is over by then, so the button does not offer to end that. */
  onLeave: () => void;
  /** What the end of the re-teach says, in place of Review's (Practice's words). */
  finishNote?: string | undefined;
}

export function ReteachScreen({ name, mode, footer, problem = null, reteach, busy, onWrite, onFinish, onLeave, finishNote }: Props): ReactElement {
  const press = usePressed<"write">(`reteach/${name}`, busy);
  const failed =
    problem === null ? null : (
      <p className="learn-problem" role="alert">
        {problem}
      </p>
    );
  if (reteach.state === "writing") {
    return (
      <div className="panel panel-pad glass">
        <div className="task-page" data-design-rules>
          <TaskHead mode={mode} activity="Your re-teach" title="Writing your re-teach" />
          {failed}
          <section className="task-wait" aria-live="polite">
            <p className="learn-spinner writing-line">
              <span className="spinner" aria-hidden="true" />
              The Teacher is writing a short lesson for each cause it found.
            </p>
          </section>
        </div>
      </div>
    );
  }
  if (reteach.state === "write") {
    return (
      <div className="panel panel-pad glass">
        <div className="task-page" data-design-rules>
          <TaskHead mode={mode} activity="Your re-teach" title="Your conversation is finished" />
          {failed}
          <section className="task-wait" aria-label="Write my re-teach">
            {reteach.notice !== null && (
              <div className="review-notice" role="alert">
                <p><TriangleAlert size={15} className="banner-mark" aria-hidden="true" /> {reteach.notice}</p>
              </div>
            )}
            {reteach.notice !== null && <p>{reteach.leaveNote ?? "If you skip it, the answers you marked unclear come back at your next review."}</p>}
            <div className="review-actions action-row">
              {reteach.notice !== null && (
                <button type="button" className="quiet row-start" disabled={busy} onClick={onLeave}>
                  Skip the re-teach
                </button>
              )}
              <WorkButton
                className="primary"
                working={press.working("write")}
                workingLabel="Writing your re-teach…"
                tick={false}
                disabled={busy}
                onClick={() => {
                  press.press("write");
                  onWrite();
                }}
              >
                Write my re-teach
              </WorkButton>
            </div>
          </section>
        </div>
      </div>
    );
  }
  return <ReteachReader key={reteach.reteachId} mode={mode} footer={footer} problem={problem} reteachId={reteach.reteachId} units={reteach.units} unitAt={reteach.unitAt} answers={reteach.answers} busy={busy} onFinish={() => onFinish(reteach.reteachId)} finishNote={finishNote} />;
}

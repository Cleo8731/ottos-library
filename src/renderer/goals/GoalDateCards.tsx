// Home's banner the day after a dated goal's date (RD-55), in the user's words (2026-12-04): one thin line, "Goal: Interviews
// expired on 14 January.", with Set new date, Retire goal, and an X at the end that keeps the goal with no date. The goal's lift
// has stopped from that day whatever the answer. Set new date opens a date box in the same line, and the date saved brings the
// goal back with the same scope. Retire goal moves it to Past goals and offers to change the priorities of its subjects, which
// stay as they are until the user changes them.
import { useCallback, useEffect, useState } from "react";
import { PRIORITIES, priorityLabel, type Priority } from "../../shared/review.ts";
import { X } from "lucide-react";
import { type AfterDateGoal, type GoalsPage, type GoalsResult, type SubjectView } from "../../shared/goals.ts";
import { ICON } from "../icons.tsx";
import { useShowTargets } from "../retention-targets.ts";
import { formatDay } from "./format-day.ts";
import "./goals.css";

/** What the card can do. Each call is one saved change; it answers with the page as it is now. */
export interface CardActions {
  finish(id: number): Promise<GoalsResult>;
  setDate(id: number, date: string | null): Promise<GoalsResult>;
  setPriority(code: string, priority: Priority): Promise<GoalsResult>;
}

/** One goal's banner, in whichever step it is at. */
type Step = { kind: "ask" } | { kind: "date" } | { kind: "priorities"; subjects: SubjectView[] };

interface CardProps {
  goal: AfterDateGoal;
  today: string;
  showTargets: boolean;
  actions: CardActions;
  /** Called when the user has answered and closed the banner. */
  onClose: () => void;
  /** For a test or a screenshot: the step the banner starts at. */
  startAt?: Step | undefined;
}

export function GoalDateCard({ goal, today, showTargets, actions, onClose, startAt }: CardProps) {
  const [step, setStep] = useState<Step>(startAt ?? { kind: "ask" });
  const [date, setDate] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Runs one change; on a refusal the reason shows and the banner stays where it was. */
  async function run(change: () => Promise<GoalsResult>, then: (page: GoalsPage) => void): Promise<void> {
    setBusy(true);
    const result = await change();
    setBusy(false);
    if (!result.ok) return setProblem(result.reason);
    setProblem(null);
    then(result.page);
  }

  const problemLine =
    problem === null ? null : (
      <p className="problem" role="alert">
        {problem}
      </p>
    );

  if (step.kind === "priorities") {
    return (
      <section className="goal-banner" aria-label={`${goal.name} is retired`}>
        <p className="goal-banner-question">
          <strong>Retired: {goal.name}.</strong> It moved to Past goals, and it no longer shapes new plans or lessons. Its courses keep their priorities. Change them now?
        </p>
        {step.subjects.length === 0 ? (
          <p className="goal-banner-note">It served no course, so there is nothing to change.</p>
        ) : (
          <ul className="goal-banner-subjects">
            {step.subjects.map((s) => (
              <li key={s.code}>
                <label htmlFor={`after-priority-${goal.id}-${s.code}`}>{s.name}</label>
                <select
                  id={`after-priority-${goal.id}-${s.code}`}
                  value={s.priority}
                  disabled={busy}
                  onChange={(e) => {
                    const priority = e.target.value as Priority;
                    void run(
                      () => actions.setPriority(s.code, priority),
                      () => setStep({ kind: "priorities", subjects: step.subjects.map((o) => (o.code === s.code ? { ...o, priority } : o)) }),
                    );
                  }}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {priorityLabel(p, showTargets)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
        <div className="goal-banner-actions">
          <button type="button" className="quiet" onClick={onClose}>
            {step.subjects.length === 0 ? "Close" : "Keep them as they are"}
          </button>
        </div>
        {problemLine}
      </section>
    );
  }

  const keepUndated = (): void =>
    void run(
      () => actions.setDate(goal.id, null),
      () => onClose(),
    );
  return (
    <section className="goal-banner is-expired" aria-label={`${goal.name} has passed its date`}>
      <p className="goal-banner-question">
        Goal: {goal.name} expired on {formatDay(goal.dueDate)}.
      </p>
      {step.kind === "date" ? (
        <div className="goal-banner-actions goal-banner-date">
          <label htmlFor={`new-date-${goal.id}`}>New date</label>
          <input id={`new-date-${goal.id}`} type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
          <button type="button" className="quiet" onClick={() => setStep({ kind: "ask" })}>
            Cancel
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy || date === ""}
            onClick={() =>
              void run(
                () => actions.setDate(goal.id, date),
                () => onClose(),
              )
            }
          >
            Save the date
          </button>
        </div>
      ) : (
        <div className="goal-banner-actions">
          <button type="button" className="quiet" disabled={busy} onClick={() => setStep({ kind: "date" })}>
            Set new date
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() =>
              void run(
                () => actions.finish(goal.id),
                () => setStep({ kind: "priorities", subjects: goal.subjects }),
              )
            }
          >
            Retire goal
          </button>
          <button type="button" className="banner-close" disabled={busy} aria-label="Keep it with no date" title="Keep it with no date" onClick={keepUndated}>
            <X {...ICON} size={16} />
          </button>
        </div>
      )}
      {problemLine}
    </section>
  );
}

/** Home's banners for every dated goal whose day has passed and that the user has not answered. */
export function GoalDateCards() {
  const [goals, setGoals] = useState<AfterDateGoal[] | null>(null);
  const [today, setToday] = useState("");
  /** Goals whose banner the user closed after answering it (a banner shows its next step until then). */
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const showTargets = useShowTargets();

  const load = useCallback((): void => {
    void window.otto.getGoalsAfterDate().then(setGoals);
    void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
  }, []);
  useEffect(load, [load]);

  const o = window.otto;
  const actions: CardActions = {
    finish: (id) => o.finishGoal(id),
    setDate: (id, date) => o.updateGoal(id, { dueDate: date }),
    setPriority: (code, priority) => o.setSubjectPriority(code, priority),
  };
  if (goals === null) return null;
  // The list is read again only when a banner is closed, so a banner answered with Done stays (showing the priorities offer) until then.
  const shown = goals.filter((g) => !closed.has(g.id));
  if (shown.length === 0) return null;
  return (
    <div className="goal-banners">
      {shown.map((g) => (
        <GoalDateCard
          key={g.id}
          goal={g}
          today={today}
          showTargets={showTargets}
          actions={actions}
          onClose={() => {
            setClosed((c) => new Set([...c, g.id]));
            load();
          }}
        />
      ))}
    </div>
  );
}

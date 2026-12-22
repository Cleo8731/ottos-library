// Home's banner the day after a dated goal's date (RD-55), in the user's words (2026-12-04): one thin line, "Goal: Interviews
// expired on 14 January.", with Set new date, Retire goal, and an X at the end that keeps the goal with no date. The goal's lift
// has stopped from that day whatever the answer. Set new date opens a date box in the same line, and the date saved brings the
// goal back with the same scope. Retire goal moves it to Past goals and offers to change the priorities of its subjects, which
// stay as they are until the user changes them.
import { useEffect, useRef, useState } from "react";
import { PRIORITIES, priorityLabel, type Priority } from "../../shared/review.ts";
import { X } from "lucide-react";
import type { AfterDateGoal, GoalsResult } from "../../shared/goals.ts";
import { ICON } from "../icons.tsx";
import { useShowTargets } from "../retention-targets.ts";
import { useLasting } from "../lasting.ts";
import { GOAL_DATE_CHANGED } from "./GoalReadiness.tsx";
import { formatDay } from "./format-day.ts";
import "./goals.css";

/** What the card can do. Each call is one saved change; it answers with the page as it is now. */
export interface CardActions {
  finish(id: number): Promise<GoalsResult>;
  setDate(id: number, date: string | null): Promise<GoalsResult>;
  setPriority(code: string, priority: Priority): Promise<GoalsResult>;
}

/** One goal's banner, in whichever step it is at. */
type Step = { kind: "ask" | "date" | "priorities" };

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
  const [retired, setRetired] = useState(startAt?.kind === "priorities");
  // null shows the question. An empty string shows a date field awaiting a day.
  const [date, setDate] = useLasting<string | null>(`expired/${goal.id}/${goal.dueDate}`, startAt?.kind === "date" ? "" : null);
  const opener = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Runs one change; on a refusal the reason shows and the banner stays where it was. */
  async function run(change: () => Promise<GoalsResult>, then?: () => void): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await change();
      if (!result.ok) return setProblem(result.reason);
      then?.();
    } catch {
      setProblem("The change could not be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const problemLine =
    problem === null ? null : (
      <p className="problem" role="alert">
        {problem}
      </p>
    );

  if (retired) {
    return (
      <section className="goal-banner" aria-label={`${goal.name} is retired`}>
        <p className="goal-banner-question">
          <b className="banner-name">{goal.name}</b> moved to Past goals. It no longer shapes new plans or lessons.
        </p>
        {goal.subjects.length > 0 && (
          <div className="goal-priorities">
            <span>Course priorities</span>
            <ul className="goal-banner-subjects">
              {goal.subjects.map((s) => (
                <li key={s.code}>
                  <label htmlFor={`after-priority-${goal.id}-${s.code}`}>{s.name}</label>
                  <select
                    id={`after-priority-${goal.id}-${s.code}`}
                    value={s.priority}
                    disabled={busy}
                    onChange={(e) => {
                      const priority = e.target.value as Priority;
                      void run(() => actions.setPriority(s.code, priority));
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
          </div>
        )}
        <div className="goal-banner-actions">
          <button type="button" className="quiet" disabled={busy} onClick={onClose}>
            Done
          </button>
        </div>
        {problemLine}
      </section>
    );
  }

  const saveDate = (next: string | null): void =>
    void run(
      () => actions.setDate(goal.id, next),
      () => {
        setDate(null);
        window.dispatchEvent(new Event(GOAL_DATE_CHANGED));
        onClose();
      },
    );
  const cancel = (): void => {
    if (busy) return;
    setDate(null);
    setProblem(null);
    requestAnimationFrame(() => opener.current?.focus());
  };
  return (
    <section className="goal-banner is-expired" aria-label={`${goal.name} has passed its date`}>
      <p className="goal-banner-question">
        Goal: <b className="banner-name">{goal.name}</b> expired on {formatDay(goal.dueDate)}.
      </p>
      {date !== null ? (
        <form
          className="goal-banner-actions goal-banner-date"
          noValidate
          onKeyDown={(e) => {
            if (e.key === "Escape") cancel();
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (date) saveDate(date);
          }}
        >
          <label htmlFor={`new-date-${goal.id}`}>New date</label>
          <input
            id={`new-date-${goal.id}`}
            type="date"
            min={today}
            autoFocus
            disabled={busy}
            value={date}
            onChange={(e) => {
              setProblem(null);
              setDate(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !date) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
          <button type="button" className="quiet" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="submit" className="quiet" disabled={busy || date === ""}>
            Save the date
          </button>
        </form>
      ) : (
        <div className="goal-banner-actions">
          <button ref={opener} type="button" className="quiet" disabled={busy} onClick={() => {
            setProblem(null);
            setDate("");
          }}>
            Set new date
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy}
            onClick={() =>
              void run(
                () => actions.finish(goal.id),
                () => setRetired(true),
              )
            }
          >
            Retire goal
          </button>
          <button type="button" className="banner-close" disabled={busy} aria-label="Keep it with no date" title="Keep it with no date" onClick={() => saveDate(null)}>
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
  const showTargets = useShowTargets();

  useEffect(() => {
    void window.otto.getGoalsAfterDate().then(setGoals);
    void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
  }, []);

  const o = window.otto;
  const actions: CardActions = {
    finish: (id) => o.finishGoal(id),
    setDate: (id, date) => o.updateGoal(id, { dueDate: date }),
    // Two retired goals can offer the same course. Keep their menus in agreement.
    setPriority: async (code, priority) => {
      const result = await o.setSubjectPriority(code, priority);
      if (result.ok) setGoals((list) => list && list.map((g) => ({
        ...g,
        subjects: g.subjects.map((s) => s.code === code ? { ...s, priority } : s),
      })));
      return result;
    },
  };
  if (!goals?.length) return null;
  return (
    <div className="goal-banners">
      {goals.map((g) => (
        <GoalDateCard
          key={g.id}
          goal={g}
          today={today}
          showTargets={showTargets}
          actions={actions}
          onClose={() => setGoals((list) => list && list.filter((item) => item.id !== g.id))}
        />
      ))}
    </div>
  );
}

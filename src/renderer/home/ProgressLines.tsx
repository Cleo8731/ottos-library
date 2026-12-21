// The progress line for each goal (RD-45): "Interviews · Ready today: 24%", as a tile of its own with a bar for the figure, in the
// "Your goals" card. Hovering it, or focusing it with the keyboard, shows
// a tooltip with three counts for a dated goal ("For 14 January: 18 ready, 42 need reviews before then, 142 not started") or
// two for an undated one (the user, 2026-12-04: a tooltip, not a line that opens, and no Why). Pressing it opens the Goals page.
// Never a count of overdue reviews and no "on track" verdict. With "Show retention targets" on, "18 ready" reads "18 already at 90%".
import { useEffect, useId, useState, type ReactElement } from "react";
import { percentOf } from "../../shared/review.ts";
import type { GoalProgress } from "../../shared/review-session.ts";
import { pointAt } from "../banner-target.ts";
import { GoalReadiness, useGoalProgress } from "../goals/GoalReadiness.tsx";
import { useShowTargets } from "../retention-targets.ts";
import "./home.css";

/** "14 January", or "14 January 2028" when the year is not this one. */
export function shortDay(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return day;
  const thisYear = Number(today.slice(0, 4));
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "long", ...(y === thisYear ? {} : { year: "numeric" }) });
}

/** The counts under a line, in words. */
export function countsOf(line: GoalProgress, today: string, showTargets: boolean): string {
  if (line.dated !== null) {
    const d = line.dated;
    const ready = showTargets ? `${d.ready} already at ${percentOf(d.target)}` : `${d.ready} ready`;
    return `For ${shortDay(d.date, today)}: ${ready}, ${d.needReviews} need reviews before then, ${d.notStarted} not started`;
  }
  const u = line.undated;
  return u === null ? "" : `${u.started} started, ${u.notStarted} not started`;
}

function ProgressLine({ line, today, showTargets, onOpenGoals }: { line: GoalProgress; today: string; showTargets: boolean; onOpenGoals: () => void }): ReactElement {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const tipId = useId();
  const open = hover || focus;
  const counts = countsOf(line, today, showTargets);
  return (
    <li className="progress-item">
      <button
        type="button"
        className="progress-line"
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setFocus(false);
        }}
        onClick={() => {
          pointAt("goals", "goal", String(line.goalId));
          onOpenGoals();
        }}
      >
        <span className="progress-goal">{line.name}</span>
        <GoalReadiness line={line} />
        <span className="progress-bar" aria-hidden="true">
          <span style={{ width: percentOf(line.readyToday) }} />
        </span>
      </button>
      {open && counts !== "" && (
        <span id={tipId} role="tooltip" className="progress-tip">
          {counts}
        </span>
      )}
    </li>
  );
}

export function ProgressLinesView({ lines, today, showTargets, onOpenGoals }: { lines: readonly GoalProgress[]; today: string; showTargets: boolean; onOpenGoals: () => void }): ReactElement | null {
  if (lines.length === 0) return null;
  return (
    <section className="home-goals" aria-labelledby="home-goals-title">
      <header className="home-goals-head">
        <h2 id="home-goals-title" className="home-goals-title">
          Your goals
        </h2>
        <button type="button" className="settings-default" onClick={onOpenGoals}>
          Open Goals
        </button>
      </header>
      <ul className="progress-lines">
        {lines.map((l) => (
          <ProgressLine key={l.goalId} line={l} today={today} showTargets={showTargets} onOpenGoals={onOpenGoals} />
        ))}
      </ul>
    </section>
  );
}

/** Home's progress lines, one for each goal, in the goals list's order; nothing when there are no goals. */
export function ProgressLines({ onOpenGoals }: { onOpenGoals: () => void }): ReactElement | null {
  const lines = useGoalProgress();
  const [today, setToday] = useState("");
  const showTargets = useShowTargets();
  useEffect(() => {
    const load = (): void => {
      void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
    };
    load();
    return window.otto.onReviewChanged(load);
  }, []);
  return <ProgressLinesView lines={lines} today={today} showTargets={showTargets} onOpenGoals={onOpenGoals} />;
}

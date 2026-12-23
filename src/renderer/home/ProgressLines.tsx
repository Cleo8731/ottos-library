// The progress line of each practice schedule (RD-45): "Interviews · Ready today: 24%", as a tile of its own with a bar for the figure, in the
// "Your schedules" card. Hovering it, or focusing it with the keyboard, shows
// a tooltip with three counts for a schedule with a day ("For 14 January: 18 ready, 42 need reviews before then, 142 not started") or
// two for one without (the user, 2026-12-04: a tooltip, not a line that opens, and no Why). Pressing it opens the schedule.
// Never a count of overdue reviews and no "on track" verdict. With "Show retention targets" on, "18 ready" reads "18 already at 90%".
import { useEffect, useState, type ReactElement } from "react";
import { percentOf } from "../../shared/review.ts";
import type { GoalProgress } from "../../shared/review-session.ts";
import { useHoverTip } from "../HoverNote.tsx";
import { openSchedule } from "../practice/open-schedule.ts";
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

/** The figures under a schedule's name. */
function Readiness({ line }: { line: GoalProgress }): ReactElement {
  return (
    <>
      <span className="progress-figure">Ready today: {percentOf(line.readyToday)}</span>
      {line.lessonsToTake > 0 && <span className="progress-remaining">Lessons to take ({line.lessonsToTake})</span>}
      {line.practiceToReach > 0 && <span className="progress-remaining">Practice to reach ({line.practiceToReach})</span>}
    </>
  );
}

function ProgressLine({ line, today, showTargets }: { line: GoalProgress; today: string; showTargets: boolean }): ReactElement {
  const counts = countsOf(line, today, showTargets);
  const tip = useHoverTip(counts);
  return (
    <li className="progress-item">
      <button
        type="button"
        className="progress-line"
        aria-describedby={counts ? tip.id : undefined}
        {...tip.owner}
        onFocus={(e) => {
          // Tab can scroll a line into view. Let that scroll finish before placing its counts.
          const currentTarget = e.currentTarget;
          requestAnimationFrame(() => {
            if (document.activeElement === currentTarget) tip.owner.onFocus({ currentTarget });
          });
        }}
        onClick={() => openSchedule(line.goalId)}
      >
        <span className="progress-details">
          <span className="progress-name">{line.name}</span>
          <Readiness line={line} />
        </span>
        <span className="progress-bar" aria-hidden="true">
          <span style={{ width: percentOf(line.readyToday) }} />
        </span>
      </button>
      {counts && tip.words}
    </li>
  );
}

export function ProgressLinesView({ lines, today, showTargets }: { lines: readonly GoalProgress[]; today: string; showTargets: boolean }): ReactElement | null {
  if (lines.length === 0) return null;
  return (
    <section className="home-schedules" aria-labelledby="home-schedules-title">
      <header className="home-schedules-head">
        <h2 id="home-schedules-title" className="home-schedules-title">
          Your schedules
        </h2>
        <button type="button" className="settings-default" onClick={() => openSchedule(null)}>
          Open schedules
        </button>
      </header>
      <ul className="progress-lines">
        {lines.map((l) => (
          <ProgressLine key={l.goalId} line={l} today={today} showTargets={showTargets} />
        ))}
      </ul>
    </section>
  );
}

/** Home's progress lines, one for each schedule that is not ended; nothing when there are none. */
export function ProgressLines(): ReactElement | null {
  const [lines, setLines] = useState<GoalProgress[]>([]);
  const [today, setToday] = useState("");
  const showTargets = useShowTargets();
  useEffect(() => {
    const load = (): void => {
      void window.otto.getGoalProgress().then(setLines);
      void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
    };
    load();
    const stops = [window.otto.onReviewChanged(load), window.otto.onPracticeChanged(load), window.otto.onPracticeSchedulesChanged(load)];
    return () => stops.forEach((stop) => stop());
  }, []);
  return <ProgressLinesView lines={lines} today={today} showTargets={showTargets} />;
}

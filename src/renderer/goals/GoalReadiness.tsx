import { useEffect, useState } from "react";
import type { GoalView } from "../../shared/goals.ts";
import { percentOf } from "../../shared/review.ts";
import type { GoalProgress } from "../../shared/review-session.ts";
import "./goals.css";

/** Home and Goals use the same figures. Recheck after a scope, date or level change,
 * without recalculating the whole Library as the user types a description. */
export function useGoalProgress(goals?: readonly GoalView[]): GoalProgress[] {
  const [lines, setLines] = useState<GoalProgress[]>([]);
  const scope = JSON.stringify(goals?.map((g) => [g.id, g.dueDate, g.level, g.subjects, g.scopes]));
  useEffect(() => {
    const load = (): void => { void window.otto.getGoalProgress().then(setLines); };
    load();
    const stopReview = window.otto.onReviewChanged(load);
    const stopPractice = window.otto.onPracticeChanged(load);
    const stopSchedules = window.otto.onPracticeSchedulesChanged(load);
    return () => {
      stopReview();
      stopPractice();
      stopSchedules();
    };
  }, [scope]);
  return lines;
}

export function GoalReadiness({ line }: { line: GoalProgress }) {
  return (
    <>
      <span className="progress-figure">Ready today: {percentOf(line.readyToday)}</span>
      {line.lessonsToTake > 0 && <span className="goal-remaining">Lessons to take ({line.lessonsToTake})</span>}
      {line.practiceToReach > 0 && <span className="goal-remaining">Practice to reach ({line.practiceToReach})</span>}
    </>
  );
}

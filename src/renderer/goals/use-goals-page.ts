// Loads the Goals page (the goals and the subjects' priorities) and saves each change at once. The Goals
// screen uses it once for the whole page; it shows the saved line and the reason a change was refused.
import { useCallback, useEffect, useRef, useState } from "react";
import type { GoalsPage, GoalsResult } from "../../shared/goals.ts";
import type { GoalsActions } from "./GoalsView.tsx";

export interface GoalsPageState {
  /** The page as saved; null until it has loaded. */
  page: GoalsPage | null;
  /** Why the last change was refused; null when it was not. */
  problem: string | null;
  /** True for a moment after a change was saved. */
  saved: boolean;
  actions: GoalsActions;
}

export function useGoalsPage(): GoalsPageState {
  const [page, setPage] = useState<GoalsPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const fade = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    void window.otto.getGoalsPage().then(setPage);
    return () => clearTimeout(fade.current);
  }, []);

  /** Takes the answer to a change: the new page, or the reason the change was refused. */
  const finish = useCallback((result: GoalsResult): void => {
    if (!result.ok) {
      setProblem(result.reason);
      setSaved(false);
      // The page as it stands, so a field that was refused shows what is saved.
      void window.otto.getGoalsPage().then(setPage);
      return;
    }
    setProblem(null);
    setPage(result.page);
    setSaved(true);
    clearTimeout(fade.current);
    fade.current = setTimeout(() => setSaved(false), 2500);
  }, []);

  const actions: GoalsActions = {
    addGoal: (goal) => void window.otto.addGoal(goal).then(finish),
    updateGoal: (id, change) => void window.otto.updateGoal(id, change).then(finish),
    removeGoal: (id) => void window.otto.removeGoal(id).then(finish),
    reorderGoals: (ids) => void window.otto.reorderGoals(ids).then(finish),
    finishGoal: (id) => void window.otto.finishGoal(id).then(finish),
    bringBackGoal: (id) => void window.otto.bringBackGoal(id).then(finish),
    setPriority: (code, priority) => void window.otto.setSubjectPriority(code, priority).then(finish),
    reorderSubjects: (priority, codes) => void window.otto.reorderSubjects(priority, codes).then(finish),
    describe: (request) => window.otto.describeGoalScope(request),
  };
  return { page, problem, saved, actions };
}

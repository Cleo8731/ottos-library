// Loads the Goals page (the goals and the subjects' priorities) and saves each change at once. The Goals
// screen shows a refused edit, while a new goal keeps its own error with its draft.
import { useEffect, useState } from "react";
import type { GoalsPage, GoalsResult } from "../../shared/goals.ts";
import { setFolds } from "../Fold.tsx";
import { forgetLastingUnder } from "../lasting.ts";
import type { GoalsActions } from "./GoalsView.tsx";

/** A later addition can reuse the number of a permanently removed goal. */
export function forgetRemovedGoal(id: number): void {
  setFolds([`goal/${id}`], false);
  forgetLastingUnder(`goal/${id}/`);
  forgetLastingUnder(`goal-${id}/`);
  forgetLastingUnder(`goal-${id}-`);
  forgetLastingUnder(`expired/${id}/`);
}

export interface GoalsPageState {
  /** The page as saved; null until it has loaded. */
  page: GoalsPage | null;
  /** Why the last change was refused; null when it was not. */
  problem: string | null;
  reload(): void;
  actions: GoalsActions;
}

export function useGoalsPage(): GoalsPageState {
  const [page, setPage] = useState<GoalsPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  function reload(): void {
    setProblem(null);
    void window.otto.getGoalsPage().then(setPage, () => setProblem("Your goals and courses could not be loaded."));
  }
  useEffect(reload, []);

  async function change(request: Promise<GoalsResult>, onSuccess?: () => void): Promise<void> {
    const result = await request.catch(() => ({ ok: false as const, reason: "The change could not be saved. Please try again." }));
    if (!result.ok) {
      setProblem(result.reason);
      return;
    }
    setProblem(null);
    setPage(result.page);
    onSuccess?.();
  }

  const actions: GoalsActions = {
    addGoal: async (goal) => {
      const result = await window.otto.addGoal(goal);
      if (result.ok) {
        setProblem(null);
        setPage(result.page);
      }
      return result;
    },
    updateGoal: (id, fields) => change(window.otto.updateGoal(id, fields)),
    removeGoal: (id) => change(window.otto.removeGoal(id), () => forgetRemovedGoal(id)),
    reorderGoals: (ids) => change(window.otto.reorderGoals(ids)),
    finishGoal: (id) => change(window.otto.finishGoal(id)),
    // A goal retired on Home can still have its old editor open in the fold group.
    bringBackGoal: (id) => change(window.otto.bringBackGoal(id), () => setFolds([`goal/${id}`], false)),
    setPriority: (code, priority) => change(window.otto.setSubjectPriority(code, priority)),
    reorderSubjects: (priority, codes) => change(window.otto.reorderSubjects(priority, codes)),
    describe: (request) => window.otto.describeGoalScope(request),
  };
  return { page, problem, reload, actions };
}

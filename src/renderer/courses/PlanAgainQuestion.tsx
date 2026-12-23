// The question before a plan that waits for the yes is thrown away for a new one: a course's plan, its new concepts, or its Practice plan.
import type { ReactNode } from "react";
import { SettingsWindow } from "../SettingsWindow.tsx";

interface Props {
  title: string;
  /** What is lost, and what is kept. */
  children: ReactNode;
  onCancel: () => void;
  onPlanAgain: () => void;
}

export function PlanAgainQuestion({ title, children, onCancel, onPlanAgain }: Props) {
  return (
    <SettingsWindow title={title} size="small" onClose={onCancel}>
      <div className="leave-question">
        <p>{children} A new plan can take half an hour or more.</p>
        <div className="action-row">
          <button type="button" className="quiet" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={onPlanAgain}>
            Plan again
          </button>
        </div>
      </div>
    </SettingsWindow>
  );
}

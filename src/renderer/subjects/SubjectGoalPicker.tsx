// "Which goals does this serve?" on a subject being added (RD-53): a tick for each goal, none ticked, and on Home a
// "New goal" with the same fields as the Goals page, saved only when the subject is. At the first run only
// the goals typed above are offered, and there is no "New goal": the goal box is right there.
import { Plus, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { GOAL_TICK_ABOUT, type GoalFields } from "../../shared/goals.ts";
import { HelpTip } from "../HelpTip.tsx";
import { GoalDating } from "../goals/GoalDating.tsx";
import "../goals/goals.css";

/** A goal a subject can serve. `key` says which goal it is: a goal's id on Home, a goal row's id at the first run. */
export interface GoalChoice {
  key: string;
  text: string;
}

export interface GoalPicker {
  choices: readonly GoalChoice[];
  /** The keys ticked for each subject code. */
  ticked: Readonly<Record<string, readonly string[]>>;
  onTick: (code: string, ticked: string[]) => void;
  /** "New goal"; left out at the first run. */
  newGoals?: {
    drafts: Readonly<Record<string, readonly GoalFields[]>>;
    onChange: (code: string, drafts: GoalFields[]) => void;
    today: string;
    showTargets: boolean;
  };
}

/** True when the picker has anything to show: a goal to tick, or "New goal". */
export const pickerHasContent = (p: GoalPicker | undefined): p is GoalPicker => p !== undefined && (p.choices.length > 0 || p.newGoals !== undefined);

const BLANK: GoalFields = { name: "", description: "", dueDate: null, level: "strong", putFirst: false };

export function SubjectGoalPicker({ code, picker }: { code: string; picker: GoalPicker }) {
  const ticked = picker.ticked[code] ?? [];
  const drafts = picker.newGoals?.drafts[code] ?? [];
  const lastName = useRef<HTMLInputElement>(null);
  const previousCount = useRef(drafts.length);
  useLayoutEffect(() => {
    if (drafts.length > previousCount.current) lastName.current?.focus();
    previousCount.current = drafts.length;
  }, [drafts.length]);
  const setDrafts = (next: GoalFields[]): void => picker.newGoals?.onChange(code, next);
  const changeDraft = (index: number, change: Partial<GoalFields>): void => setDrafts(drafts.map((d, i) => (i === index ? { ...d, ...change } : d)));
  return (
    <div className="subject-goals">
      <h4 className="with-tip">
        Which goals does this serve?
        <HelpTip label="About: a course's goals" tip={GOAL_TICK_ABOUT} />
      </h4>
      {picker.choices.length > 0 && (
        <div className="subject-goal-list">
          {picker.choices.map((g) => (
            <label key={g.key} className="goal-tick">
              <input type="checkbox" checked={ticked.includes(g.key)} onChange={(e) => picker.onTick(code, e.target.checked ? [...ticked, g.key] : ticked.filter((k) => k !== g.key))} />
              <span>{g.text}</span>
            </label>
          ))}
        </div>
      )}
      {drafts.map((d, i) => (
        <div key={i} className="subject-new-goal" role="group" aria-label={`New goal ${i + 1}`}>
          <h5>New goal (saved with this course)</h5>
          <label className="visually-hidden" htmlFor={`new-goal-${code}-${i}`}>
            The new goal's name
          </label>
          <input ref={i === drafts.length - 1 ? lastName : null} type="text" id={`new-goal-${code}-${i}`} value={d.name} placeholder="Name this goal" onChange={(e) => changeDraft(i, { name: e.target.value })} />
          <GoalDating
            idBase={`new-goal-${code}-${i}`}
            dueDate={d.dueDate}
            level={d.level}
            putFirst={d.putFirst}
            today={picker.newGoals?.today ?? ""}
            showTargets={picker.newGoals?.showTargets ?? false}
            onChange={(change) => changeDraft(i, change)}
          />
          <div className="subject-new-goal-actions">
            <button type="button" className="quiet small" onClick={() => setDrafts(drafts.filter((_, j) => j !== i))}>
              <X size={14} strokeWidth={1.5} aria-hidden="true" />
              Remove this goal
            </button>
          </div>
        </div>
      ))}
      {picker.newGoals !== undefined && (
        <button type="button" className="quiet small" onClick={() => setDrafts([...drafts, BLANK])}>
          <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
          New goal
        </button>
      )}
    </div>
  );
}

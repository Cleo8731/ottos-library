// The two choices a practice schedule is made with, as cards side by side: what it is for, and how well prepared the user wants to be. The
// schedule's form and the form of a new course both ask them.
import type { ReactElement, ReactNode } from "react";
import { GOAL_KINDS, KIND_PRESETS, type GoalKind } from "../../shared/goals.ts";
import { GOAL_LEVELS, GOAL_LEVEL_INFO, type GoalLevel } from "../../shared/review.ts";

/** What each level asks of Practice, in the scheduler's own terms (schedule-call.ts). */
export const LEVEL_MEANING: Record<GoalLevel, string> = {
  good: "The core skills, each to a solid middle rung.",
  strong: "Most skills near their top rung, and the whole problems the test most likely asks for.",
  amazing: "Every skill mastered, and the whole problems done.",
};

function Cards<T extends string>({ name, ask, values, value, words, onChange }: { name: string; ask: string; values: readonly T[]; value: T; words: (v: T) => [ReactNode, ReactNode]; onChange: (v: T) => void }): ReactElement {
  return (
    <fieldset className="choice-set">
      <legend>{ask}</legend>
      <div className="choice-cards">
        {values.map((v) => {
          const [title, about] = words(v);
          return (
            <label key={v} className={`choice-card${value === v ? " chosen" : ""}`}>
              <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
              <span>
                <b>{title}</b>
                <span className="muted">{about}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** `name` makes the group's name its own on the page. */
export const KindChoice = ({ name, kind, onChange }: { name: string; kind: GoalKind; onChange: (kind: GoalKind) => void }): ReactElement => (
  <Cards name={name} ask="What are you preparing for?" values={GOAL_KINDS} value={kind} words={(k) => [KIND_PRESETS[k].label, KIND_PRESETS[k].blurb]} onChange={onChange} />
);

export const LevelChoice = ({ name, level, onChange }: { name: string; level: GoalLevel; onChange: (level: GoalLevel) => void }): ReactElement => (
  <Cards name={name} ask="How well prepared do you want to be?" values={GOAL_LEVELS} value={level} words={(l) => [GOAL_LEVEL_INFO[l].label, LEVEL_MEANING[l]]} onChange={onChange} />
);

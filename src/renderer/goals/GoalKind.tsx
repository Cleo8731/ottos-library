// A goal's kind (PD-40). Each preset stays editable.
import { GOAL_KINDS, KIND_PRESETS, type GoalKind } from "../../shared/goals.ts";
import "./goals.css";

interface Props {
  /** Makes this group's ids unique on the page. */
  idBase: string;
  kind: GoalKind;
  onChange: (kind: GoalKind) => void;
}

export function GoalKindPicker({ idBase, kind, onChange }: Props) {
  return (
    <fieldset className="goal-kinds">
      <legend>What kind of goal is this?</legend>
      <div className="goal-kind-choice">
        {GOAL_KINDS.map((k) => (
          <label key={k} className={`goal-level${kind === k ? " chosen" : ""}`}>
            <input type="radio" name={`${idBase}-kind`} value={k} checked={kind === k} onChange={() => onChange(k)} />
            <span>
              <b>{KIND_PRESETS[k].label}</b>
              <span className="muted">{KIND_PRESETS[k].blurb}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

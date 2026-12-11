// A goal's kind (PD-40): Exam, Interview or Other, set out like the three levels. Picking a kind fills in a few settings (an Exam asks for
// its date, all three start at Strong); every filled setting stays on the page and can be changed. What happens after a goal's date
// is the same for every kind, so it is said once, behind the "?" at the question, in the words Home's card will ask it.
import { GOAL_KINDS, KIND_PRESETS, type GoalKind } from "../../shared/goals.ts";
import { HelpTip } from "../HelpTip.tsx";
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
      <legend>
        <span className="goal-legend">
          What kind of goal is this?
          <HelpTip label="About: a goal's date" tip="After a goal's date its extra reviews stop, and Home offers Set new date or Retire goal. A new date brings them back." />
        </span>
      </legend>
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

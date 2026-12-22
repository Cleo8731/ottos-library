// The fields that make a goal dated (RD-46), the same on the Goals page and in "New goal" at "Add a
// subject": a "Has a date" tick that opens the date, "How well do you want to know it by the date?" with its
// three answers in plain words, and "Put it first each day". The owner keeps the values; every change is reported.
import { useEffect, useRef } from "react";
import { GOAL_LEVELS, GOAL_LEVEL_INFO, goalLevelLabel, type GoalLevel } from "../../shared/review.ts";
import { FloatTip } from "../HoverNote.tsx";
import { useLastingIfNamed } from "../lasting.ts";
import "./goals.css";

export interface DatingValue {
  dueDate: string | null;
  level: GoalLevel;
  putFirst: boolean;
}

interface Props extends DatingValue {
  /** Makes this group's ids unique on the page. */
  idBase: string;
  /** The earliest day the user can pick: today. */
  today: string;
  showTargets: boolean;
  /** An Exam asks for its date (PD-40): the date opens when the kind is picked, and the user may still untick it. */
  dateAsked?: boolean;
  /** A stable name for the draft on Goals. On other forms this choice lasts as long as the row. */
  keepAs?: string;
  /** What the date means now, said under it: that it has passed. */
  note?: string | undefined;
  onChange: (change: Partial<DatingValue>) => void;
}

export function GoalDating({ idBase, dueDate, level, putFirst, today, showTargets, dateAsked = false, keepAs, note, onChange }: Props) {
  // "Has a date" can be ticked before a date is picked; the goal stays undated until the date is.
  const [ticked, setTicked] = useLastingIfNamed(keepAs, dueDate !== null || dateAsked);
  const previous = useRef(dateAsked);
  useEffect(() => {
    if (dateAsked && !previous.current) setTicked(true);
    previous.current = dateAsked;
  }, [dateAsked, setTicked]);
  const open = ticked || dueDate !== null;
  return (
    <div className="goal-dating">
      <div className="goal-has-date">
        <span className="with-tip">
          <label className="goal-tick">
            <input
              type="checkbox"
              checked={open}
              onChange={(e) => {
                setTicked(e.target.checked);
                if (!e.target.checked && dueDate !== null) onChange({ dueDate: null });
              }}
            />
            <span>Has a date</span>
          </label>
          <FloatTip label="About: a goal's date" tip="After the date, the goal's extra reviews stop, and Home asks whether to set a new date or retire the goal." />
        </span>
        {open && (
          <>
            <label className="visually-hidden" htmlFor={`${idBase}-date`}>
              The goal's date
            </label>
            <input id={`${idBase}-date`} type="date" min={today} value={dueDate ?? ""} onChange={(e) => onChange({ dueDate: e.target.value === "" ? null : e.target.value })} />
          </>
        )}
      </div>
      {note !== undefined && <p className="goal-date-note">{note}</p>}
      {open && (
        <>
          <fieldset className="goal-levels">
            <legend>How well do you want to know it by the date?</legend>
            <div className="goal-level-choice">
              {GOAL_LEVELS.map((l) => (
                <label key={l} className={`goal-level${level === l ? " chosen" : ""}`}>
                  <input type="radio" name={`${idBase}-level`} value={l} checked={level === l} onChange={() => onChange({ level: l })} />
                  <span>
                    <b>{goalLevelLabel(l, showTargets)}</b>
                    <span className="muted">{GOAL_LEVEL_INFO[l].meaning}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="goal-first with-tip">
            <label className="goal-tick">
              <input type="checkbox" checked={putFirst} onChange={(e) => onChange({ putFirst: e.target.checked })} />
              <span>Put it first each day</span>
            </label>
            <FloatTip label="About: Put it first each day" tip="Its reviews come before the others each day until its date." />
          </div>
        </>
      )}
    </div>
  );
}

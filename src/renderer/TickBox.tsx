// A tick box that can also show a dash. The dash says "some, not all": a section's box when only some of its rows are ticked.
// Pressing a box with a dash ticks it, which ticks every row it stands for.
import { useEffect, useRef, type ReactElement } from "react";

interface Props {
  checked: boolean;
  /** Some of what the box stands for is ticked and some is not; ignored while `checked`. */
  some?: boolean;
  /** The box's name for a screen reader; the words a sighted user reads are the column's heading and the row's name. */
  label: string;
  /** The id of words on the page that say more about the box. */
  describedBy?: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function TickBox({ checked, some = false, label, describedBy, disabled = false, onChange }: Props): ReactElement {
  const box = useRef<HTMLInputElement>(null);
  const dash = some && !checked;
  // The dash is a property of the element, not an attribute, so it is set after each draw.
  useEffect(() => {
    if (box.current !== null) box.current.indeterminate = dash;
  }, [dash]);
  return <input ref={box} className="tick-box" type="checkbox" aria-label={label} aria-describedby={describedBy} aria-checked={dash ? "mixed" : undefined} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
}

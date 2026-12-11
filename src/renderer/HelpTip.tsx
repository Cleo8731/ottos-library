// A small, light "?" in a circle. Hovering it, or reaching it with the keyboard or a tap, shows a short tip beside it.
// It is for a control that can do something its look does not show (two ways to join a pair, moving a page with the
// mouse); a control that explains itself gets no tip and no line of instructions (docs/design-vision.md, section 6).
// The tip is always in the page, hidden by the styles (`.help-tip` in styles.css), so a screen reader reads it as the
// button's description.
import { useId, type ReactElement } from "react";
import { CircleQuestionMark } from "lucide-react";

interface Props {
  /** The tip's words: one or two short sentences. */
  tip: string;
  /** What the tip is about, for a screen reader: "How to join the pairs". */
  label: string;
  /** Where the tip opens: under or over the icon, running from its left edge ("start") or back from its right ("end"). */
  place?: "below-start" | "below-end" | "above-start" | "above-end";
}

export function HelpTip({ tip, label, place = "below-start" }: Props): ReactElement {
  const tipId = useId();
  return (
    <span className="help-tip" data-place={place}>
      {/* Escape puts the tip away for a keyboard user by letting go of the focus. */}
      <button type="button" className="help-tip-button" aria-label={label} aria-describedby={tipId} onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}>
        <CircleQuestionMark size={15} strokeWidth={1.8} aria-hidden="true" />
      </button>
      <span id={tipId} role="tooltip" className="help-tip-text">
        {tip}
      </span>
    </span>
  );
}

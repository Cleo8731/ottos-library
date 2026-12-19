// Formula's window over a written item's text box: a formula built as it is drawn, in MathLive's math field (MathField.tsx). Insert (or
// Enter) puts it into the box as LaTeX between $ signs. The box's text stays the one record of the work: the editor only writes into it,
// so Preview, the judge and the result screen read LaTeX as before, and LaTeX typed straight into the box between $ signs works as it
// always did.
import { useRef, useState, type ReactElement, type RefObject } from "react";
import { Popover } from "../materials/Popover.tsx";
import { MATHLIVE_KEYBOARD, MathField, type MathFieldHandle } from "./MathField.tsx";

interface Props {
  anchor: RefObject<HTMLElement | null>;
  /** The formula's LaTeX as the box holds it: the formula the cursor was in, or the selected text; empty for a new formula. */
  initial: string;
  /** Called with the LaTeX to put in the box; with `initial` itself when the formula was opened and not changed. */
  onInsert: (tex: string) => void;
  onClose: () => void;
  /** The field the formula goes into, where Escape puts the keyboard back. */
  back: () => HTMLElement | null;
}

export function FormulaEditor({ anchor, initial, onInsert, onClose, back }: Props): ReactElement {
  const field = useRef<MathFieldHandle | null>(null);
  /** What the field gave back as soon as it opened: if it still gives that, nothing was changed, and the box keeps its own LaTeX. */
  const opened = useRef("");
  const [failed, setFailed] = useState(false);
  const done = (): void => {
    const mf = field.current;
    if (mf === null) return;
    const now = mf.latex();
    onInsert(now === opened.current ? initial : now);
  };

  return (
    <Popover anchor={anchor} onClose={onClose} className="formula-editor" label="Formula" refocus={back} keepInView={back} alsoInside={MATHLIVE_KEYBOARD}>
      <MathField
        initial={initial}
        autoFocus
        label="Formula"
        // Enter puts the formula in the box; Enter with Alt, Ctrl or Shift is the field's own (Alt+Enter adds a matrix row).
        onKey={(e) => {
          if (e.key !== "Enter" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
          done();
          return true;
        }}
        onReady={(handle) => {
          field.current = handle;
          if (handle === null) setFailed(true);
          else opened.current = handle.latex();
        }}
      />
      <div className="button-row">
        <button type="button" className="quiet" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={failed} onClick={done}>
          Insert
        </button>
      </div>
    </Popover>
  );
}

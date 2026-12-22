// What one file is used for, as the button in its row, and the menu that corrects it (docs/design-rules.md, 0.3, "Named choices,
// each with a line"). The button shows the uses in words. The menu holds a tick box for each use with the one line that says what
// the use does; a file with no box ticked is not used. Before the user saves, the menu says what taking a use away touches (the
// notes that cite the file, the problems read from it), so the fact the choice turns on is beside the choice. Nothing changes
// until Save.
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { MATERIAL_USES, USE_WORDS, type MaterialFile, type MaterialUse, type UsesTouch } from "../../shared/materials.ts";
import { ICON } from "../icons.tsx";
import { Popover } from "./Popover.tsx";

/** A file's uses in words, as its row shows them. */
export function usesWords(file: Pick<MaterialFile, "uses" | "sortedBy">): string {
  if (file.sortedBy === null) return "Not sorted yet";
  return file.uses.length === 0 ? "Not used" : file.uses.map((u) => USE_WORDS[u].name).join(", ");
}

/** "1 note" or "2 notes". */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What saving would touch, one sentence each. */
function touchLines(touch: UsesTouch): string[] {
  const lines: string[] = [];
  if (touch.notes > 0) lines.push(`${count(touch.notes, "note cites", "notes cite")} this file. Only new notes will leave it out.`);
  if (touch.problems > 0) lines.push(`Practice will stop offering ${count(touch.problems, "problem", "problems")} from this file. Your attempts stay with ${touch.problems === 1 ? "it" : "them"}.`);
  if (touch.refine) lines.push("This file won’t be used the next time you refine the plan.");
  return lines;
}

export function UsesMenu({ subject, file }: { subject: string; file: MaterialFile }): ReactElement {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button ref={button} type="button" className={`uses-button${file.uses.length === 0 || file.sortedBy === null ? " is-none" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={`Used for, ${file.name}: ${usesWords(file)}`} onClick={() => setOpen(!open)}>
        <span className="uses-words">{usesWords(file)}</span>
        <ChevronDown {...ICON} size={14} className="uses-chev" />
      </button>
      {open && (
        <Popover rowControls anchor={button} onClose={close} className="uses-menu" label={`What ${file.name} is used for`}>
          <UsesForm subject={subject} file={file} onDone={() => {
            close();
            button.current?.focus({ preventScroll: true });
          }} />
        </Popover>
      )}
    </>
  );
}

/** The boxes and the two buttons. The boxes start as the file is used now. */
function UsesForm({ subject, file, onDone }: { subject: string; file: MaterialFile; onDone: () => void }): ReactElement {
  const [uses, setUses] = useState<readonly MaterialUse[]>(file.uses);
  const [touch, setTouch] = useState<UsesTouch | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const changed = file.sortedBy === null || uses.length !== file.uses.length || uses.some((u) => !file.uses.includes(u));

  // What the change would touch is asked for each time the boxes change.
  useEffect(() => {
    let current = true;
    void window.otto.usesTouch(subject, file.id, [...uses]).then(
      (t) => current && setTouch(t),
      () => current && setProblem("Couldn’t check which notes and problems this would affect. Reopen the menu to try again."),
    );
    return () => {
      current = false;
    };
  }, [subject, file.id, uses]);

  function tick(use: MaterialUse, on: boolean): void {
    setProblem(null);
    setTouch(null);
    // A file is taught from, or it only fills gaps: ticking one unticks the other.
    const other: MaterialUse | null = use === "teach" ? "gaps" : use === "gaps" ? "teach" : null;
    const next = uses.filter((u) => u !== use && !(on && u === other));
    setUses(MATERIAL_USES.filter((u) => next.includes(u) || (on && u === use)));
  }

  async function save(): Promise<void> {
    setSaving(true);
    try {
      const result = await window.otto.setMaterialUses(subject, file.id, [...uses]);
      if (result.ok) onDone();
      else setProblem(result.reason);
    } catch {
      setProblem("Couldn’t save these uses. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const lines = touch === null ? [] : touchLines(touch);
  return (
    <>
      <p className="uses-file">{file.name}</p>
      <ul className="uses-list">
        {MATERIAL_USES.map((use) => (
          <li key={use}>
            <label>
              <input className="tick-box" type="checkbox" disabled={saving} checked={uses.includes(use)} aria-label={USE_WORDS[use].name} aria-describedby={`${id}-${use}`} onChange={(e) => tick(use, e.target.checked)} />
              <span className="uses-name">{USE_WORDS[use].name}</span>
              <span className="uses-line" id={`${id}-${use}`}>
                {USE_WORDS[use].tip}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {lines.length > 0 && (
        <div className="uses-touch" role="status">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
      {problem !== null && (
        <p className="uses-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="uses-buttons">
        <button type="button" className="quiet small" disabled={saving} onClick={onDone}>
          Cancel
        </button>
        <button type="button" className="primary small" disabled={!changed || saving || touch === null} onClick={() => void save()}>
          {saving ? "Saving…" : uses.length === 0 ? "Save as not used" : "Save"}
        </button>
      </div>
    </>
  );
}

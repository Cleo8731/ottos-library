// A goal's name as the title of its section on the Goals page. One click opens a closed goal; the chevron beside the name opens
// and closes it. A click on an open goal's name does nothing, so the first click of a double-click never closes the goal.
// A double-click (or Enter or F2 when the name has the keyboard focus) turns the name into a box to rename it, and a thin
// outline on hover says it can be edited. Enter or leaving the box saves the new name; Escape, or an empty box, keeps the old one.
import { useRef, useState } from "react";

interface Props {
  /** For the box's id, so a label can point at it. */
  idBase: string;
  name: string;
  /** Opens the goal if it is closed, for a single click on its name. */
  onOpen: () => void;
  /** Called when a rename starts, so a closed goal can open as its name is edited. */
  onEditStart: () => void;
  onRename: (name: string) => void;
}

export function GoalTitle({ idBase, name, onOpen, onEditStart, onRename }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  // Set once Enter or Escape has ended the rename, so the blur that follows as the box leaves the page does not end it again.
  const ended = useRef(false);

  const start = (): void => {
    ended.current = false;
    setDraft(name);
    onEditStart();
  };
  const finish = (save: boolean): void => {
    if (draft === null || ended.current) return;
    ended.current = true;
    const next = draft.trim();
    if (save && next !== "" && next !== name) onRename(next);
    setDraft(null);
  };

  if (draft !== null) {
    return (
      <>
        <label className="visually-hidden" htmlFor={`${idBase}-name`}>
          The goal's name
        </label>
        <input
          type="text"
          id={`${idBase}-name`}
          className="goal-title goal-title-input"
          value={draft}
          // The box takes the focus with the old name selected, so typing replaces it.
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") finish(true);
            else if (e.key === "Escape") finish(false);
          }}
        />
      </>
    );
  }
  return (
    <span
      className="goal-title goal-title-text"
      role="button"
      tabIndex={0}
      aria-label={`${name}. Press Enter to rename it.`}
      onClick={(e) => {
        if (e.detail <= 1) onOpen();
      }}
      onDoubleClick={start}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "F2") {
          e.preventDefault();
          start();
        }
      }}
    >
      {name}
    </span>
  );
}

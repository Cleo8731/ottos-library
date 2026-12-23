// How a mark after a sentence opens the window with its evidence, the same for a lesson's mark (learn/Cites.tsx) and a note's
// (library/NoteMarkdown.tsx). The window opens when the pointer rests on the mark a moment or the keyboard reaches it, and closes when
// they leave; a press keeps it open until Close, Escape, a press elsewhere, a scroll of the page or a second press. One window is open
// at a time (panel-store.ts). Drawing and placing the window is EvidencePanel.tsx's.
import { useEffect, useId, useRef, useState, type FocusEvent, type MouseEvent, type RefObject } from "react";
import { useHostWindow } from "../host-window.ts";
import { closePanel, openPanel, useOpenPanel } from "./panel-store.ts";

/** How long the pointer rests on a mark before its window opens, so a pointer crossing a paragraph opens none: the app's delay for words shown on hover (HoverNote.tsx). */
const REST_MS = 250;
/** How long a window the pointer has left stays open, so the pointer can cross the gap between mark and window. */
const GRACE_MS = 150;

/** What the open window needs from its mark. */
export interface EvidenceAnchor {
  panelId: string;
  mark: RefObject<HTMLButtonElement | null>;
  /** Puts the keyboard in the window when it opens: it was opened with Enter or Space. */
  takeFocus: boolean;
  /** Closes the window; `back` puts the keyboard back on the mark, when it was in the window or on the mark. */
  onClose: (back: boolean) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}

/** `onReach` is called when the pointer or the keyboard comes to the mark, before the window opens: the time to read what it will show. */
export function useEvidenceMark(onReach?: () => void) {
  const id = useId();
  const panelId = `${id}panel`;
  const host = useHostWindow();
  const open = useOpenPanel(host) === id;
  /** Kept open by a press, rather than shown while the pointer or the keyboard is on the mark. */
  const [pinned, setPinned] = useState(false);
  const [takeFocus, setTakeFocus] = useState(false);
  const mark = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  /** Set while closing puts the keyboard back on the mark, so that focus does not open the window again. */
  const returning = useRef(false);

  const stay = (): void => host.clearTimeout(timer.current);
  const wait = (then: () => void, ms: number): void => {
    stay();
    timer.current = host.setTimeout(then, ms);
  };
  const show = (keep: boolean, focus = false): void => {
    stay();
    setPinned(keep);
    setTakeFocus(focus);
    openPanel(host, id);
  };
  const hide = (back = false): void => {
    stay();
    closePanel(host, id);
    setPinned(false);
    setTakeFocus(false);
    if (back) {
      returning.current = true;
      mark.current?.focus({ preventScroll: true });
      returning.current = false;
    }
  };
  const leave = (): void => {
    if (!pinned) wait(() => hide(), GRACE_MS);
  };
  useEffect(
    () => () => {
      host.clearTimeout(timer.current);
      closePanel(host, id);
    },
    [host, id],
  );

  return {
    open,
    /** For the element around the mark's button. */
    around: {
      onMouseEnter: (): void => {
        onReach?.();
        if (open) stay();
        else wait(() => show(false), REST_MS);
      },
      onMouseLeave: (): void => (open ? leave() : stay()),
    },
    /** For the mark's button. */
    button: {
      ref: mark,
      "aria-expanded": open,
      "aria-controls": open ? panelId : undefined,
      onFocus: (e: FocusEvent<HTMLButtonElement>): void => {
        if (returning.current || open || !e.currentTarget.matches(":focus-visible")) return;
        onReach?.();
        show(false);
      },
      onBlur: (e: FocusEvent<HTMLButtonElement>): void => {
        const next = e.relatedTarget;
        if (open && !pinned && !(next instanceof host.Node && host.document.getElementById(panelId)?.contains(next) === true)) hide();
      },
      // A press with the mouse keeps the window; Enter or Space (a click with no pointer) also puts the keyboard in it.
      onClick: (e: MouseEvent<HTMLButtonElement>): void => {
        if (open && pinned) return hide();
        onReach?.();
        show(true, e.detail === 0);
      },
    },
    /** For the window. */
    anchor: { panelId, mark, takeFocus, onClose: hide, onPointerEnter: stay, onPointerLeave: leave } satisfies EvidenceAnchor,
  };
}

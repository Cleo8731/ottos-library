// A small box of choices that opens at a button and is drawn against the window, not inside the page, so the box around a table
// never cuts it off. It opens under its button, or over it when there is too little room below (held by its lower edge then, so a
// box that grows or shrinks, such as a search's results, stays against the button); a press outside it, Escape, or a scroll that
// moves the button puts it away. A box that puts text in a field (the symbol picker, the formula window) is placed so the field stays in
// view: under it, or beside it, before it would fall back to covering it (the agent, 2026-12-18). A file's "Used for" menu and its three dots use it, and so does the symbol picker over a Practice
// item's text box. It is drawn in, and listens to, the window its button is in: the app's own, or a pop-out (host-window.ts).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useHostWindow } from "../host-window.ts";

/** The gap between the button and the box, and between the box and the window's edge, in pixels. */
const GAP = 6;

interface Props {
  /** The button the box belongs to. */
  anchor: RefObject<HTMLElement | null>;
  /** Which edge of the button the box lines up with. */
  align?: "start" | "end";
  onClose: () => void;
  className?: string;
  /** What the box is, for a screen reader. */
  label: string;
  /** "menu" for a list of actions; a dialog otherwise. */
  role?: "menu" | "dialog";
  /** Where Escape puts the keyboard back: the field the box puts text in, when it has one; the button otherwise. */
  refocus?: () => HTMLElement | null;
  /** The field the box puts text in, which it leaves in view: it opens under the field, or beside it, when there is room. */
  keepInView?: () => HTMLElement | null;
  /** Parts drawn elsewhere that belong to the box, by a CSS selector (a formula editor's on-screen keyboard): a press on them keeps it open. */
  alsoInside?: string;
  children: ReactNode;
}

export function Popover({ anchor, align = "start", onClose, className, label, role = "dialog", refocus, keepInView, alsoInside, children }: Props): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const host = useHostWindow();
  // Drawn out of sight first, so its size is known before it is placed.
  const [place, setPlace] = useState<CSSProperties>({ left: 0, top: 0, visibility: "hidden" });

  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    if (a === undefined || b === undefined) return;
    const wanted = align === "start" ? a.left : a.right - b.width;
    const left = Math.max(GAP, Math.min(wanted, host.innerWidth - b.width - GAP));
    const field = keepInView?.()?.getBoundingClientRect();
    if (field !== undefined) {
      // Under the field when it fits there; else beside it, on the side with room, level with the button.
      if (host.innerHeight - field.bottom - 2 * GAP >= b.height) return setPlace({ left, top: field.bottom + GAP });
      const top = Math.max(GAP, Math.min(a.top, host.innerHeight - b.height - GAP));
      if (field.left - 2 * GAP >= b.width) return setPlace({ left: field.left - GAP - b.width, top });
      if (host.innerWidth - field.right - 2 * GAP >= b.width) return setPlace({ left: field.right + GAP, top });
    }
    const below = host.innerHeight - a.bottom - GAP;
    if (b.height + GAP <= below || a.top < b.height + 2 * GAP) setPlace({ left, top: Math.max(GAP, Math.min(a.bottom + GAP, host.innerHeight - b.height - GAP)) });
    else setPlace({ left, bottom: host.innerHeight - a.top + GAP });
  }, [anchor, align, host, keepInView]);

  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const at = e.target as Node;
      if (alsoInside !== undefined && at instanceof host.Element && at.closest(alsoInside) !== null) return;
      if (box.current?.contains(at) !== true && anchor.current?.contains(at) !== true) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      onClose();
      (refocus?.() ?? anchor.current)?.focus();
    };
    // Only a scroll that moves the button would leave the box behind: the page's, or that of a pane the button is in. A scroll inside
    // the box, or in a text box beside the button, is not that.
    const onScroll = (e: Event): void => {
      const at = e.target as Node | null;
      if (anchor.current !== null && typeof at?.contains === "function" && at.contains(anchor.current)) onClose();
    };
    // A press is read as it starts, before anything under it can act: a menu inside the box (a formula editor's) takes its item away as
    // it is pressed, and a later "mouse down" would then land on the page behind, as if pressed outside.
    host.document.addEventListener("pointerdown", onDown, true);
    host.document.addEventListener("keydown", onKey);
    host.addEventListener("scroll", onScroll, true);
    host.addEventListener("resize", onClose);
    return () => {
      host.document.removeEventListener("pointerdown", onDown, true);
      host.document.removeEventListener("keydown", onKey);
      host.removeEventListener("scroll", onScroll, true);
      host.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose, host, refocus, alsoInside]);

  return createPortal(
    <div ref={box} className={`pop-box${className === undefined ? "" : ` ${className}`}`} role={role} aria-label={label} style={place}>
      {children}
    </div>,
    host.document.body,
  );
}

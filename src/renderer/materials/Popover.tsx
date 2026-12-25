// A small box of choices that opens at a button and is drawn against the window, not inside the page, so the box around a table
// never cuts it off. It opens under its button, or over it when there is too little room below (held by its lower edge then, so a
// box that grows or shrinks, such as a search's results, stays against the button); a press outside it, Escape, or a scroll that
// takes the button away from it puts it away. A box that puts text in a field (the symbol picker, the formula window) is placed so the field stays in
// view: under it, or beside it, before it would fall back to covering it (the agent, 2026-12-18). A file's "Used for" menu and its three dots use it, and so does the symbol picker over a Practice
// item's text box. It is drawn in, and listens to, the window its button is in: the app's own, or a pop-out (host-window.ts).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useHostWindow } from "../host-window.ts";

/** The gap between the button and the box, and between the box and the window's edge, in pixels. */
const GAP = 6;
/** How far a scroll may move the button before the box is put away, in pixels: a box that comes to rest on a whole row moves by one or two. */
const SCROLL_SLACK = 4;
/** The room a form in a row keeps under itself for the lines a choice in it can add (what a file's change of uses touches), in pixels. */
const ROOM_TO_GROW = 110;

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
  /** A table row's controls take the keyboard while open. Writing tools keep it in the text being edited. */
  rowControls?: boolean;
  /** Where Escape puts the keyboard back: the field the box puts text in, when it has one; the button otherwise. */
  refocus?: () => HTMLElement | null;
  /** The field the box puts text in, which it leaves in view: it opens under the field, or beside it, when there is room. */
  keepInView?: () => HTMLElement | null;
  /** Parts drawn elsewhere that belong to the box, by a CSS selector (a formula editor's on-screen keyboard): a press on them keeps it open. */
  alsoInside?: string;
  children: ReactNode;
}

export function Popover({ anchor, align = "start", onClose, className, label, role = "dialog", rowControls = false, refocus, keepInView, alsoInside, children }: Props): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const host = useHostWindow();
  // The document behind a modal dialog cannot receive clicks or focus.
  const dialog = anchor.current?.closest("dialog[open]");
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
    // A form that grows from its lower edge keeps its tick boxes under the pointer, so it is held by its top with room left below.
    if (rowControls && role === "dialog") {
      return setPlace({ left, top: Math.max(GAP, Math.min(a.bottom + GAP, host.innerHeight - b.height - ROOM_TO_GROW - GAP)) });
    }
    const below = host.innerHeight - a.bottom - GAP;
    if (b.height + GAP <= below || a.top < b.height + 2 * GAP) setPlace({ left, top: Math.max(GAP, Math.min(a.bottom + GAP, host.innerHeight - b.height - GAP)) });
    else setPlace({ left, bottom: host.innerHeight - a.top + GAP });
  }, [anchor, align, host, keepInView, rowControls, role]);

  // The consequences of a change can make the box taller than the room kept for them. Then it moves only as far as needed to
  // keep both ends inside the window.
  const placed = place.visibility !== "hidden";
  useLayoutEffect(() => {
    const el = box.current;
    if (!rowControls || !placed || !el) return;
    const observer = new host.ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.top < GAP || r.bottom > host.innerHeight - GAP) {
        setPlace({ left: r.left, top: Math.max(GAP, Math.min(r.top, host.innerHeight - GAP - r.height)) });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [host, rowControls, placed]);

  // A row's menu takes the keyboard, and so does every box in a modal dialog, where Tab would else go past it.
  useEffect(() => {
    if ((rowControls || dialog) && placed) box.current?.querySelector<HTMLElement>("input:enabled, button:enabled")?.focus({ preventScroll: true });
  }, [rowControls, dialog, placed]);

  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const at = e.target as Node;
      if (alsoInside !== undefined && at instanceof host.Element && at.closest(alsoInside) !== null) return;
      if (box.current?.contains(at) !== true && anchor.current?.contains(at) !== true) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      const arrows = role === "menu" && (e.key === "ArrowDown" || e.key === "ArrowUp");
      if (rowControls && box.current && (arrows || e.key === "Tab")) {
        const choices = [...box.current.querySelectorAll<HTMLElement>("button:enabled, input:enabled")];
        if (choices.length === 0) return;
        e.preventDefault();
        const at = choices.findIndex((c) => c === host.document.activeElement);
        const step = e.shiftKey || e.key === "ArrowUp" ? -1 : 1;
        choices[(at + step + choices.length) % choices.length]?.focus();
        return;
      }
      if (e.key !== "Escape") return;
      if (dialog) e.preventDefault();
      onClose();
      (refocus?.() ?? anchor.current)?.focus();
    };
    // Only a scroll that moves the button would leave the box behind: the page's, or that of a pane the button is in. A scroll inside
    // the box, or in a text box beside the button, is not that.
    const opened = anchor.current?.getBoundingClientRect();
    const onScroll = (e: Event): void => {
      const at = e.target as Node | null;
      if (anchor.current === null || typeof at?.contains !== "function" || !at.contains(anchor.current)) return;
      const is = anchor.current.getBoundingClientRect();
      if (opened === undefined || Math.abs(is.top - opened.top) > SCROLL_SLACK || Math.abs(is.left - opened.left) > SCROLL_SLACK) onClose();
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
  }, [anchor, onClose, host, refocus, alsoInside, role, rowControls, dialog]);

  return createPortal(
    <div ref={box} className={`pop-box${className === undefined ? "" : ` ${className}`}`} role={role} aria-label={label} style={place}>
      {children}
    </div>,
    dialog ?? host.document.body,
  );
}

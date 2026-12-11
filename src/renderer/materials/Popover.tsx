// A small box of choices that opens at a button and is drawn against the window, not inside the page, so the box around a table
// never cuts it off. It opens under its button, or over it when there is too little room below; a press outside it, Escape, or a
// scroll of the page puts it away. A file's "Used for" menu and its three dots use it.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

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
  children: ReactNode;
}

export function Popover({ anchor, align = "start", onClose, className, label, role = "dialog", children }: Props): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  // Drawn out of sight first, so its size is known before it is placed.
  const [place, setPlace] = useState<CSSProperties>({ left: 0, top: 0, visibility: "hidden" });

  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const b = box.current?.getBoundingClientRect();
    if (a === undefined || b === undefined) return;
    const wanted = align === "start" ? a.left : a.right - b.width;
    const left = Math.max(GAP, Math.min(wanted, window.innerWidth - b.width - GAP));
    const below = window.innerHeight - a.bottom - GAP;
    const top = b.height + GAP <= below || a.top < b.height + 2 * GAP ? a.bottom + GAP : a.top - GAP - b.height;
    setPlace({ left, top: Math.max(GAP, Math.min(top, window.innerHeight - b.height - GAP)) });
  }, [anchor, align]);

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const at = e.target as Node;
      if (box.current?.contains(at) !== true && anchor.current?.contains(at) !== true) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      onClose();
      anchor.current?.focus();
    };
    // The page moved under the box, which would be left behind: a scroll inside the box itself is not that.
    const onScroll = (e: Event): void => {
      if (box.current?.contains(e.target as Node) !== true) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={box} className={`pop-box${className === undefined ? "" : ` ${className}`}`} role={role} aria-label={label} style={place}>
      {children}
    </div>,
    document.body,
  );
}

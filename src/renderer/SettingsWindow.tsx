// A page's own settings, in a window of their own over the app (the user, 2026-12-05). The window is centred, about two thirds of
// the app's width, and the page behind it is dimmed while it is open. An X at its top right (or Escape) closes it. It is the
// browser's own modal dialog, so the keyboard stays inside it and the page behind cannot be pressed meanwhile.
// A small window (size "small") is the same window sized to a short choice, such as a Practice item's Skip and Report; a wide
// one (size "wide") is as wide as a page's settings and as tall as the one thing it shows.
import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { useHostWindow } from "./host-window.ts";
import { ICON } from "./icons.tsx";
import { useScrollPlace } from "./scroll-place.ts";
import { WindowButtons } from "./WindowButtons.tsx";
import "./settings-window.css";

interface Props {
  /** The window's title, such as "Practice settings". */
  title: string;
  /** Null while an operation that needs this window is finishing. */
  onClose: (() => void) | null;
  children: ReactNode;
  /** "small": as wide as a short form and as tall as its content, on the window's plain surface. "wide": a settings window's width, as tall as its content. */
  size?: "small" | "wide";
  /** The field the keyboard starts in, where the window is one field to fill in (a course's new name). Without it the window itself takes the focus. */
  startAt?: RefObject<HTMLElement | null>;
  /** What stands at the window's foot, under the part that scrolls: a settings window's Apply and Discard (applying.tsx). */
  foot?: ReactNode;
}

export function SettingsWindow({ title, onClose, children, size, startAt, foot }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // A window opened from a popped-out side stands in the pop-out, which has a title bar of its own.
  const poppedOut = useHostWindow() !== globalThis;
  useEffect(() => {
    const dialog = box.current;
    if (dialog !== null && !dialog.open) {
      dialog.showModal();
      // The window itself takes the focus, not its first button, so the X shows no ring until the keyboard reaches it.
      (startAt?.current ?? dialog).focus();
    }
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={box}
      className={size === undefined ? "settings-window" : `settings-window ${size}`}
      tabIndex={-1}
      aria-labelledby={titleId}
      // The browser can close two stacked dialogs on one Escape. Only the focused dialog
      // should pass the request to its close handler, which may need to ask about changes.
      closedby="none"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
        if ((e.target as Element).closest("dialog") !== e.currentTarget) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) onClose?.();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
    >
      <header className="settings-window-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="settings-window-close" aria-label={`Close ${title.toLowerCase()}`} disabled={onClose === null} onClick={onClose ?? undefined}>
          <X {...ICON} size={18} />
        </button>
      </header>
      <div className="settings-window-body">{children}</div>
      {foot !== undefined && <div className="settings-window-foot">{foot}</div>}
      {/* The page behind a modal dialog cannot be pressed, the window's own buttons included, so the dialog holds a set
          of its own at the same place: the window can still be minimised, maximised and closed. */}
      {!poppedOut && <WindowButtons />}
    </dialog>
  );
}

/**
 * Keeps where the open window was scrolled to for each thing it shows, such as each course of the Library's settings (scroll-place.ts).
 * `inside` is an element in the window's body, which is what scrolls; `place` names what is shown, null while it is not drawn yet.
 */
export function useWindowPlace(inside: RefObject<HTMLElement | null>, place: string | null): void {
  const body = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    body.current = inside.current?.closest<HTMLElement>(".settings-window-body") ?? null;
  });
  useScrollPlace(body, place, { keep: place === null ? undefined : `scroll/${place}` });
}

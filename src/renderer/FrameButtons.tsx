// The three buttons at the left end of the title strip, in line with the window's own three at its right end: one collapses
// the side bar to its icons or expands it again, and two go back and forward through the places the user has been (nav.ts).
// They are the app's one way back, so no page draws a way back of its own. The first button stands over the column of the
// side bar's icons, where it stays whether the side bar is collapsed or not.
import { useEffect, type ReactElement } from "react";
import { ChevronLeft, ChevronRight, PanelLeft } from "lucide-react";
import { goBack, goForward, noteGesture, useNav } from "./nav.ts";
import { setSidebarCollapsed, useSidebarCollapsed } from "./sidebar-store.ts";

/** A mouse's own back and forward buttons, as `MouseEvent.button` numbers them. */
const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;

export function FrameButtons(): ReactElement {
  const { canBack, canForward } = useNav();
  const collapsed = useSidebarCollapsed();

  useEffect(() => {
    // Every press and key stroke is counted before it is acted on, so the list of places can tell one press from the next.
    const count = (): void => noteGesture();
    // A click a script makes (the screenshot tours) comes with no press of its own, so it is counted as one.
    const countScripted = (e: MouseEvent): void => {
      if (!e.isTrusted) noteGesture();
    };
    // Alt with the left or right arrow, and a mouse's own back and forward buttons, move through the places as they do in a browser.
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === "ArrowLeft") goBack();
      else if (e.key === "ArrowRight") goForward();
      else return;
      e.preventDefault();
    };
    const onMouse = (e: MouseEvent): void => {
      if (e.button === MOUSE_BACK) goBack();
      else if (e.button === MOUSE_FORWARD) goForward();
      else return;
      e.preventDefault();
    };
    window.addEventListener("pointerdown", count, true);
    window.addEventListener("keydown", count, true);
    window.addEventListener("click", countScripted, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("pointerdown", count, true);
      window.removeEventListener("keydown", count, true);
      window.removeEventListener("click", countScripted, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, []);

  const side = collapsed ? "Expand the side bar" : "Collapse the side bar";
  return (
    <div className="frame-buttons">
      <button type="button" className="frame-button" aria-label={side} title={side} aria-pressed={collapsed} onClick={() => setSidebarCollapsed(!collapsed)}>
        <PanelLeft aria-hidden="true" />
      </button>
      <button type="button" className="frame-button" aria-label="Back" title="Back" disabled={!canBack} onClick={goBack}>
        <ChevronLeft aria-hidden="true" />
      </button>
      <button type="button" className="frame-button" aria-label="Forward" title="Forward" disabled={!canForward} onClick={goForward}>
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  );
}

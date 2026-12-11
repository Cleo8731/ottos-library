// The window's own three buttons, at the right end of the title strip: minimise, maximise (or restore) and close. The page
// draws them, so each is shaded under the mouse and takes the theme's colours; the main process does what they ask
// (src/main/index.ts). They stand outside the app's tree, over every screen. A settings window (SettingsWindow.tsx)
// holds a second set, since the page behind an open settings window cannot be pressed.
import { useEffect, useState, type ReactElement } from "react";
import type { WindowAction } from "../shared/title-bar.ts";

/** The marks, on a grid of 10 by 10 with a line one unit wide, as Windows draws its own. */
const MARKS = {
  minimise: "M0 5.5h10",
  maximise: "M0.5 0.5h9v9h-9z",
  restore: "M2.5 2.5v-2h7v7h-2M0.5 2.5h7v7h-7z",
  close: "M0.5 0.5l9 9M9.5 0.5l-9 9",
} as const;

export function WindowButtons(): ReactElement | null {
  const [maximised, setMaximised] = useState(false);
  // Only the app's own window on Windows has no title bar of its own; a test page has no bridge.
  const otto = typeof window === "undefined" ? undefined : window.otto;
  const ours = otto?.windowAction !== undefined && navigator.userAgent.includes("Windows");
  useEffect(() => (ours ? otto?.onWindowMaximised(setMaximised) : undefined), [ours, otto]);
  if (!ours) return null;

  const button = (action: WindowAction, label: string, mark: string): ReactElement => (
    <button
      type="button"
      className={action === "close" ? "window-button is-close" : "window-button"}
      // As with Windows' own buttons, the Tab key does not stop here, and a press takes no focus from the page.
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      aria-label={label}
      title={label}
      onClick={() => otto?.windowAction(action)}
    >
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d={mark} />
      </svg>
    </button>
  );
  return (
    <div className="window-buttons">
      {button("minimise", "Minimise", MARKS.minimise)}
      {button("maximise", maximised ? "Restore" : "Maximise", maximised ? MARKS.restore : MARKS.maximise)}
      {button("close", "Close", MARKS.close)}
    </div>
  );
}

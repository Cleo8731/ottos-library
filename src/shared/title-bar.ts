// The window's title bar, shared by the main process (which hides Windows' own bar and does what the window's buttons ask)
// and the page (which draws the strip the user drags the window by, and the three buttons at its right end).

/** The strip's height in screen pixels; the page divides it by its zoom (size-store.ts) so the strip stays this tall. */
export const TITLE_BAR_HEIGHT = 36;

/** What a window button asks for. "maximise" brings a maximised window back to its size before. */
export const WINDOW_ACTIONS = ["minimise", "maximise", "close"] as const;
export type WindowAction = (typeof WINDOW_ACTIONS)[number];

/** True for one of the three actions, the only thing the main process takes from the page's buttons. */
export function isWindowAction(value: unknown): value is WindowAction {
  return typeof value === "string" && (WINDOW_ACTIONS as readonly string[]).includes(value);
}

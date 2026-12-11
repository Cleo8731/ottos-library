// The app looks again by itself, so no page needs a button that asks it to. A page that shows something outside the app (whether Docker
// Desktop runs, whether Git is installed, whether a checking container is there) looks again when the app's window comes back to the
// front, because the user may have installed or started the thing in another window, and every few seconds while it waits for it.
import { useEffect, useRef } from "react";

/**
 * How often a waiting page looks again. Each look is one quick question to a program on this computer (`docker version` answered in
 * 0.22 s, measured 2026-11-30), and a look never starts while the one before it is still out.
 */
export const LOOK_AGAIN_MS = 5000;

/** Calls `look` when the window comes back to the front, and every few seconds while `waiting` is true and the window can be seen. */
export function useLookAgain(look: () => unknown, waiting: boolean): void {
  const latest = useRef(look);
  latest.current = look;
  const out = useRef(false);
  const again = useRef(async (): Promise<void> => {
    if (out.current) return;
    out.current = true;
    try {
      await latest.current();
    } finally {
      out.current = false;
    }
  }).current;
  useEffect(() => {
    const onFocus = (): void => void again();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [again]);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void again();
    }, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [waiting, again]);
}

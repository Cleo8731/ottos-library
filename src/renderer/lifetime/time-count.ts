// The window's count of time for Lifetime stats (core/lifetime.ts says what is counted). The app draws this, not a page, so the count
// goes on from page to page: every TIME_TICK_SECONDS it adds the seconds since its last tick to the page in front, while the window is
// in front, is not hidden, and has had a key, a press, a scroll or a move of the pointer in the last IDLE_AFTER_SECONDS.
import { useEffect, useRef } from "react";
import type { View } from "../../shared/api.ts";
import { IDLE_AFTER_SECONDS, TIME_TICK_SECONDS } from "../../shared/lifetime.ts";

const INPUTS = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"] as const;

export function useTimeCount(view: View): void {
  const shown = useRef(view);
  shown.current = view;
  useEffect(() => {
    let lastInput = Date.now();
    let lastTick = Date.now();
    const touched = (): void => {
      lastInput = Date.now();
    };
    for (const kind of INPUTS) window.addEventListener(kind, touched, { capture: true, passive: true });
    const timer = setInterval(() => {
      const now = Date.now();
      const seconds = (now - lastTick) / 1000;
      lastTick = now;
      if (document.visibilityState !== "visible" || !document.hasFocus() || now - lastInput > IDLE_AFTER_SECONDS * 1000) return;
      void window.otto.countTime(shown.current, seconds);
    }, TIME_TICK_SECONDS * 1000);
    return () => {
      clearInterval(timer);
      for (const kind of INPUTS) window.removeEventListener(kind, touched, { capture: true });
    };
  }, []);
}

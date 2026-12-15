// The window's count of time for Stats (core/lifetime.ts says what is counted). The app draws this, not a page, so the count goes
// on from page to page: every TIME_TICK_SECONDS it adds the seconds since its last tick to the activity under way (a lesson open, a
// Review quiz, a Practice problem), while the window is in front, is not hidden, and has had a key, a press, a scroll or a move of
// the pointer in the last IDLE_AFTER_SECONDS. A page says what is under way with useActivity while it is shown; with nothing under
// way, nothing is counted.
import { useEffect } from "react";
import { IDLE_AFTER_SECONDS, TIME_TICK_SECONDS, type Activity } from "../../shared/lifetime.ts";

const INPUTS = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"] as const;

/** The activities the shown pages have said are under way, newest last; the newest is the one counted. */
const underWay: { activity: Activity; key: symbol }[] = [];

/** Marks `activity` as under way while the calling part is shown (null marks nothing). */
export function useActivity(activity: Activity | null): void {
  useEffect(() => {
    if (activity === null) return;
    const key = Symbol(activity);
    underWay.push({ activity, key });
    return () => {
      const at = underWay.findIndex((u) => u.key === key);
      if (at >= 0) underWay.splice(at, 1);
    };
  }, [activity]);
}

export function useTimeCount(): void {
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
      const activity = underWay.at(-1)?.activity;
      if (activity === undefined || document.visibilityState !== "visible" || !document.hasFocus() || now - lastInput > IDLE_AFTER_SECONDS * 1000) return;
      void window.otto.countActivity(activity, seconds);
    }, TIME_TICK_SECONDS * 1000);
    return () => {
      clearInterval(timer);
      for (const kind of INPUTS) window.removeEventListener(kind, touched, { capture: true });
    };
  }, []);
}

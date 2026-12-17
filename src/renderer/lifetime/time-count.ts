// The window's count of time for Stats (core/lifetime.ts says what is counted). The app draws this, not a page, so the count goes
// on from page to page: every TIME_TICK_SECONDS it adds the seconds since its last tick to the activity under way (a lesson open, a
// Review quiz, a Practice problem, a note being read), while the window that activity is drawn in is in front, is not hidden, and has
// had a key, a press, a scroll or a move of the pointer in the last IDLE_AFTER_SECONDS. A page says what is under way with useActivity
// while it is shown; with nothing under way in the window in front, nothing is counted.
//
// A note can be read in a window of its own (practice/NoteWindow.tsx), which React draws into from the app's window. Its activity
// belongs to that window: it counts while that window is in front, and the keys and moves made there keep the count going.
import { useEffect } from "react";
import { IDLE_AFTER_SECONDS, TIME_TICK_SECONDS, type Activity } from "../../shared/lifetime.ts";
import { useHostWindow } from "../host-window.ts";

const INPUTS = ["keydown", "pointerdown", "pointermove", "wheel", "touchstart"] as const;

/** The activities the shown pages have said are under way, newest last, with the window each is drawn in. */
const underWay: { activity: Activity; key: symbol; host: Window }[] = [];

/** When the user last used a window of the app. */
let lastInput = Date.now();
const touched = (): void => {
  lastInput = Date.now();
};

/** The other windows heard for the user's input, with how many activities under way are drawn in each. */
const heard = new Map<Window, number>();

function hear(host: Window): void {
  heard.set(host, (heard.get(host) ?? 0) + 1);
  if (heard.get(host) === 1) for (const kind of INPUTS) host.addEventListener(kind, touched, { capture: true, passive: true });
}

function stopHearing(host: Window): void {
  const left = (heard.get(host) ?? 1) - 1;
  if (left > 0) {
    heard.set(host, left);
    return;
  }
  heard.delete(host);
  for (const kind of INPUTS) host.removeEventListener(kind, touched, { capture: true });
}

/** Marks `activity` as under way while the calling part is shown (null marks nothing), in the window the part is drawn in. */
export function useActivity(activity: Activity | null): void {
  const host = useHostWindow();
  useEffect(() => {
    if (activity === null) return;
    const key = Symbol(activity);
    const own = host !== window;
    underWay.push({ activity, key, host });
    if (own) hear(host);
    return () => {
      const at = underWay.findIndex((u) => u.key === key);
      if (at >= 0) underWay.splice(at, 1);
      if (own) stopHearing(host);
    };
  }, [activity, host]);
}

/** Whether a window is the one in front and can be seen. */
const inFront = (host: Window): boolean => !host.closed && host.document.visibilityState === "visible" && host.document.hasFocus();

export function useTimeCount(): void {
  useEffect(() => {
    let lastTick = Date.now();
    lastInput = Date.now();
    for (const kind of INPUTS) window.addEventListener(kind, touched, { capture: true, passive: true });
    const timer = setInterval(() => {
      const now = Date.now();
      const seconds = (now - lastTick) / 1000;
      lastTick = now;
      if (now - lastInput > IDLE_AFTER_SECONDS * 1000) return;
      // The newest activity of the window in front is the one counted.
      const activity = underWay.findLast((u) => inFront(u.host))?.activity;
      if (activity !== undefined) void window.otto.countActivity(activity, seconds);
    }, TIME_TICK_SECONDS * 1000);
    return () => {
      clearInterval(timer);
      for (const kind of INPUTS) window.removeEventListener(kind, touched, { capture: true });
    };
  }, []);
}

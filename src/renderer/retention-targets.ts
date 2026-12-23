// Whether the screens put a retention target's number beside the words that stand for it (Settings > Advanced >
// "Show retention targets", RD-56). Every screen that shows a schedule's level, a priority or a skip notice reads it
// with `useShowTargets()`; Settings tells the others at once when the user changes it.
import { useSyncExternalStore } from "react";

let shown = false;
let loaded = false;
const listeners = new Set<() => void>();

/** Records the setting and tells every screen that reads it. */
export function setShowTargets(on: boolean): void {
  loaded = true;
  if (on === shown) return;
  shown = on;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // The first screen to ask reads the saved setting.
  if (!loaded && typeof window !== "undefined") {
    loaded = true;
    void window.otto.getAdvanced().then((o) => setShowTargets(o.showRetentionTargets));
  }
  return () => listeners.delete(listener);
}

/** True when "Show retention targets" is on. Off until the saved setting has been read. */
export function useShowTargets(): boolean {
  return useSyncExternalStore(subscribe, () => shown, () => false);
}

// Whether the side bar is collapsed to its icons. It is kept in the window's local storage, the way the theme and the size
// are (theme-store.ts): it is how this computer shows the app, not part of the study record. The choice is also set as the
// `data-sidebar` attribute on the page's root, so the stylesheet draws the frame from it (styles.css). Storage can be missing
// or refuse a write; the choice then lasts until the window closes.
import { useSyncExternalStore } from "react";

const KEY = "otto.sidebar";
const COLLAPSED = "collapsed";

let collapsed = false;
const listeners = new Set<() => void>();

function apply(): void {
  document.documentElement.dataset["sidebar"] = collapsed ? COLLAPSED : "open";
}

/** Reads the kept choice and sets it on the page, before anything is drawn. */
export function loadSidebar(): void {
  try {
    collapsed = window.localStorage.getItem(KEY) === COLLAPSED;
  } catch {
    collapsed = false;
  }
  apply();
}

export function setSidebarCollapsed(next: boolean): void {
  if (next === collapsed) return;
  collapsed = next;
  try {
    window.localStorage.setItem(KEY, next ? COLLAPSED : "open");
  } catch {
    // The choice is a convenience; without storage the side bar starts expanded next time.
  }
  apply();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const read = (): boolean => collapsed;

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

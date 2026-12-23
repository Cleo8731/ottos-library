// Which citation's evidence panel is open: one at a time in each window of the app, so opening a mark closes any other panel, in a
// note, a lesson, a conversation or a question's "Answer from". A note in a window of its own leaves the app's window as it is.
import { useSyncExternalStore } from "react";
import type { Host } from "../host-window.ts";

const openIds = new Map<Host, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(): void {
  for (const listener of listeners) listener();
}

/** Opens this mark's panel, closing any other in its window. */
export function openPanel(host: Host, id: string): void {
  if (openIds.get(host) === id) return;
  openIds.set(host, id);
  changed();
}

/** Closes this mark's panel, if it is the one open. */
export function closePanel(host: Host, id: string): void {
  if (openIds.get(host) !== id) return;
  openIds.delete(host);
  changed();
}

/** The id of the mark whose panel is open in this window; null when none is (and always while the page is drawn outside a window, in tests). */
export function useOpenPanel(host: Host): string | null {
  return useSyncExternalStore(
    subscribe,
    () => openIds.get(host) ?? null,
    () => null,
  );
}

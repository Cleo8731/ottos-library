// Which citation's evidence panel is open: one at a time across the whole window, so opening a mark closes any other panel, in a
// lesson, a conversation or a question's "Answer from".
import { useSyncExternalStore } from "react";

let openId: string | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: string | null): void {
  if (next === openId) return;
  openId = next;
  for (const listener of listeners) listener();
}

/** Opens this mark's panel, closing any other. */
export const openPanel = (id: string): void => set(id);

/** Closes this mark's panel, if it is the one open. */
export function closePanel(id: string): void {
  if (openId === id) set(null);
}

/** The id of the mark whose panel is open; null when none is (and always while the page is drawn outside a window, in tests). */
export function useOpenPanel(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => openId,
    () => null,
  );
}

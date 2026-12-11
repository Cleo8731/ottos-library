// Keeps the choice to show which model wrote a text in the window's local storage, which a byline reads as it
// draws. Storage can be missing or refuse a write, so every access is guarded and the choice then lasts
// only until the window closes.
import { DEFAULT_SHOW_BYLINE, parseShowByline } from "./reading-prefs.ts";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The choice is a convenience; without storage the next start uses the default.
  }
}

const BYLINE_KEY = "otto.reading.byline";

/** The choice as last saved in this window; it answers when storage is missing or refused the write. */
let bylineShown = DEFAULT_SHOW_BYLINE;
const bylineListeners = new Set<() => void>();

/** Whether the byline shows under a text a model wrote (off by default). */
export function loadShowByline(): boolean {
  const stored = read(BYLINE_KEY);
  return stored === null ? bylineShown : parseShowByline(stored);
}

/** Remembers the byline choice and tells every byline on the page, so an open page follows it at once. */
export function saveShowByline(shown: boolean): void {
  bylineShown = shown;
  write(BYLINE_KEY, shown ? "1" : "0");
  for (const listener of bylineListeners) listener();
}

/** For `useSyncExternalStore`: calls `listener` after every `saveShowByline`; the returned function stops it. */
export function subscribeShowByline(listener: () => void): () => void {
  bylineListeners.add(listener);
  return () => {
    bylineListeners.delete(listener);
  };
}

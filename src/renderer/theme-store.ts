// Keeps the chosen theme in the window's local storage and sets it as the `data-theme` attribute on
// the page's root, so one set of component CSS serves both themes (styles.css). The theme is kept the
// way the size and the side bar's fold are kept (size-store.ts, sidebar-state.ts): it is
// a choice about how this computer shows the app, not part of the study record. Storage can be missing
// or refuse a write, so every access is guarded and the choice then lasts only until the window closes.
import { DEFAULT_THEME, parseTheme, type ThemeId } from "./theme-prefs.ts";

const KEY = "otto.theme";

export function loadTheme(): ThemeId {
  try {
    return parseTheme(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/** Sets the attribute on the root; the stylesheet and the Library's graph (which reads the colours from the page) follow it. */
export function applyTheme(theme: ThemeId = DEFAULT_THEME): void {
  document.documentElement.dataset["theme"] = theme;
  // The graph draws on a canvas and cannot follow a stylesheet by itself; it listens for this.
  window.dispatchEvent(new CustomEvent("otto-theme-changed", { detail: theme }));
}

/** Remembers the choice and applies it at once. */
export function saveTheme(theme: ThemeId): void {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // The choice is a convenience; without storage the next start uses the default.
  }
  applyTheme(theme);
}

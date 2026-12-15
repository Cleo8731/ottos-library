// Keeps the chosen theme and the choice of light or dark in the window's local storage, and sets them as the `data-theme`
// and `data-scheme` attributes on the page's root, so one set of component CSS serves both themes in both (styles.css).
// They are kept the way the size and the side bar's fold are kept (size-store.ts, sidebar-state.ts): a choice about how this
// computer shows the app, not part of the study record. Storage can be missing or refuse a write, so every access is guarded
// and the choice then lasts only until the window closes.
import { DEFAULT_SCHEME, DEFAULT_THEME, parseScheme, parseTheme, schemeFor, type Scheme, type SchemeChoice, type ThemeId } from "./theme-prefs.ts";

const KEY = "otto.theme";
const SCHEME_KEY = "otto.scheme";
/** Windows' own light or dark, as the page sees it. */
const WINDOWS_DARK = "(prefers-color-scheme: dark)";

export function loadTheme(): ThemeId {
  try {
    return parseTheme(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

/**
 * Sets the attribute on the root; the stylesheet follows it, and so do the Library's graph and a note's figures, which read
 * the colours from the page.
 */
export function applyTheme(theme: ThemeId = DEFAULT_THEME): void {
  document.documentElement.dataset["theme"] = theme;
  told();
}

/** The graph draws on a canvas and a figure is a picture: neither follows a stylesheet by itself, so both listen for this. */
function told(): void {
  window.dispatchEvent(new CustomEvent("otto-theme-changed", { detail: document.documentElement.dataset["theme"] }));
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

export function loadScheme(): SchemeChoice {
  try {
    return parseScheme(window.localStorage.getItem(SCHEME_KEY));
  } catch {
    return DEFAULT_SCHEME;
  }
}

/** Whether Windows is set to dark now; light where the page cannot tell. */
function windowsDark(): boolean {
  return window.matchMedia?.(WINDOWS_DARK).matches ?? false;
}

let current: SchemeChoice = DEFAULT_SCHEME;
/** The window whose Windows setting is listened to: one listener for the page's life, however often the choice changes. */
let followed: Window | null = null;

/**
 * Draws the choice: light or dark on the root (`data-scheme`), and tells the main process, so that a window Windows frames
 * matches. A choice of "system" follows Windows from then on: when the user changes Windows' setting, the app changes with it.
 */
export function applyScheme(choice: SchemeChoice = DEFAULT_SCHEME): Scheme {
  current = choice;
  window.otto?.windowScheme(choice);
  if (followed !== window) {
    followed = window;
    window.matchMedia?.(WINDOWS_DARK).addEventListener("change", () => {
      if (current === "system") draw(schemeFor(current, windowsDark()));
    });
  }
  const scheme = schemeFor(choice, windowsDark());
  draw(scheme);
  return scheme;
}

function draw(scheme: Scheme): void {
  if (document.documentElement.dataset["scheme"] === scheme) return;
  document.documentElement.dataset["scheme"] = scheme;
  told();
}

/** Remembers the choice and applies it at once. */
export function saveScheme(choice: SchemeChoice): void {
  try {
    window.localStorage.setItem(SCHEME_KEY, choice);
  } catch {
    // As for the theme: without storage the next start uses the default.
  }
  applyScheme(choice);
}

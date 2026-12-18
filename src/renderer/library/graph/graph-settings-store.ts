// Keeps the graph's settings in the window's local storage, the way the theme is kept (theme-store.ts): they are a choice about
// how this computer shows the graph, not part of the study record. Storage can be missing or refuse a write, so every access is
// guarded and the settings then last only until the window closes.
import { DEFAULT_SETTINGS, parseSettings, sanitizeSettings, type GraphSettings } from "./graph-settings.ts";

const KEY = "otto.graph-settings";

/** The window event sent after each change, with the settings as kept, so an open graph follows the Library settings window. */
export const GRAPH_SETTINGS_CHANGED = "otto-graph-settings-changed";

export function loadGraphSettings(): GraphSettings {
  try {
    return parseSettings(window.localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Remembers the settings, and returns them as they were kept (each value held to its slider). */
export function saveGraphSettings(settings: GraphSettings): GraphSettings {
  const clean = sanitizeSettings(settings);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(clean));
  } catch {
    // The choice is a convenience; without storage the next start uses the defaults.
  }
  window.dispatchEvent(new CustomEvent<GraphSettings>(GRAPH_SETTINGS_CHANGED, { detail: clean }));
  return clean;
}

/**
 * Shows settings on an open graph without keeping them: the Library settings window's change while it waits for Apply, and the kept
 * settings again on Discard (applying.tsx).
 */
export function showGraphSettings(settings: GraphSettings): void {
  window.dispatchEvent(new CustomEvent<GraphSettings>(GRAPH_SETTINGS_CHANGED, { detail: sanitizeSettings(settings) }));
}

/** Puts every setting back to its default and remembers that. */
export function resetGraphSettings(): GraphSettings {
  return saveGraphSettings({ ...DEFAULT_SETTINGS });
}

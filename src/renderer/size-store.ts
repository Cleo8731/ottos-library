// Keeps the chosen size (Small, Default or Large) in the window's local storage and applies it: the
// page zoom, and the reading column's width as the `--read-measure` variable on the page's root. The size is
// kept the way the theme is (theme-store.ts): it is a choice about how this computer shows the app, not part
// of the study record. Storage can be missing or refuse a write, so every access is guarded and the choice
// then lasts only until the window closes.
import { TITLE_BAR_HEIGHT } from "../shared/title-bar.ts";
import { DEFAULT_SIZE, SIZES, measureCss, parseSize, type SizeId } from "./size-prefs.ts";

const KEY = "otto.size";

export function loadSize(): SizeId {
  try {
    return parseSize(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_SIZE;
  }
}

/**
 * Zooms the whole page and sets the reading column's width and the title strip's height. The zoom goes through the preload's `setPageZoom` (Electron's
 * `webFrame.setZoomFactor`), which a test page without the preload does not have.
 */
export function applySize(size: SizeId = DEFAULT_SIZE): void {
  document.documentElement.style.setProperty("--read-measure", measureCss(size));
  // The strip and the window's buttons on it keep Windows' own size at every zoom, so they are set in unzoomed pixels.
  document.documentElement.style.setProperty("--title-bar-h", `${TITLE_BAR_HEIGHT / SIZES[size].zoom}px`);
  window.otto?.setPageZoom(SIZES[size].zoom);
}

/** Remembers the choice and applies it at once. */
export function saveSize(size: SizeId): void {
  try {
    window.localStorage.setItem(KEY, size);
  } catch {
    // The choice is a convenience; without storage the next start uses the default.
  }
  applySize(size);
}

// The one reading choice left in Settings, as plain values: whether the small "Written by Opus 5.5 · 2 Dec 2026"
// line shows under a text a model wrote. Nothing here touches the page or the browser's storage, so a test
// can run it; reading-store.ts does the storing. The reading font, text size and column width are not
// choices: lessons and notes use the theme's own reading font and size (--theme-read-font and --theme-read-size
// in styles.css), and the size choice (size-prefs.ts) sets the column width and zooms the page.

/** Whether the byline shows: off until the user turns it on in Settings. */
export const DEFAULT_SHOW_BYLINE = false;

/** The stored choice for the byline: only "1" means on; a missing or unknown value is the default (off). */
export function parseShowByline(stored: string | null | undefined): boolean {
  return stored === "1" ? true : stored === "0" ? false : DEFAULT_SHOW_BYLINE;
}

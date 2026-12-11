// The app's two themes as plain values: their names, what each is for, and the reading of whatever
// was stored. Nothing here touches the page or the browser's storage, so a test can run it;
// theme-store.ts does the storing. The values of each theme's colours, type and shapes are in styles.css,
// under the matching `data-theme` attribute on the page's root.

export const THEMES = {
  workbench: { label: "Glass Workbench", blurb: "Cool and tidy: a pale field, one light glass panel, plain sans-serif headings and one blue accent." },
  "reading-room": { label: "Reading Room", blurb: "Warm paper for long reading: Newsreader titles, thin lines, one green accent, and a colour for each of the five modes." },
} as const;
export type ThemeId = keyof typeof THEMES;
/** The order the Theme page offers them in: the default first. */
export const THEME_ORDER: readonly ThemeId[] = ["reading-room", "workbench"];

/** The theme the app shows until the user chooses one: Reading Room (the user, 2026-12-10). */
export const DEFAULT_THEME: ThemeId = "reading-room";

/** The stored theme, or the default when it is missing or not one of the two. */
export function parseTheme(stored: string | null | undefined): ThemeId {
  return THEME_ORDER.find((t) => t === stored) ?? DEFAULT_THEME;
}

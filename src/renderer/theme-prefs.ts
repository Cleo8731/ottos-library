// The app's two themes, and whether they are drawn light or dark, as plain values: their names, what each is for, and the
// reading of whatever was stored. Nothing here touches the page or the browser's storage, so a test can run it;
// theme-store.ts does the storing. The values of each theme's colours, type and shapes are in styles.css, under the
// matching `data-theme` attribute on the page's root, and its dark colours under `data-scheme="dark"` beside it.
import { isSchemeChoice, SCHEME_CHOICES, type SchemeChoice } from "../shared/scheme.ts";

export type { SchemeChoice };

export const THEMES = {
  workbench: { label: "Glass Workbench", blurb: "Cool glass, sans-serif headings and blue accents." },
  "reading-room": { label: "Reading Room", blurb: "Warm paper, serif headings and a colour for each study mode." },
} as const;
export type ThemeId = keyof typeof THEMES;
/** Every theme the stylesheets hold, the default first. */
export const THEME_ORDER: readonly ThemeId[] = ["reading-room", "workbench"];
/**
 * The themes the app can wear now. Glass Workbench is set aside for a while (the user, 2026-12-22): many of its screens have fallen
 * behind Reading Room's. Its colours and rules stay in the stylesheets, and a choice of it stays stored, so adding it here brings it back.
 */
export const OFFERED_THEMES: readonly ThemeId[] = ["reading-room"];

/** The theme the app shows until the user chooses one: Reading Room (the user, 2026-12-10). */
export const DEFAULT_THEME: ThemeId = "reading-room";

/** The stored theme, or the default when it is missing or not one the app can wear now. */
export function parseTheme(stored: string | null | undefined): ThemeId {
  return OFFERED_THEMES.find((t) => t === stored) ?? DEFAULT_THEME;
}

/**
 * Light or dark: each theme has both. "system" follows Windows' own setting (Settings > Personalization > Colors), and changes
 * when it does; it is the choice of an app in which none was made, as the design vision has it (docs/design-vision.md).
 */
export const SCHEMES: Record<SchemeChoice, { label: string }> = {
  system: { label: "Same as Windows" },
  light: { label: "Light" },
  dark: { label: "Dark" },
};
/** The light or dark that is drawn: a choice of "system" becomes one of these. */
export type Scheme = Exclude<SchemeChoice, "system">;
export const SCHEME_ORDER: readonly SchemeChoice[] = SCHEME_CHOICES;
export const DEFAULT_SCHEME: SchemeChoice = "system";

/** The stored choice, or the default when it is missing or not one of the three. */
export function parseScheme(stored: string | null | undefined): SchemeChoice {
  return isSchemeChoice(stored) ? stored : DEFAULT_SCHEME;
}

/** What is drawn for a choice, given whether Windows is set to dark now. */
export function schemeFor(choice: SchemeChoice, windowsDark: boolean): Scheme {
  if (choice === "system") return windowsDark ? "dark" : "light";
  return choice;
}

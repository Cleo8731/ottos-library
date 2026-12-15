// Light or dark, shared by the page (which draws the look in it and keeps the choice: renderer/theme-store.ts) and the main
// process (which tells Windows, so that the frame of a window Windows draws, such as a pop-out, matches).

/** The three choices: "system" follows Windows' own setting and changes when it does. */
export const SCHEME_CHOICES = ["system", "light", "dark"] as const;
export type SchemeChoice = (typeof SCHEME_CHOICES)[number];

/** True for one of the three choices, the only thing the main process takes from the page about it. */
export function isSchemeChoice(value: unknown): value is SchemeChoice {
  return typeof value === "string" && (SCHEME_CHOICES as readonly string[]).includes(value);
}

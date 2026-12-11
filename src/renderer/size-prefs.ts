// The app's three sizes as plain values: their names, how far each zooms the whole page, how wide each
// sets the reading column, and the reading of whatever was stored. Nothing here touches the page or the
// browser's storage, so a test can run it; size-store.ts does the storing and the applying.

/**
 * The three sizes, in one table. `zoom` is the page zoom factor (the same as Ctrl and plus in a browser: every font, space and
 * box scales together, so a theme's own proportions hold). `measure` is the width of the reading column of lessons, notes and
 * Review, in characters (`ch`, the width of a "0"; with the reading fonts 70 ch holds about 84 letters and spaces). Small keeps
 * Default's line, so a line holds as many words, only smaller; Large holds fewer (64 ch, about 78), because larger text read
 * from further away suits a shorter line. These numbers are the place to tune.
 */
export const SIZES = {
  small: { label: "Small", blurb: "Smaller text and spacing; more fits on the screen.", zoom: 0.9, measure: 70 },
  default: { label: "Default", blurb: "The theme's own sizes.", zoom: 1, measure: 70 },
  large: { label: "Large", blurb: "Larger text and spacing, easier to read from further away.", zoom: 1.15, measure: 64 },
} as const;
export type SizeId = keyof typeof SIZES;
export const SIZE_ORDER: readonly SizeId[] = ["small", "default", "large"];

export const DEFAULT_SIZE: SizeId = "default";

/** The stored size, or the default when it is missing or not one of the three. */
export function parseSize(stored: string | null | undefined): SizeId {
  return SIZE_ORDER.find((s) => s === stored) ?? DEFAULT_SIZE;
}

/** The reading column's width as the stylesheet reads it (`--read-measure`). */
export function measureCss(size: SizeId): string {
  return `${SIZES[size].measure}ch`;
}

// How dark a day of Stats' calendar is drawn. The shades are relative to the user's own average day (the user, 2026-12-16, after
// Anki's Review Heatmap add-on, which shades a day by its reviews against the average of the days with reviews, at 1/8 to 4 times
// it). The calendar has four shades past the empty square, so its three bounds are half the average day, the average and one and a
// half times it: a day under half the average is the lightest, a day past one and a half times it the darkest.
//
// The average is taken over every day of the record with time in the view shown, so each view (All activity, Learn, ...) is shaded
// against its own days, and a shade means the same in every year shown. The bounds are whole minutes, rounded to 5 from 15 minutes up,
// so the key can say them in plain numbers, and the shading follows the same numbers the key says.

/** Each bound as a part of the average day. */
const BOUND_FACTORS = [0.5, 1, 1.5];

/**
 * The average day the bounds are drawn from is never taken as less than this, so the first few days, or a view used for a few
 * minutes at a time, do not paint a short day dark. Anki's add-on does the same with 20 reviews. With it, the smallest bounds are 5,
 * 10 and 15 minutes.
 */
export const LEAST_AVERAGE_MINUTES = 10;

/** The three bounds, in whole minutes, for days that held these seconds (the days with none are left out of the average). */
export function shadeBounds(daySeconds: readonly number[]): number[] {
  const studied = daySeconds.filter((s) => s > 0);
  const average = studied.length === 0 ? 0 : studied.reduce((sum, s) => sum + s, 0) / studied.length / 60;
  const base = Math.max(LEAST_AVERAGE_MINUTES, average);
  const bounds: number[] = [];
  for (const factor of BOUND_FACTORS) {
    const minutes = factor * base;
    const rounded = minutes >= 15 ? Math.round(minutes / 5) * 5 : Math.round(minutes);
    bounds.push(Math.max(rounded, (bounds.at(-1) ?? 0) + 1));
  }
  return bounds;
}

/** A day's shade: 0 for no time, then 1 to 4 by the bounds it reaches. */
export function shadeOf(seconds: number, bounds: readonly number[]): number {
  if (seconds <= 0) return 0;
  return 1 + bounds.filter((minutes) => seconds >= minutes * 60).length;
}

/** The key's words for each shade, in minutes: "0", "Under 20", "20–39", "40–59", "60+". */
export function shadeWords(bounds: readonly number[]): string[] {
  const words = ["0", `Under ${bounds[0] ?? 0}`];
  for (let i = 1; i < bounds.length; i += 1) {
    const from = bounds[i - 1] ?? 0;
    const to = (bounds[i] ?? 0) - 1;
    words.push(to > from ? `${from}–${to}` : String(from));
  }
  words.push(`${bounds.at(-1) ?? 0}+`);
  return words;
}

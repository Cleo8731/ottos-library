// Study days as numbers, for the memory model and the plan. A study day is a "YYYY-MM-DD" string
// (src/core/study-day.ts); the model counts whole days between two of them, so a day becomes the number
// of days since 1970-01-01. The arithmetic is on the calendar date alone, with no time zone.

const MS_PER_DAY = 86_400_000;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The day number of a "YYYY-MM-DD" study day. Throws on a string that is not a date. */
export function dayNumber(day: string): number {
  const m = DAY.exec(day);
  if (m === null) throw new Error(`Not a study day: ${day}`);
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(ms)) throw new Error(`Not a study day: ${day}`);
  return Math.round(ms / MS_PER_DAY);
}

/** The "YYYY-MM-DD" study day of a day number. */
export function dayString(n: number): string {
  return new Date(n * MS_PER_DAY).toISOString().slice(0, 10);
}

/** The study day `days` after `day` (before, when negative). */
export function addDays(day: string, days: number): string {
  return dayString(dayNumber(day) + days);
}

/** The weekday of a study day, 0 = Sunday to 6 = Saturday, as `study_time` keeps it. */
export function weekdayOf(day: string): number {
  return new Date(dayNumber(day) * MS_PER_DAY).getUTCDay();
}

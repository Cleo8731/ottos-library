// The study day (R20): the day runs from 4 a.m. to 4 a.m., so a session from 11 p.m.
// to 1 a.m. counts as one day. A time before 4 a.m. on the clock belongs to the day
// before.

/** The hour of the clock at which a new study day starts. */
export const DAY_STARTS_AT_HOUR = 4;

/**
 * The study day of a moment, as a date string "YYYY-MM-DD".
 *
 * The rule reads the clock on the wall (what the user sees on their computer), not a
 * count of hours, so it stays right on the days the clocks change. `timeZone` is an IANA
 * name such as "America/New_York"; left out, the computer's own time zone is used.
 */
export function studyDayOf(at: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    ...(timeZone === undefined ? {} : { timeZone }),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const year = get("year");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  // Date.UTC does the calendar arithmetic (month ends, leap days); no time zone is involved.
  const calendarDay = new Date(Date.UTC(year, month - 1, hour < DAY_STARTS_AT_HOUR ? day - 1 : day));
  return calendarDay.toISOString().slice(0, 10);
}

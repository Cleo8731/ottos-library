const WORDS: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

/** A study day as the computer's own calendar day; null when it is not written "YYYY-MM-DD". */
function dateOf(day: string): Date | null {
  const [y, m, d] = day.split("-").map(Number);
  return y === undefined || m === undefined || d === undefined ? null : new Date(y, m - 1, d);
}

// A study day, "2027-01-14", as the user reads it: "14 January 2027" in their own language and order.
export function formatDay(day: string): string {
  return dateOf(day)?.toLocaleDateString(undefined, WORDS) ?? day;
}

/** A run of days as the user reads it, with what the two days share said once: "14 – 18 January 2027" in their own language and order. */
export function formatDays(first: string, last: string): string {
  const from = dateOf(first);
  const to = dateOf(last);
  return from === null || to === null ? `${first} to ${last}` : new Intl.DateTimeFormat(undefined, WORDS).formatRange(from, to);
}

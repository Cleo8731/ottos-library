// Stats' numbers in words, shared by the page, its calendar and its pies.
import type { Activity } from "../../shared/lifetime.ts";

export const ACTIVITY_LABEL: Record<Activity, string> = {
  lesson: "In lessons",
  review: "Answering Review questions",
  practice: "Working on Practice problems",
  reading: "Reading notes",
  conversation: "In conversations",
  reteach: "In re-teaches",
};

/** A count as it is read: "1,284", and "3.4 million" from a million on. */
export function count(n: number): string {
  if (n >= 1_000_000) return new Intl.NumberFormat("en", { notation: "compact", compactDisplay: "long", maximumFractionDigits: 1 }).format(n);
  return Math.round(n).toLocaleString("en");
}

/**
 * A length of time as it is read: "45 min", "3 h 20 min", "2 days 4 h"; "0 min" for none and "Under 1 min" for a few seconds. Only
 * whole minutes count, so a day of 9 min 45 s reads "9 min", as the calendar's "Under 10" shade says.
 */
export function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds > 0 && minutes === 0 ? "Under 1 min" : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days} days` : `${days} days ${hours % 24} h`;
}

/** "1 lesson", "3 lessons". */
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

/**
 * A share as a percentage with at most `digits` decimals and no trailing zeros: "62.37%", "50%". Only none is "0%" and only all is
 * "100%": a sliver is "<0.01%" and all but a sliver ">99.99%".
 */
export function share(part: number, whole: number, digits = 2): string {
  if (whole <= 0) return "—";
  const p = (part / whole) * 100;
  const least = 10 ** -digits;
  if (p > 0 && p < least) return `<${least}%`;
  if (p < 100 && p > 100 - least) return `>${new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(100 - least)}%`;
  return `${new Intl.NumberFormat("en", { maximumFractionDigits: digits }).format(p)}%`;
}

// ---- Study days, "YYYY-MM-DD", as whole days since 1970 in UTC, so stepping a day never meets a change of the clocks ----

export const dayIndex = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
export const dayOfIndex = (n: number): string => new Date(n * 86_400_000).toISOString().slice(0, 10);
/** 0 = Sunday. */
export const weekdayOf = (n: number): number => new Date(n * 86_400_000).getUTCDay();

const asDate = (day: string): Date => new Date(`${day}T12:00:00Z`);

/** "Tuesday, December 15, 2026", in the user's own language and order. */
export const longDay = (day: string): string => asDate(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "Jan", in the user's own language. */
export const shortMonth = (day: string): string => asDate(day).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" });

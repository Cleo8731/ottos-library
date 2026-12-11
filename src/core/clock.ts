// The time source. Code that stamps a row takes a Clock, so tests can fix the time.
export type Clock = () => Date;

export const systemClock: Clock = () => new Date();

/** A time as the text the database keeps: ISO 8601 in UTC, which sorts in time order. */
export function timestamp(at: Date): string {
  return at.toISOString();
}

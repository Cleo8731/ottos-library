// The log of errors that no feature handles as its own, for one run of the app: a handler of the window's request that
// threw, an error in the page, a promise nobody waited for. Each is saved to the events log (kind "app_error").
//
// - The same error may come many times in one run (a handler the page asks every second, an error at each drawing of
//   a page). It is saved the first time; its later times are counted, and the counts are saved when the app closes
//   (kind "app_error_repeats"), so a loop of one error cannot fill the study record.
// - Errors that come before the study record is open (on the set-up and update screens) wait and are saved once it is.
import type { Clock } from "./clock.ts";
import { systemClock } from "./clock.ts";
import type { StudyDb } from "./db.ts";
import { errorFacts, logError, logEvent } from "./events.ts";

interface Seen {
  place: string;
  message: string;
  times: number;
}

export class ErrorLog {
  private db: StudyDb | undefined;
  private readonly seen = new Map<string, Seen>();
  private waiting: { place: string; error: unknown; at: Date }[] = [];
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  /** The study record is open: saves what waited, and saves each new error as it comes. */
  open(db: StudyDb): void {
    this.db = db;
    for (const w of this.waiting) logError(db, w.place, w.error, () => w.at);
    this.waiting = [];
  }

  /** Takes one error. `place` says where it happened, in a few words. */
  report(place: string, error: unknown): void {
    const { message } = errorFacts(error);
    const key = `${place}\n${message}`;
    const before = this.seen.get(key);
    if (before !== undefined) {
      before.times += 1;
      return;
    }
    this.seen.set(key, { place, message, times: 1 });
    if (this.db === undefined) {
      this.waiting.push({ place, error, at: this.clock() });
      return;
    }
    // The log never adds an error of its own to the one it was given: a row that cannot be saved is printed.
    try {
      logError(this.db, place, error, this.clock);
    } catch (e) {
      console.error(`[errors] ${place}:`, error, "(not saved:", e, ")");
    }
  }

  /** The app is closing: saves how many times each repeated error came, then lets go of the study record. */
  close(): void {
    if (this.db === undefined) return;
    const repeats = [...this.seen.values()].filter((s) => s.times > 1);
    if (repeats.length > 0) logEvent(this.db, "app_error_repeats", { repeats }, this.clock);
    this.db = undefined;
  }
}

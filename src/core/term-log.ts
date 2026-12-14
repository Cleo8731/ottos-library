// The lines a long piece of work prints, kept by the main process for its terminal box (shared/terminal.ts), so a page that is left
// and opened again shows the same lines. They are kept for as long as the app runs: the study record does not hold them.
import { systemClock, timestamp, type Clock } from "./clock.ts";
import type { TermLine, TermTone } from "../shared/terminal.ts";

export class TermLogs<K> {
  private readonly logs = new Map<K, TermLine[]>();
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  /** Starts a new log for this key: the lines of an earlier piece of work go. */
  start(key: K): void {
    this.logs.set(key, []);
  }

  /** Adds a line under the others. */
  add(key: K, text: string, tone: TermTone = "out"): void {
    const lines = this.logs.get(key) ?? [];
    lines.push({ at: timestamp(this.clock()), text, tone });
    this.logs.set(key, lines);
  }

  /** The lines of the latest piece of work for this key, oldest first; null when there was none since the app started. */
  of(key: K): TermLine[] | null {
    const lines = this.logs.get(key);
    return lines === undefined ? null : [...lines];
  }
}

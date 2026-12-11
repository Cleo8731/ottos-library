// What runs in the background for the conversation and the re-teach (RD-37, RD-39, RD-40, RD-48): the Teacher's turns,
// the assessment, and the re-teach. The window never waits on a call: it asks for the screen again whenever this says
// something changed, and sees the explanation so far, then the finished turn.
//
// A sitting has at most one thing running. When a call fails for a reason trying again will not fix (signed out, an
// account problem, a usage limit, Claude unreachable, a refused answer, a timeout), the step stops, what was done stays
// saved, and the window shows a notice saying why, with a button to take it up again. A dropped connection (the call
// layer's outcome "error") retries a turn once by itself.
import type { Clock } from "../clock.ts";
import { logEvent } from "../events.ts";
import { systemClock } from "../clock.ts";
import { writeProbeTurn, type ProbeDeps, type TurnResult } from "./probe.ts";
import { writeReteach } from "./reteach.ts";

/**
 * A turn is started this many times by itself: the first, and one more after a passing failure (a dropped connection or a
 * crashed process). The design says a dropped turn is retried once (RD-37); a turn is short, so the retry costs little. A
 * refusal, a timeout or an outage would meet the same wall, so none of those is tried again, and the re-teach, which takes
 * as long as a lesson, is never started again by itself.
 */
export const TURN_TRIES = 2;

export type Phase = "turn" | "reteach";

/** What is running for a sitting, or what stopped it. */
export interface RunState {
  phase: Phase;
  /** The explanation so far, while a turn is being written. */
  text: string;
  /** Why it stopped, when it did; null while it runs. */
  failure: string | null;
}

interface Run extends RunState {
  settled: Promise<void>;
}

export interface ConversationDeps extends ProbeDeps {
  /** Told when something the window shows changed on its own (more of a turn, a turn finished, a call failed). */
  onChange?: () => void;
}

export class ConversationRunner {
  private readonly o: ConversationDeps;
  private readonly clock: Clock;
  private readonly runs = new Map<number, Run>();
  /** Runs that were let go (by "Teach me now") and have not come back yet; their results are thrown away. */
  private readonly letGo = new Set<Promise<void>>();

  constructor(options: ConversationDeps) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
  }

  /** What is running or has stopped for the sitting; undefined when nothing is. */
  state(sessionId: number): RunState | undefined {
    const run = this.runs.get(sessionId);
    return run === undefined ? undefined : { phase: run.phase, text: run.text, failure: run.failure };
  }

  /** Drops what a stopped step remembers (its notice), when the sitting is left. */
  forget(sessionId: number): void {
    if (this.runs.get(sessionId)?.failure != null) this.runs.delete(sessionId);
  }

  /** Resolves when nothing is running (tests wait on this). */
  async idle(): Promise<void> {
    while (this.letGo.size > 0 || [...this.runs.values()].some((r) => r.failure === null)) await Promise.all([...this.letGo, ...[...this.runs.values()].map((r) => r.settled)]);
  }

  /** Writes the Teacher's next turn. If it is the assessment, the re-teach is written straight after. Does nothing while one is running. */
  startTurn(sessionId: number): void {
    this.start(sessionId, "turn");
  }

  /** Writes the re-teach of a finished conversation (and its assessment first, after "Teach me now"). Does nothing while one is running. */
  startReteach(sessionId: number): void {
    this.start(sessionId, "reteach");
  }

  /**
   * "Teach me now": whatever is being written is let go (its result is thrown away when it comes back, as a turn cut off
   * is), and the re-teach is written from what was found so far.
   */
  replaceWithReteach(sessionId: number): void {
    const old = this.runs.get(sessionId);
    if (old !== undefined && old.failure === null) {
      this.letGo.add(old.settled);
      void old.settled.finally(() => this.letGo.delete(old.settled));
    }
    this.runs.delete(sessionId);
    this.start(sessionId, "reteach");
  }

  private start(sessionId: number, phase: Phase): void {
    const running = this.runs.get(sessionId);
    if (running !== undefined && running.failure === null) return;
    const run: Run = { phase, text: "", failure: null, settled: Promise.resolve() };
    this.runs.set(sessionId, run);
    const changed = (): void => this.o.onChange?.();
    run.settled = this.execute(sessionId, run, changed);
    changed();
  }

  /** True while this is still the sitting's run (a "Teach me now" may have replaced it). */
  private current(sessionId: number, run: Run): boolean {
    return this.runs.get(sessionId) === run;
  }

  private async execute(sessionId: number, run: Run, changed: () => void): Promise<void> {
    const fail = (message: string): void => {
      if (!this.current(sessionId, run)) return;
      run.failure = message;
      logEvent(this.o.db, "conversation_stopped", { sessionId, phase: run.phase, message }, this.clock);
      changed();
    };
    try {
      if (run.phase === "turn") {
        const turn = await this.turnWithRetry(sessionId, run, changed);
        if (!this.current(sessionId, run)) return;
        if (!turn.ok) return fail(turn.message);
        if (turn.discarded === true) return;
        // The conversation ended with its assessment: its re-teach is written next, with no press.
        if (turn.ended) run.phase = "reteach";
      }
      if (run.phase === "reteach") {
        changed();
        const written = await writeReteach(this.o, sessionId);
        if (!this.current(sessionId, run)) return;
        if (!written.ok) return fail(written.message);
      }
      this.runs.delete(sessionId);
      changed();
    } catch (e) {
      // A bug or a full disk: the step stops with its notice, the window is not left waiting.
      fail(`The step stopped: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async turnWithRetry(sessionId: number, run: Run, changed: () => void): Promise<TurnResult> {
    for (let tries = 1; ; tries++) {
      const turn = await writeProbeTurn(this.o, sessionId, "turn", (soFar) => {
        if (!this.current(sessionId, run)) return;
        run.text = soFar;
        changed();
      });
      // A dropped connection or a crashed process is tried once more by itself; nothing else is.
      if (!turn.ok && turn.outcome === "error" && tries < TURN_TRIES && this.current(sessionId, run)) {
        run.text = "";
        continue;
      }
      return turn;
    }
  }
}

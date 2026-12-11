// The memory model (RD-1 to RD-6): FSRS-7 through ts-fsrs 6.0.0 at its default settings, with the
// forgetting-speed number θ read on top. Nothing else in the app talks to ts-fsrs; swapping the model
// later changes only this file (R33).
//
// The model answers four questions:
//   - `recallOn`: the chance the user would get a concept's question right on a day;
//   - `dueDay`: the first day that chance is at or below a target;
//   - `afterAnswer`: the state after a pass or a miss;
//   - `startMemory`: the state a finished lesson starts.
//
// A concept's state is never saved: `rebuildMemory` works it out from the lesson's start day and the
// concept's answers whenever it is needed. Every review is a whole study day apart (no short-term learning
// steps), so a state carries only the day it last moved. Days are day numbers (`days.ts`).
//
// θ (RD-5) says whether the user forgets faster or slower than FSRS's defaults assume: recall is read
// at t × e^θ days instead of t days. The state updates are FSRS's own and never depend on θ, so a state
// rebuild does not need it. θ moves by one Kalman step after each answer that moves the model.
import { FSRS7Model, FSRS7_DEFAULT_WEIGHTS, FSRS7_MODEL_BOUNDS, curve, type FSRS7State } from "ts-fsrs/models/fsrs-7";

const model = FSRS7Model.create({ config: { weights: FSRS7_DEFAULT_WEIGHTS } });

/** The ratings FSRS knows; Review uses two of them (RD-3): a pass is Good, a miss is Again. Practice's upkeep also uses Hard (PD-21). */
const GOOD = 3;
const AGAIN = 1;
const RATING_VALUE = { again: 1, hard: 2, good: 3 } as const;
export type Rating = keyof typeof RATING_VALUE;

/** FSRS-7's longest interval, 36,500 days: a due day never lies further out than this. */
export const LONGEST_INTERVAL_DAYS = FSRS7_MODEL_BOUNDS.sMax;

export type MemoryState = Readonly<FSRS7State>;

/** What the model holds about one concept: FSRS's state, the day it last moved, and whether that move was a miss. */
export interface ConceptMemory {
  readonly state: MemoryState;
  /** The day number of the lesson or answer that last moved the state. */
  readonly moved: number;
  /** The last move was a miss: the concept is due the next day, as a relearning review (RD-10). */
  readonly relearn: boolean;
}

export type AnswerResult = "pass" | "miss";

/** One answer that may move a concept, in the order it was given. */
export interface MemoryEvent {
  day: number;
  result: AnswerResult;
}

/** The state a finished lesson starts: it counts as a rating of Good on the lesson's day (RD-2). */
export function startMemory(day: number): ConceptMemory {
  return { state: model.step({ memoryState: null, rating: GOOD, elapsedDays: 0 }), moved: day, relearn: false };
}

/**
 * The state after an answer on `day`: a pass is rated Good and a miss Again, with FSRS's own recall at the
 * days since the last move (RD-3). Only a concept's first answer of a day moves it; an answer on the day it
 * last moved returns it as it was.
 */
export function afterAnswer(memory: ConceptMemory, day: number, result: AnswerResult): ConceptMemory {
  return afterRating(memory, day, result === "pass" ? "good" : "again");
}

/**
 * The state after a result rated Again, Hard or Good on `day`, with the same rule as `afterAnswer`: only the first result of a day moves it.
 * Practice's upkeep rates a pass after hints Hard (PD-21).
 */
export function afterRating(memory: ConceptMemory, day: number, rating: Rating): ConceptMemory {
  if (day <= memory.moved) return memory;
  const state = model.step({ memoryState: memory.state, rating: RATING_VALUE[rating], elapsedDays: day - memory.moved });
  return { state, moved: day, relearn: rating === "again" };
}

/** The concept's state from its lesson's day and its answers, which must be in the order they were given. */
export function rebuildMemory(startDay: number, answers: readonly MemoryEvent[]): ConceptMemory {
  return answers.reduce((memory, a) => afterAnswer(memory, a.day, a.result), startMemory(startDay));
}

/**
 * The recall on a day, 0 to 1: FSRS's curve at the days since the last move times e^θ. On the day the concept
 * moved it reads 1, since a second answer that day is no evidence of memory (RD-3).
 */
export function recallOn(memory: ConceptMemory, day: number, theta = 0): number {
  const days = day - memory.moved;
  return days <= 0 ? 1 : model.forgettingCurve(memory.state, days * Math.exp(theta));
}

/**
 * The first day, at least a day after the last move, on which recall is at or below `target` (RD-10). After a
 * miss it is the next day. Never further out than FSRS-7's longest interval.
 */
export function dueDay(memory: ConceptMemory, target: number, theta = 0): number {
  if (memory.relearn) return memory.moved + 1;
  const scale = Math.exp(theta);
  const below = (days: number): boolean => model.forgettingCurve(memory.state, days * scale) <= target;
  // FSRS's own interval is a good first guess: it is the day at θ = 0.
  let low = 0;
  let high = Math.min(LONGEST_INTERVAL_DAYS, Math.max(1, Math.ceil(model.nextInterval(memory.state, target) / scale)));
  while (!below(high)) {
    if (high >= LONGEST_INTERVAL_DAYS) return memory.moved + LONGEST_INTERVAL_DAYS;
    low = high;
    high = Math.min(LONGEST_INTERVAL_DAYS, high * 2);
  }
  // Recall falls as days pass, so the first day at or below the target is found by halving.
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (below(mid)) high = mid;
    else low = mid;
  }
  return memory.moved + high;
}

// ---- θ, the forgetting speed (RD-5) -------------------------------------------------------

/** Figures from this app's first version (inventory R-7): the variance θ starts with, its drift a day, and the bound on θ. */
export const THETA_START_VARIANCE = 0.5;
export const THETA_DRIFT_PER_DAY = 0.01;
export const THETA_BOUND = 4;
/** The step keeps the predicted recall this far from 0 and 1, so one answer cannot make the filter certain. */
const RECALL_EDGE = 1e-4;

export interface ForgettingFit {
  theta: number;
  variance: number;
  /** The day number of the last answer that moved θ; null before the first. */
  steppedDay: number | null;
}

/** θ before any answer: 0 (FSRS's defaults hold), with the starting variance. */
export const START_FIT: ForgettingFit = { theta: 0, variance: THETA_START_VARIANCE, steppedDay: null };

const clamp = (x: number, low: number, high: number): number => Math.min(high, Math.max(low, x));

/**
 * One Kalman step on θ for an answer that moved the concept (a standard way to update a running estimate
 * from noisy evidence). `before` is the concept's state as it stood before the answer. The variance first
 * grows by the drift for the days since the last step; the answer is read as evidence against the recall
 * the model predicted at the current θ, and θ moves by the prediction's miss times how much the recall
 * depends on θ, less as evidence builds up.
 */
export function fitStep(fit: ForgettingFit, before: ConceptMemory, day: number, result: AnswerResult): ForgettingFit {
  const grown = fit.variance + (fit.steppedDay === null ? 0 : THETA_DRIFT_PER_DAY * (day - fit.steppedDay));
  const tau = (day - before.moved) * Math.exp(fit.theta);
  const c = curve(FSRS7_DEFAULT_WEIGHTS, tau, before.state);
  const raw = c.retrievability;
  const p = clamp(raw, RECALL_EDGE, 1 - RECALL_EDGE);
  // The recall's slope in θ: its slope in days times the days.
  const slope = p === raw ? c.derivative * tau : 0;
  const q = p * (1 - p);
  const variance = 1 / (1 / grown + (slope * slope) / q);
  const theta = clamp(fit.theta + (variance * ((result === "pass" ? 1 : 0) - p) * slope) / q, -THETA_BOUND, THETA_BOUND);
  return { theta, variance, steppedDay: day };
}

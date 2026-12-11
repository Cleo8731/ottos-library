// θ, the forgetting-speed number, kept once a study day (RD-5). The memory model's own state is never saved;
// θ and its variance are saved at the start of each study day in `memory_fit`. During the day, code takes the
// morning's θ and replays the day's answers, so a reading in the afternoon includes the morning's answers
// and a correction ("The key is wrong") can replay from the morning of the answer's day (RD-36).
//
// A step needs each answer's concept state as it stood before the answer. Those states do not depend on θ, so
// they come from the concepts' records (history.ts), and the whole replay is one pass over the answers.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { dayNumber, dayString } from "./days.ts";
import { loadHistories, movesOf, type ConceptHistory, type Move } from "./history.ts";
import { fitStep, START_FIT, type ForgettingFit } from "./memory.ts";

/** Every move of every concept in the order it happened. */
function allMoves(histories: ReadonlyMap<string, ConceptHistory>): Move[] {
  return [...histories.values()].flatMap(movesOf).sort((a, b) => a.dayNumber - b.dayNumber || a.answerId - b.answerId);
}

/** θ after these moves, starting from `start`. */
export function replayFit(start: ForgettingFit, moves: readonly Move[]): ForgettingFit {
  return moves.reduce((fit, m) => fitStep(fit, m.before, m.dayNumber, m.result), start);
}

interface FitRow {
  study_day: string;
  theta: number;
  variance: number;
  stepped_day: string | null;
}

const fromRow = (r: FitRow): ForgettingFit => ({ theta: r.theta, variance: r.variance, steppedDay: r.stepped_day === null ? null : dayNumber(r.stepped_day) });

/**
 * θ and its variance at the start of a study day, saved the first time the day asks for them: the newest
 * earlier morning's fit moved by every answer since (all answers, when there is none).
 */
export function morningFit(db: StudyDb, day: string, histories: ReadonlyMap<string, ConceptHistory> = loadHistories(db), clock: Clock = systemClock): ForgettingFit {
  const saved = db.prepare("SELECT study_day, theta, variance, stepped_day FROM memory_fit WHERE study_day = ?").get(day) as FitRow | undefined;
  if (saved !== undefined) return fromRow(saved);
  const earlier = db.prepare("SELECT study_day, theta, variance, stepped_day FROM memory_fit WHERE study_day < ? ORDER BY study_day DESC LIMIT 1").get(day) as FitRow | undefined;
  const from = earlier === undefined ? null : earlier.study_day;
  const moves = allMoves(histories).filter((m) => m.day < day && (from === null || m.day >= from));
  const fit = replayFit(earlier === undefined ? START_FIT : fromRow(earlier), moves);
  db.prepare("INSERT INTO memory_fit (study_day, theta, variance, stepped_day, saved_at) VALUES (?, ?, ?, ?, ?)").run(
    day,
    fit.theta,
    fit.variance,
    fit.steppedDay === null ? null : dayString(fit.steppedDay),
    timestamp(clock()),
  );
  return fit;
}

/** θ now: the morning's fit moved by the answers already given today. */
export function currentFit(db: StudyDb, day: string, histories: ReadonlyMap<string, ConceptHistory> = loadHistories(db), clock: Clock = systemClock): ForgettingFit {
  const morning = morningFit(db, day, histories, clock);
  return replayFit(morning, allMoves(histories).filter((m) => m.day >= day));
}

/**
 * Forgets the saved fits of the days after `day`, so the next reading replays from the morning of `day`. It is
 * what a correction does after it takes an answer out (RD-36): the answer's own morning is still right.
 */
export function dropFitsAfter(db: StudyDb, day: string): void {
  db.prepare("DELETE FROM memory_fit WHERE study_day > ?").run(day);
}

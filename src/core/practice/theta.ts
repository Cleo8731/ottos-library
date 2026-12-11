// Practice's own forgetting speed θ (PD-21): fitted from upkeep results only, starting where Review's starts (`START_FIT`), the same
// way Review fits its own (review/fit.ts): the day's morning fit is saved in `practice_theta`, and the day's results move it on from there.
// The user's word ("I know this") is never a result, so it is not in the fit. A result that moved an entry's FSRS state keeps the state it
// moved from, so the fit can be worked again from the results alone.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { dayNumber, dayString } from "../review/days.ts";
import { fitStep, START_FIT, type ForgettingFit } from "../review/memory.ts";
import { movingResults } from "./items.ts";

interface Move {
  day: string;
  before: Parameters<typeof fitStep>[1];
  result: "pass" | "miss";
}

/** Every upkeep result that moved an entry, in the order it happened: Hard and Good are passes, Again is a miss. */
function allMoves(db: StudyDb): Move[] {
  return movingResults(db).map((m) => ({ day: m.studyDay, before: m.before, result: m.rating === "again" ? "miss" : "pass" }));
}

const replay = (start: ForgettingFit, moves: readonly Move[]): ForgettingFit => moves.reduce((fit, m) => fitStep(fit, m.before, dayNumber(m.day), m.result), start);

interface FitRow {
  study_day: string;
  theta: number;
  variance: number;
  stepped_day: string | null;
}

const fromRow = (r: FitRow): ForgettingFit => ({ theta: r.theta, variance: r.variance, steppedDay: r.stepped_day === null ? null : dayNumber(r.stepped_day) });

/** θ and its variance at the start of a study day, saved the first time the day asks: the newest earlier morning's fit moved by every result since. */
export function practiceMorningFit(db: StudyDb, day: string, clock: Clock = systemClock): ForgettingFit {
  const saved = db.prepare("SELECT study_day, theta, variance, stepped_day FROM practice_theta WHERE study_day = ?").get(day) as FitRow | undefined;
  if (saved !== undefined) return fromRow(saved);
  const earlier = db.prepare("SELECT study_day, theta, variance, stepped_day FROM practice_theta WHERE study_day < ? ORDER BY study_day DESC LIMIT 1").get(day) as FitRow | undefined;
  const moves = allMoves(db).filter((m) => m.day < day && (earlier === undefined || m.day >= earlier.study_day));
  const fit = replay(earlier === undefined ? START_FIT : fromRow(earlier), moves);
  db.prepare("INSERT INTO practice_theta (study_day, theta, variance, stepped_day, saved_at) VALUES (?, ?, ?, ?, ?)").run(
    day,
    fit.theta,
    fit.variance,
    fit.steppedDay === null ? null : dayString(fit.steppedDay),
    timestamp(clock()),
  );
  return fit;
}

/** θ now: the morning's fit moved by the results already given today. */
export function currentPracticeFit(db: StudyDb, day: string, clock: Clock = systemClock): ForgettingFit {
  return replay(practiceMorningFit(db, day, clock), allMoves(db).filter((m) => m.day >= day));
}

// Upkeep of a mastered entry (PD-21): its own FSRS state, built from the climb, and the day it is due. The model is Review's
// (review/memory.ts) at its default settings; Practice keeps the state apart from Review's for the same concept, holds it to the target
// in targets.ts, and fits its own θ (theta.ts).
import { dayNumber, dayString } from "../review/days.ts";
import { afterRating, dueDay, recallOn, startMemory, type ConceptMemory } from "../review/memory.ts";

/**
 * The FSRS state of an entry that has just been mastered, built from its climb (PD-21). Each study day with a clean pass is a Good review
 * on that day; every other climbing day, and Too easy, counts nothing. An entry with no clean-pass day (mastered by Too easy alone, or by a
 * pass after hints with "move up") starts as a new card with one Good review on the day it was mastered. An entry that was sent back down
 * and is mastered again goes on from the state it kept, with the new climb's days added.
 */
export function memoryFromClimb(cleanPassDays: readonly string[], masteredDay: string, kept: ConceptMemory | null): ConceptMemory {
  const days = [...new Set(cleanPassDays)].sort();
  let memory = kept;
  for (const day of days) {
    const n = dayNumber(day);
    memory = memory === null ? startMemory(n) : afterRating(memory, n, "good");
  }
  return memory ?? startMemory(dayNumber(masteredDay));
}

/** The first study day recall falls to `target` for this state at the personal θ. It is never the day the entry last moved. */
export function nextUpkeepDay(memory: ConceptMemory, target: number, theta: number): string {
  return dayString(dueDay(memory, target, theta));
}

/** The recall on a study day at the personal θ (1 on the day the entry last moved). */
export function recallOnDay(memory: ConceptMemory, day: string, theta: number): number {
  return recallOn(memory, dayNumber(day), theta);
}

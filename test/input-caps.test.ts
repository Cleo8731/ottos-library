import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_BACKGROUND } from "../src/shared/background.ts";
import { BACKGROUND_MAX, GOALS_MAX, GOAL_DESCRIPTION_MAX, GOAL_MAX, REFINE_MAX, backgroundTooLong, firstRunTooLong, refineTooLong } from "../src/shared/input-caps.ts";

const goal = (name: string) => ({ name, dueDate: "" });

test("words the user wrote that fit are accepted, and words that are too long are refused with a plain message, never cut", () => {
  assert.equal(firstRunTooLong({ background: { ...NO_BACKGROUND, known: "a".repeat(435) }, goals: [goal("a".repeat(107)), goal("b")], subjects: [{}, {}] }), null);
  assert.match(firstRunTooLong({ background: { ...NO_BACKGROUND, known: "a".repeat(BACKGROUND_MAX + 1) }, goals: [goal("x")], subjects: [] }) ?? "", /“What I already know” is 5,001 characters long.*at most 5,000/);
  assert.match(firstRunTooLong({ background: { known: "", style: "", toward: "" }, goals: [goal("x"), goal("y".repeat(GOAL_MAX + 1))], subjects: [] }) ?? "", /Schedule 2's name is 501 characters/);
  assert.match(firstRunTooLong({ background: NO_BACKGROUND, goals: [{ ...goal("x"), description: "y".repeat(GOAL_DESCRIPTION_MAX + 1) }], subjects: [] }) ?? "", /What schedule 1 covers is 3,001 characters/);
  assert.match(firstRunTooLong({ background: { known: "", style: "", toward: "" }, goals: Array.from({ length: GOALS_MAX + 1 }, () => goal("x")), subjects: [] }) ?? "", /at most 30/);
  // The page Background refuses the same length with the same words, whichever box it is.
  assert.equal(backgroundTooLong({ ...NO_BACKGROUND, toward: "a".repeat(BACKGROUND_MAX) }), null);
  assert.match(backgroundTooLong({ ...NO_BACKGROUND, toward: "a".repeat(BACKGROUND_MAX + 1) }) ?? "", /“What I'm working toward” is 5,001 characters long.*at most 5,000/);
  assert.equal(refineTooLong("a".repeat(REFINE_MAX)), null);
  assert.match(refineTooLong("a".repeat(REFINE_MAX + 1)) ?? "", /at most 4,000/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { ABOUT_ME_MAX, GOALS_MAX, GOAL_MAX, REFINE_MAX, aboutMeTooLong, firstRunTooLong, refineTooLong } from "../src/shared/input-caps.ts";

const goal = (name: string) => ({ name, dueDate: "" });

test("words the user wrote that fit are accepted, and words that are too long are refused with a plain message, never cut", () => {
  assert.equal(firstRunTooLong({ aboutMe: "a".repeat(435), goals: [goal("a".repeat(107)), goal("b")], subjects: [{}, {}] }), null);
  assert.match(firstRunTooLong({ aboutMe: "a".repeat(ABOUT_ME_MAX + 1), goals: [goal("x")], subjects: [] }) ?? "", /About you is 5,001 characters long.*at most 5,000/);
  assert.match(firstRunTooLong({ aboutMe: "", goals: [goal("x"), goal("y".repeat(GOAL_MAX + 1))], subjects: [] }) ?? "", /Goal 2 is 501 characters/);
  assert.match(firstRunTooLong({ aboutMe: "", goals: Array.from({ length: GOALS_MAX + 1 }, () => goal("x")), subjects: [] }) ?? "", /at most 30/);
  // Settings > About you refuses the same length with the same words.
  assert.equal(aboutMeTooLong("a".repeat(ABOUT_ME_MAX)), null);
  assert.match(aboutMeTooLong("a".repeat(ABOUT_ME_MAX + 1)) ?? "", /About you is 5,001 characters long.*at most 5,000/);
  assert.equal(refineTooLong("a".repeat(REFINE_MAX)), null);
  assert.match(refineTooLong("a".repeat(REFINE_MAX + 1)) ?? "", /at most 4,000/);
});

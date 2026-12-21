import type { ActiveReview, EndSummary, HomeReview, ReviewChoice } from "../../src/shared/review-session.ts";

const studyDay = "2026-12-15";
const left = { questions: 0, minutes: 0 };
export const end = (over: Partial<EndSummary> = {}): EndSummary => ({
  sessionId: 9, courseCode: null, courseName: null, kind: "planned", studyDay, today: studyDay, how: "finished",
  answered: 5, right: 4, skipped: 0, earlierReviewed: 0, left, other: left, keepGoing: null, failure: null,
  held: null, reteach: null, planDone: false, ...over,
});

export const choice = (over: Partial<ReviewChoice> = {}): ReviewChoice => ({
  left, ready: 0, writing: 0, held: 0, shown: 0, answeredToday: 0, skippedToday: 0, hadPlan: false, earlier: 0,
  extras: 0, extrasHeld: 0, canKeepGoing: false, failure: null, ...over,
});

export const course = (code: string, order: number, options: Partial<ReviewChoice> = {}) => ({
  code, name: code.toUpperCase(), order, priority: "medium" as const, ...choice(options),
});

export const active = (over: Partial<ActiveReview> = {}): ActiveReview => ({
  sessionId: 9, courseCode: "ab", studyDay, kind: "planned", answered: 1, skipped: 0, step: "quiz", state: "ready",
  number: 2, total: 4, problem: null, concepts: 0, ...over,
});

export const home = (over: Partial<HomeReview> = {}): HomeReview => ({
  studyDay, limitMinutes: 30, planId: 1, sharedQuestions: 0, sharedExtras: 0, minutesSet: true,
  mixed: choice({ left: { questions: 23, minutes: 9 }, ready: 23, hadPlan: true }),
  courses: [course("ab", 0, { left: { questions: 23, minutes: 9 }, ready: 23, hadPlan: true })],
  active: null, held: null, ...over,
});

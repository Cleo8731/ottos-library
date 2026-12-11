// What Home's Review card and the end of a sitting say (RD-43): how many questions are left today and about how
// many minutes they hold, whether a sitting is paused, whether the day's plan is done and the limit left due
// reviews out (Keep going, RD-21), and the notices (questions being written, questions that could not be written).
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import type { EndSummary, HomeReview, LeftToday } from "../../shared/review-session.ts";
import type { DayPlan } from "../../shared/review.ts";
import { dayPlanFor, questionFailures, remainingOf, type PlanRemaining } from "./plan.ts";
import type { QuestionQueue } from "./queue.ts";
import { loadScheduleContext, schedulesOf } from "./schedule.ts";
import { reteachOf } from "./reteach.ts";
import { tickedRowsOf } from "./probe.ts";
import { openSitting, type SittingRow } from "./sittings.ts";

export interface HomeDeps {
  db: StudyDb;
  studyDir: string;
  clock?: Clock;
  /** The writing queue, for "questions still being written" and the usage stop's sentence. */
  queue?: QuestionQueue;
}

/** Today's plan read as Home reads it. `ready` is false while the user has set no minutes (RD-13). */
export type TodayState = { ready: false } | { ready: true; day: string; plan: DayPlan; remaining: PlanRemaining; left: LeftToday; answeredToday: number };

/** The questions left today are the ones shown and not answered, then the planned ones not yet shown, answered or skipped. */
export function todayState(deps: HomeDeps): TodayState {
  const clock = deps.clock ?? systemClock;
  const day = studyDayOf(clock());
  const planned = dayPlanFor({ db: deps.db, studyDir: deps.studyDir, clock }, day);
  if (!planned.ready) return { ready: false };
  const remaining = remainingOf(deps.db, planned.plan);
  const ids = [...new Set([...remaining.carried, ...remaining.queue])];
  const minutes = ids.reduce((sum, id) => sum + (planned.plan.trace.find((t) => t.noteId === id && t.cut === undefined)?.minutes ?? 0), 0);
  const answeredToday = (deps.db.prepare("SELECT COUNT(DISTINCT note_id) AS n FROM review_answers WHERE study_day = ? AND key_wrong = 0 AND outcome <> 'shown'").get(day) as { n: number }).n;
  return { ready: true, day, plan: planned.plan, remaining, left: { questions: ids.length, minutes: Math.round(minutes * 10) / 10 }, answeredToday };
}

/** Due concepts whose question could not be written today (RD-28). */
export function couldNotWriteCount(deps: HomeDeps, day: string): number {
  const clock = deps.clock ?? systemClock;
  const failed = questionFailures(deps.db, day);
  if (failed.size === 0) return 0;
  const schedules = schedulesOf(loadScheduleContext(deps.db, day, clock));
  return [...failed.keys()].filter((id) => (schedules.get(id)?.dueDay ?? "9999-12-31") <= day).length;
}

/** The concepts whose question could not be written today and are due: what Try again writes. */
export function couldNotWriteIds(deps: HomeDeps, day: string): string[] {
  const clock = deps.clock ?? systemClock;
  const schedules = schedulesOf(loadScheduleContext(deps.db, day, clock));
  return [...questionFailures(deps.db, day).keys()].filter((id) => (schedules.get(id)?.dueDay ?? "9999-12-31") <= day);
}

/** A conversation or a re-teach that waits for the user, with how many concepts it is about (RD-43); null when the sitting is not at that step. */
function savedStep(deps: HomeDeps, sitting: SittingRow | undefined): HomeReview["saved"] {
  if (sitting === undefined || sitting.step !== "conversation") return null;
  const concepts = tickedRowsOf(deps.db, sitting.id)?.length ?? 0;
  if (sitting.conversationEndedAt === null) return { step: "conversation", concepts };
  return { step: reteachOf(deps.db, sitting.id) === undefined ? "write_reteach" : "reteach", concepts };
}

/** The card Home shows for Review. */
export function homeReview(deps: HomeDeps): HomeReview {
  const state = todayState(deps);
  const status = deps.queue?.status();
  const writing = status === undefined ? 0 : status.waiting + status.writing;
  const held = status?.held?.text ?? null;
  if (!state.ready) return { minutesSet: false, state: "none", left: { questions: 0, minutes: 0 }, keepGoing: null, saved: null, writing, couldNotWrite: 0, held };
  // A quiz left unfinished on an earlier study day is closed when Review opens, so it is not a paused sitting (RD-31).
  const found = openSitting(deps.db);
  const sitting = found !== undefined && found.step === "quiz" && found.studyDay < state.day ? undefined : found;
  const keepGoing = state.left.questions === 0 && state.remaining.leftOut.length > 0 ? { available: state.remaining.leftOut.length } : null;
  let kind: HomeReview["state"];
  if (sitting !== undefined) kind = "continue";
  else if (state.left.questions > 0) kind = "start";
  else if (state.answeredToday > 0 || keepGoing !== null) kind = "done";
  else kind = "none";
  return { minutesSet: true, state: kind, left: state.left, keepGoing, saved: savedStep(deps, sitting), writing, couldNotWrite: couldNotWriteCount(deps, state.day), held };
}

/**
 * What the end of a sitting, or Review opened with nothing to ask, tells the user (RD-52): what is left today, Keep going
 * when the limit left due reviews out, and, after a finished re-teach, how many units it had (`reteachUnits`).
 */
export function endSummary(deps: HomeDeps, how: EndSummary["how"], answered: number, reteachUnits = 0): EndSummary {
  const state = todayState(deps);
  const status = deps.queue?.status();
  const reteach = reteachUnits > 0 ? { units: reteachUnits } : null;
  if (!state.ready) return { how, answered, left: { questions: 0, minutes: 0 }, keepGoing: null, couldNotWrite: 0, held: status?.held?.text ?? null, reteach };
  return {
    how,
    answered,
    left: state.left,
    keepGoing: state.left.questions === 0 && state.remaining.leftOut.length > 0 ? { available: state.remaining.leftOut.length } : null,
    couldNotWrite: couldNotWriteCount(deps, state.day),
    held: status?.held?.text ?? null,
    reteach,
  };
}

// One reading of the day supplies Home, the Review page, the choices a press may start and the live part of the finish page.
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { studyDayOf } from "../study-day.ts";
import type { ActiveReview, EndSummary, HomeReview, LeftToday, ReviewChoice, ReviewCourse } from "../../shared/review-session.ts";
import type { ConversationRunner } from "./conversation.ts";
import { missingQuestions, outOfDateQuestions } from "./freshness.ts";
import { dayPlanFor, questionFailures, remainingOf } from "./plan.ts";
import type { QuestionQueue } from "./queue.ts";
import { reviewMembership } from "./schedule.ts";
import { earlierAnswers } from "./screen.ts";
import { reteachOf } from "./reteach.ts";
import { tickedRowsOf, turnsOf } from "./probe.ts";
import { openSitting, resultOf, sittingById, waitingIn, type SittingRow } from "./sittings.ts";

export interface HomeDeps {
  db: StudyDb;
  studyDir: string;
  clock?: Clock;
  queue?: QuestionQueue;
  runner?: ConversationRunner;
}

const allowEarlyCourseExtras = true;
const allowExtrasAtZeroMinutes = true;

function activeReview(deps: HomeDeps, sitting: SittingRow, membership: Map<string, string[]>, ready: Set<string>): ActiveReview {
  const { db } = deps;
  const { id: sessionId, courseCode, studyDay, kind } = sitting;
  const { answered, skipped } = resultOf(db, sessionId);
  const base = { sessionId, courseCode, studyDay, kind, answered, skipped, number: 0, total: 0, problem: null, concepts: 0 };
  if (sitting.step === "quiz") {
    const { shown, unshown, count } = waitingIn(db, sitting, membership);
    const available = shown.length > 0 || unshown.some((id) => ready.has(id));
    return { ...base, step: "quiz", state: available || !count ? "ready" : "writing",
      number: answered + skipped + (count ? 1 : 0), total: answered + skipped + count };
  }
  if (sitting.step === "review") return { ...base, step: "review", state: "ready" };
  const run = deps.runner?.state(sessionId);
  const talk = { ...base, concepts: tickedRowsOf(db, sessionId)?.length ?? 0, problem: run?.failure ?? null };
  if (sitting.conversationEndedAt === null) {
    const state = run ? (run.failure ? "stopped" : "writing") : turnsOf(db, sessionId).at(-1)?.reply === null ? "reply" : "paused";
    return { ...talk, step: "conversation", state };
  }
  const lesson = reteachOf(db, sessionId);
  if (lesson) return { ...talk, step: "reteach", state: "reading", number: lesson.unitAt + 1, total: lesson.units.length };
  return { ...talk, step: "reteach", state: run ? (run.failure ? "stopped" : "writing") : "write" };
}

export function todayState(deps: HomeDeps) {
  const { db, queue } = deps;
  const studyDay = studyDayOf((deps.clock ?? systemClock)());
  const planned = dayPlanFor(deps, studyDay);
  const plan = planned.ready ? planned.plan : null;
  const membership = reviewMembership(db);
  const found = openSitting(db);
  const sitting = found?.step === "quiz" && found.studyDay !== studyDay ? undefined : found;
  const remaining = plan && remainingOf(db, plan);
  const plannedIds = remaining ? [...new Set([...remaining.carried, ...remaining.queue])].filter((id) => membership.has(id)) : [];
  const extras = remaining && (allowExtrasAtZeroMinutes || plan?.limitMinutes !== 0)
    ? remaining.leftOut.filter((id) => membership.has(id)) : [];
  const failed = questionFailures(db, studyDay);
  const failures = plan?.trace.filter((t) => t.cut === "no_question").map((t) => t.noteId) ?? [];
  const minutes = new Map(plan?.trace.map((t) => [t.noteId, t.minutes]));
  const answers = db.prepare("SELECT note_id, outcome, planned_minutes, extra FROM review_answers WHERE study_day = ? AND key_wrong = 0")
    .all(studyDay) as { note_id: string; outcome: string; planned_minutes: number; extra: number }[];
  const shown = new Set<string>();
  for (const a of answers) {
    if (a.outcome !== "shown") continue;
    shown.add(a.note_id);
    minutes.set(a.note_id, a.planned_minutes);
  }
  const earlier = earlierAnswers(db, sitting?.id ?? 0);
  const toCheck = [...new Set([...plannedIds, ...extras, ...(sitting?.step === "quiz" ? sitting.queue : [])])];
  const stale = new Set(outOfDateQuestions(db, deps.studyDir, toCheck).map((q) => q.noteId));
  const missing = new Set(missingQuestions(db, toCheck, new Set()));
  const ready = new Set(toCheck.filter((id) => !stale.has(id) && !missing.has(id)));
  const held = (id: string) => !ready.has(id) && queue?.stateOf(id) === "held";
  const estimate = (ids: string[]): LeftToday => ({
    questions: ids.length, minutes: ids.reduce((sum, id) => sum + (minutes.get(id) ?? 0), 0),
  });

  function choice(code: string | null) {
    const includes = (id: string) => code === null ? membership.has(id) : membership.get(id)?.includes(code) === true;
    const ids = plannedIds.filter(includes);
    const more = extras.filter(includes);
    const past = earlier.filter((a) => includes(a.noteId));
    const rows = answers.filter((a) => includes(a.note_id));
    const bad = failures.filter(includes);
    const reasons = new Set(bad.map((id) => failed.get(id)?.message));
    const figures: ReviewChoice = {
      left: estimate(ids),
      ready: ids.filter((id) => ready.has(id)).length,
      writing: ids.filter((id) => !ready.has(id) && queue?.stateOf(id) === "writing").length,
      held: ids.filter(held).length,
      shown: ids.filter((id) => shown.has(id)).length,
      answeredToday: rows.filter((a) => a.outcome !== "shown" && a.outcome !== "skipped").length,
      skippedToday: rows.filter((a) => a.outcome === "skipped").length,
      hadPlan: ids.length > 0 || rows.some((a) => !a.extra),
      earlier: past.length,
      extras: more.length,
      extrasHeld: more.filter(held).length,
      canKeepGoing: more.length > 0 && ids.length === 0 && (plannedIds.length === 0 || (code !== null && allowEarlyCourseExtras)),
      failure: !bad.length ? null : {
        ids: bad, reason: reasons.size === 1 ? failed.get(bad[0]!)?.message || null : null,
        retrying: bad.some((id) => queue?.stateOf(id) === "writing"),
      },
    };
    return { ids, more, figures };
  }

  const courses = db.prepare("SELECT code, name, priority FROM subjects ORDER BY position").all() as Omit<ReviewCourse, "order">[];
  const shared = (id: string) => (membership.get(id)?.length ?? 0) > 1;
  const byCourse = courses.map((c, order) => ({ ...c, order, ...choice(c.code).figures }));
  const offering = new Set(byCourse.filter((c) => c.canKeepGoing).map((c) => c.code));
  const overview: HomeReview = {
    studyDay, minutesSet: !!plan, limitMinutes: plan?.limitMinutes ?? null, planId: planned.ready ? planned.planId : null,
    mixed: choice(null).figures,
    courses: byCourse,
    sharedQuestions: plannedIds.filter(shared).length,
    sharedExtras: extras.filter((id) => membership.get(id)!.filter((c) => offering.has(c)).length > 1).length,
    active: sitting ? activeReview(deps, sitting, membership, ready) : null,
    held: queue?.pauseNotice() ?? null,
  };
  return { overview, choice, estimate };
}

export function homeReview(deps: HomeDeps): HomeReview {
  return todayState(deps).overview;
}

/** Continue a chosen batch in its original order, without adding questions from another offer. */
export function extraRemainder(sitting: SittingRow, day: string, more: string[]): string[] {
  if (sitting.studyDay !== day || sitting.kind !== "extra" || sitting.step !== "ended") return [];
  const available = new Set(more);
  return sitting.queue.filter((id) => available.has(id));
}

export function endSummary(deps: HomeDeps, sessionId: number): EndSummary {
  const sitting = sittingById(deps.db, sessionId);
  if (!sitting || sitting.mode !== "review" || sitting.step !== "ended") throw new Error("This review has not finished.");
  const { courseCode, studyDay, kind, endedHow } = sitting;
  const { overview, choice, estimate } = todayState(deps);
  const { mixed, courses, studyDay: today } = overview;
  const { ids, more, figures } = choice(courseCode);
  const unfinished = extraRemainder(sitting, today, more);
  const lesson = reteachOf(deps.db, sessionId);
  const chosen = new Set(ids);
  const other = estimate(choice(null).ids.filter((id) => !chosen.has(id)));
  return {
    sessionId, courseCode, courseName: courses.find((c) => c.code === courseCode)?.name ?? null, studyDay, kind,
    how: endedHow === "conversation_skipped" || endedHow === "nothing_asked" ? endedHow : "finished",
    ...resultOf(deps.db, sessionId),
    earlierReviewed: earlierAnswers(deps.db, sessionId, sitting.earlierAnswers ?? []).length,
    reteach: lesson ? { units: lesson.units.length } : null,
    today, left: kind === "extra" ? estimate(unfinished) : figures.left, other,
    keepGoing: figures.canKeepGoing && !unfinished.length ? { available: more.length } : null,
    failure: figures.failure, held: figures.held || figures.extrasHeld ? overview.held : null,
    planDone: mixed.hadPlan && !mixed.left.questions && !mixed.earlier && !mixed.failure,
  };
}

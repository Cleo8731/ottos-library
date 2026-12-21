// The day's plan (RD-13 to RD-22): which due reviews are asked today, in what order, and what the limit
// leaves out. The packing itself is `pack.ts`; this gathers what it needs from the record, keeps the plan
// with its trace, and makes it again only after something it depends on changed (RD-17).
import { createHash } from "node:crypto";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { PRIORITY_INFO, type CutReason, type DayPlan, type DayPlanResult, type PlanCandidate } from "../../shared/review.ts";
import { noteHash } from "../teach/claims-io.ts";
import { heldMinutes } from "./answers.ts";
import { limitFor } from "./inputs.ts";
import { packDay, type PackCandidate, type PackSubject } from "./pack.ts";
import { currentReviewQuestion } from "./question-store.ts";
import { loadScheduleContext, schedulesOf, type ConceptSchedule, type ScheduleContext } from "./schedule.ts";
import { factorsOf, plannedMinutes, subjectAverageMinutes } from "./timing.ts";

export interface PlanDeps {
  db: StudyDb;
  /** The study folder, for the notes' fingerprints. */
  studyDir: string;
  clock?: Clock;
}

/**
 * The concepts whose help came today (RD-20): a lesson finished (the first one starts the concept), a row of a review screen
 * shown (an answer taken out by "The key is wrong" is not one), a re-teach written or finished, or an attempt at a Practice item of the
 * concept's skill (PD-23: an answer just after practice shows the practice, not memory). For a re-teach that is each unit's concept and every ticked concept it covers.
 * Their quiz question is cut today and stays due for the next morning. Only an attempt counts: the user's word in Practice (Too easy,
 * I know this) does no work on the concept.
 */
export function taughtToday(db: StudyDb, day: string): Set<string> {
  const rows = db
    .prepare(
      `SELECT note_id FROM concept_starts WHERE study_day = ?
       UNION SELECT note_id FROM lessons WHERE finished_study_day = ?
       UNION SELECT r.note_id FROM review_rows r JOIN review_answers a ON a.id = r.answer_id WHERE r.shown_day = ? AND a.key_wrong = 0
       UNION SELECT e.note_id FROM practice_attempts p JOIN practice_entries e ON e.id = p.entry_id WHERE p.study_day = ? AND e.note_id IS NOT NULL`,
    )
    .all(day, day, day, day) as { note_id: string }[];
  const taught = new Set(rows.map((r) => r.note_id));
  const reteaches = db.prepare("SELECT units FROM reteaches WHERE study_day = ? OR finished_study_day = ?").all(day, day) as { units: string }[];
  for (const r of reteaches) for (const u of JSON.parse(r.units) as { noteId: string; covers: string[] }[]) for (const id of [u.noteId, ...u.covers]) taught.add(id);
  return taught;
}

export interface QuestionFailure {
  outcome: string;
  message: string;
}

/**
 * The concepts whose question could not be written today (RD-28). A failure of an earlier day is not counted, so the queue tries
 * again, except a declined one: the same model would decline again, so it stands until the user presses Try again.
 */
export function questionFailures(db: StudyDb, day: string): Map<string, QuestionFailure> {
  const rows = db.prepare("SELECT note_id, outcome, message FROM review_question_failures WHERE study_day = ? OR outcome = 'declined'").all(day) as { note_id: string; outcome: string; message: string }[];
  return new Map(rows.map((r) => [r.note_id, { outcome: r.outcome, message: r.message }]));
}

/**
 * What a plan depends on (RD-17): a subject's priority or rank, a goal, today's minutes, a concept started,
 * a skip, "The key is wrong", a concept whose question could not be written, a concept taught or shown today (RD-20), and the
 * concepts due today or earlier (a due day worked out again, such as a first review brought before a goal's day, changes what is
 * due). A concept with a Review row today counts as due, so answering a question, which moves its due day, makes no new plan.
 * A note rewritten is told by the notes' fingerprints the plan keeps (`planIsCurrent`).
 */
function stampOf(ctx: ScheduleContext, failed: Iterable<string>, taught: Iterable<string>, schedules: ReadonlyMap<string, ConceptSchedule>): string {
  const db = ctx.db;
  const targetsMax = (db.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM concept_targets").get() as { n: number }).n;
  const keyWrong = (db.prepare("SELECT COUNT(*) AS n FROM review_answers WHERE key_wrong = 1").get() as { n: number }).n;
  const touchedToday = (db.prepare("SELECT DISTINCT note_id FROM review_answers WHERE study_day = ?").all(ctx.today) as { note_id: string }[]).map((r) => r.note_id);
  const data = {
    subjects: [...ctx.subjects.values()].map((s) => [s.code, s.priority, s.rank]).sort(),
    goals: ctx.goals.map((g) => [g.id, g.dueDate, g.level, g.putFirst, g.done, [...g.subjects].sort(), [...g.partOf].map(([subject, keys]) => [subject, [...keys].sort()]).sort()]),
    limit: limitFor(ctx.studyTime, ctx.today),
    concepts: [...ctx.concepts.values()].map((c) => [c.noteId, c.subject, [...c.subjects].sort(), c.depth]).sort(),
    targetsMax,
    keyWrong,
    failed: [...failed].sort(),
    taught: [...taught].sort(),
    due: [...new Set([...[...schedules.values()].filter((c) => c.dueDay <= ctx.today).map((c) => c.noteId), ...touchedToday])].sort(),
  };
  return createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 32);
}

/** The minutes a concept's question holds: its stored question's own time, or its subject's fitted average while none is written (K-3). */
function minutesFor(db: StudyDb, ctx: ScheduleContext, c: ConceptSchedule): { minutes: number; fromQuestion: boolean } {
  const stored = currentReviewQuestion(db, c.noteId);
  if (stored === undefined) return { minutes: subjectAverageMinutes(ctx.timing, c.subject), fromQuestion: false };
  return { minutes: plannedMinutes(ctx.timing, factorsOf(stored.written.question, c.subject, c.depth)), fromQuestion: true };
}

const round3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * Packs today's plan from the record as it stands (RD-16). Nothing is kept: `dayPlanFor` keeps it. Null while the
 * user has set no minutes (RD-13). The candidates are the started, scheduled concepts due today or earlier, less
 * the ones answered or skipped today, taught or shown today, and those whose question could not be written.
 */
export function buildDayPlan(deps: PlanDeps, ctx: ScheduleContext, schedules: ReadonlyMap<string, ConceptSchedule>): DayPlan | null {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const day = ctx.today;
  const limit = limitFor(ctx.studyTime, day);
  if (limit === null) return null;

  // An answer taken out by "The key is wrong" counts as never given, so its concept can be asked again today (RD-36).
  const rows = db.prepare("SELECT note_id, outcome, extra FROM review_answers WHERE study_day = ? AND key_wrong = 0 ORDER BY id").all(day) as { note_id: string; outcome: string; extra: number }[];
  const answered = new Set(rows.filter((r) => r.outcome === "pass" || r.outcome === "miss" || r.outcome === "idk").map((r) => r.note_id));
  const skipped = new Set(rows.filter((r) => r.outcome === "skipped").map((r) => r.note_id));
  // A question shown and not answered comes first, and holds its minutes already (RD-14).
  const shown = new Map(rows.filter((r) => r.outcome === "shown").map((r) => [r.note_id, r.extra]));
  const taught = taughtToday(db, day);
  const failed = questionFailures(db, day);

  const carried = [...shown.keys()].filter((id) => !shown.get(id) && schedules.has(id) && !answered.has(id) && !skipped.has(id) && !taught.has(id) && !failed.has(id));
  const held = heldMinutes(db, day);
  const room = Math.max(0, limit - held);

  const subjects = new Map<string, PackSubject>();
  for (const s of ctx.subjects.values()) subjects.set(s.code, { weight: PRIORITY_INFO[s.priority].weight ?? 0, rank: s.rank });
  // Put-first is worked out for each concept: a put-first goal that covers only part of a subject puts only that part first (PD-41).
  const putFirst = new Set<string>([...schedules.values()].filter((c) => c.putFirst).map((c) => c.noteId));

  const cuts: Record<CutReason, number> = { answered_today: 0, skipped_today: 0, taught_today: 0, no_question: 0 };
  const candidates: PackCandidate[] = [];
  const traced = new Map<string, PlanCandidate>();
  const cutAt = (noteId: string): CutReason | undefined =>
    answered.has(noteId) ? "answered_today" : skipped.has(noteId) ? "skipped_today" : taught.has(noteId) ? "taught_today" : failed.has(noteId) ? "no_question" : undefined;

  const due = [...schedules.values()].filter((c) => c.dueDay <= day && !shown.has(c.noteId));
  due.sort((a, b) => a.teachingRank - b.teachingRank || (a.noteId < b.noteId ? -1 : 1));
  for (const c of due) {
    const { minutes, fromQuestion } = minutesFor(db, ctx, c);
    const cut = cutAt(c.noteId);
    traced.set(c.noteId, {
      noteId: c.noteId,
      title: c.title,
      subject: c.subject,
      dueDay: c.dueDay,
      recall: round3(c.recall),
      target: c.target,
      minutes,
      minutesFromQuestion: fromQuestion,
      relearn: c.relearn,
      part: "rest",
      share: null,
      place: null,
      fit: false,
      ...(cut === undefined ? {} : { cut }),
    });
    if (cut !== undefined) {
      cuts[cut] += 1;
      continue;
    }
    candidates.push({ noteId: c.noteId, subject: c.subject, relearn: c.relearn, recall: c.recall, target: c.target, minutes, teachingRank: c.teachingRank });
  }

  const packed = packDay({ candidates, subjects, putFirst, room });
  const asked = new Set(packed.order);
  packed.order.forEach((id, i) => {
    const t = traced.get(id) as PlanCandidate;
    t.place = i + 1;
    t.fit = true;
  });
  for (const t of traced.values()) {
    t.part = packed.parts.get(t.noteId) ?? ((subjects.get(t.subject)?.weight ?? 0) === 0 ? "very_low" : putFirst.has(t.noteId) ? "put_first" : "rest");
    t.share = packed.shares.has(t.subject) && t.part !== "very_low" ? round3(packed.shares.get(t.subject) as number) : null;
  }

  const putFirstMinutes = [...traced.values()].filter((t) => t.cut === undefined && putFirst.has(t.noteId)).reduce((n, t) => n + t.minutes, 0);
  const noteHashes: Record<string, string> = {};
  for (const id of [...carried, ...asked]) noteHashes[id] = noteHash(deps.studyDir, id);
  return {
    studyDay: day,
    madeAt: timestamp(clock()),
    limitMinutes: limit,
    heldMinutes: round3(held),
    roomMinutes: round3(room),
    carried,
    order: packed.order,
    leftOut: packed.leftOut,
    trace: [...traced.values()],
    cuts,
    putFirstMinutes: round3(putFirstMinutes),
    putFirstOverLimit: putFirstMinutes > limit,
    noteHashes,
  };
}

interface PlanRow {
  id: number;
  stamp: string;
  plan: string;
}

/**
 * Today's plan (RD-17): the one kept for the day while what it depends on is unchanged, else a new one, with
 * the older kept and marked replaced. A new plan packs the room left after what was shown today (RD-14), so
 * a second visit, or a plan made again, never charges a question twice.
 */
export function dayPlanFor(deps: PlanDeps, day: string): DayPlanResult {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const ctx = loadScheduleContext(db, day, clock);
  if (limitFor(ctx.studyTime, day) === null) return { ready: false, reason: "minutes_not_set" };
  const schedules = schedulesOf(ctx);
  const stamp = stampOf(ctx, questionFailures(db, day).keys(), taughtToday(db, day), schedules);
  const kept = db.prepare("SELECT id, stamp, plan FROM review_plans WHERE study_day = ? AND state = 'current' ORDER BY id DESC LIMIT 1").get(day) as PlanRow | undefined;
  if (kept !== undefined && kept.stamp === stamp) {
    const plan = JSON.parse(kept.plan) as DayPlan;
    if (Object.entries(plan.noteHashes).every(([id, hash]) => noteHash(deps.studyDir, id) === hash)) return { ready: true, planId: kept.id, plan };
  }
  const plan = buildDayPlan(deps, ctx, schedules);
  if (plan === null) return { ready: false, reason: "minutes_not_set" };
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE review_plans SET state = 'replaced' WHERE study_day = ? AND state = 'current'").run(day);
    const saved = db.prepare("INSERT INTO review_plans (study_day, made_at, stamp, plan, state) VALUES (?, ?, ?, ?, 'current')").run(day, plan.madeAt, stamp, JSON.stringify(plan));
    db.exec("COMMIT");
    logEvent(db, "review_plan_made", { planId: Number(saved.lastInsertRowid), asked: plan.order.length, leftOut: plan.leftOut.length, putFirstOverLimit: plan.putFirstOverLimit }, clock);
    return { ready: true, planId: Number(saved.lastInsertRowid), plan };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** What is left of a plan now: the shown questions first, then the planned ones not yet shown, answered or skipped; and the concepts whose question failed since. */
export interface PlanRemaining {
  carried: string[];
  queue: string[];
  unusable: { noteId: string; message: string }[];
  /** The due reviews the limit left out that can still be asked (what "Keep going" counts, RD-21). */
  leftOut: string[];
}

export function remainingOf(db: StudyDb, plan: DayPlan): PlanRemaining {
  const rows = db.prepare("SELECT note_id, outcome, extra FROM review_answers WHERE study_day = ? AND key_wrong = 0 ORDER BY id").all(plan.studyDay) as { note_id: string; outcome: string; extra: number }[];
  const touched = new Set(rows.map((r) => r.note_id));
  const taught = taughtToday(db, plan.studyDay);
  const shown = rows.filter((r) => r.outcome === "shown" && !taught.has(r.note_id));
  const failed = questionFailures(db, plan.studyDay);
  const usable = (id: string): boolean => !failed.has(id);
  return {
    carried: [...new Set(shown.filter((r) => !r.extra && usable(r.note_id)).map((r) => r.note_id))],
    queue: plan.order.filter((id) => !touched.has(id) && usable(id)),
    unusable: [...failed].filter(([id]) => plan.order.includes(id)).map(([noteId, f]) => ({ noteId, message: f.message })),
    leftOut: [...new Set([
      ...shown.filter((r) => r.extra && usable(r.note_id)).map((r) => r.note_id),
      ...plan.leftOut.filter((id) => !touched.has(id) && usable(id)),
    ])],
  };
}

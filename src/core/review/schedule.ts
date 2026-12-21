// The schedule: for each started concept that is scheduled, its memory state, its target, the due day the
// record holds and today's recall (RD-1 to RD-12). The plan (plan.ts) and the writing queue read it.
//
// A concept's due day is stored on the lesson's start or the answer that last moved it, spread included
// (RD-12), so it never wobbles when another concept is answered and moves θ. It is worked out again, and
// stored again, only when what it was worked out for changes: the concept's target (a priority change, a
// skip, a goal lifting it or its day passing), the goals' days, or whether the concept has a practice skill.
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { Depth } from "../../shared/courses.ts";
import { GOAL_LEVEL_INFO, type Priority } from "../../shared/review.ts";
import { highestDepth } from "../librarian/lenses.ts";
import { planRanks } from "../teach/order.ts";
import { askedDepth, deepestTaught } from "../teach/taught.ts";
import { dayNumber, dayString } from "./days.ts";
import { currentFit } from "./fit.ts";
import { goalsCovering, readGoals, readStudyTime, readSubjects, limitFor, type GoalSetting, type SubjectSetting } from "./inputs.ts";
import { loadHistories, memoryOf, moverOf, saveDue, type ConceptHistory, type StoredDue } from "./history.ts";
import { dueDay, recallOn, type ConceptMemory, type ForgettingFit } from "./memory.ts";
import { baseTarget, beforeGoalDay, chooseDueDay, chooseFirstReviewDay, effectiveTarget, firstReviewWindow, skipOffsets, subjectTarget, type FirstReviewWindow } from "./targets.ts";
import { loadTimingFit, subjectAverageMinutes, type TimingFit } from "./timing.ts";

/** What the course plans say about a started concept. A note several courses hold has one record: Review's merged view of its lenses (SN-9). */
export interface ConceptInfo {
  noteId: string;
  title: string;
  /** The code of the course that stands for the note: the first that places it; while the note is scheduled, the one that sets its target. */
  subject: string;
  /** The courses asking for the note, earliest place first. Only notes without plan entries use the id prefix. */
  subjects: string[];
  /** The plan's key for the note in each course that holds it, by course code; a goal that covers only part of a course ticks concepts by this key (PD-41). */
  keys: Record<string, string>;
  /**
   * The depth Review asks the note at: the highest any of those courses gives it (Reference, Recognize, Understand, then Apply), never
   * deeper than the learner knows (`askedDepth`). A note asked at Reference is not scheduled.
   */
  depth: Depth;
  /** Its place in teaching order, the tie-break inside a subject's share (planRanks). */
  teachingRank: number;
}

/**
 * Review merges only courses that still ask for the note, up to the depth the learner knows (SN-9).
 * Keep the prefix and Understand fallback for a note without any plan entry. Dropped and Off rows
 * count as entries, so they cannot bring the note back through that fallback.
 */
export function loadConceptInfos(db: StudyDb, only?: string): Map<string, ConceptInfo> {
  return conceptInfos(db, only, planRanks(db));
}

/** Courses where an idea can be chosen. Scheduling still uses the single target from reviewTarget. */
export function reviewMembership(db: StudyDb): Map<string, string[]> {
  const enabled = new Set(readSubjects(db).filter((s) => s.priority !== "off").map((s) => s.code));
  const membership = new Map<string, string[]>();
  for (const info of conceptInfos(db, undefined).values()) {
    const codes = [...new Set(info.subjects.filter((code) => enabled.has(code)))];
    if (info.depth !== "Reference" && codes.length) membership.set(info.noteId, codes);
  }
  return membership;
}

/** The writer and its freshness check need the same depth and courses without ranking the whole Library per question. */
export function reviewPlacement(db: StudyDb, noteId: string): Pick<ConceptInfo, "depth" | "subjects"> {
  return conceptInfos(db, noteId).get(noteId)!;
}

function conceptInfos(db: StudyDb, only: string | undefined, ranks?: Map<string, number>): Map<string, ConceptInfo> {
  const taught = deepestTaught(db, only);
  const rows = db
    .prepare(
      `SELECT cs.note_id, pc.subject_code AS subject, pc.key, pc.depth, pc.title, pc.status, s.priority
       FROM ${only === undefined ? "concept_starts" : "(SELECT ? AS note_id)"} cs LEFT JOIN plan_concepts pc ON pc.note_id = cs.note_id
       LEFT JOIN subjects s ON s.code = pc.subject_code
       ORDER BY cs.note_id, pc.position, s.position`,
    )
    .all(...(only === undefined ? [] : [only])) as { note_id: string; subject: string | null; key: string | null; depth: Depth | null; title: string | null; status: string | null; priority: Priority | null }[];
  const byNote = new Map<string, typeof rows>();
  for (const r of rows) byNote.set(r.note_id, [...(byNote.get(r.note_id) ?? []), r]);
  return new Map(
    [...byNote].map(([noteId, all]) => {
      const unplanned = all[0]!.subject === null;
      const used = all.filter((r) => r.subject !== null && r.status !== "dropped" && r.priority !== "off");
      const prefix = noteId.replace(/-\d+$/, "");
      const subjects = unplanned ? [prefix] : used.map((r) => r.subject as string);
      const depth = highestDepth(used.map((r) => r.depth as Depth)) ?? (unplanned ? "Understand" : "Reference");
      const info: ConceptInfo = {
        noteId,
        title: used[0]?.title ?? all[0]?.title ?? noteId,
        subject: subjects[0] ?? prefix,
        subjects,
        keys: Object.fromEntries(used.map((r) => [r.subject, r.key])),
        depth: askedDepth(depth, taught.get(noteId)?.depth ?? null),
        teachingRank: ranks?.get(noteId) ?? Number.POSITIVE_INFINITY,
      };
      return [noteId, info];
    }),
  );
}

/** Everything the schedule reads, loaded once for a pass. */
export interface ScheduleContext {
  db: StudyDb;
  clock: Clock;
  /** The study day the schedule is read for, and its day number. */
  today: string;
  todayNumber: number;
  subjects: Map<string, SubjectSetting>;
  goals: GoalSetting[];
  /** Minutes for each weekday; null while the user has set none. */
  studyTime: number[] | null;
  concepts: Map<string, ConceptInfo>;
  histories: Map<string, ConceptHistory>;
  /** The skip offset of each concept that has one. */
  offsets: Map<string, number>;
  /** The concepts that have a practice skill; a first review before a goal's day goes first to the ones that have none. */
  skills: Set<string>;
  /** θ as it stands now: the morning's, moved by today's answers (RD-5). */
  fit: ForgettingFit;
  timing: TimingFit;
}

export function loadScheduleContext(db: StudyDb, today: string, clock: Clock = systemClock): ScheduleContext {
  const histories = loadHistories(db);
  return {
    db,
    clock,
    ...targetInputs(db, today),
    todayNumber: dayNumber(today),
    studyTime: readStudyTime(db),
    concepts: loadConceptInfos(db),
    histories,
    skills: new Set((db.prepare("SELECT DISTINCT note_id FROM practice_entries WHERE kind = 'skill' AND note_id IS NOT NULL").all() as { note_id: string }[]).map((r) => r.note_id)),
    fit: currentFit(db, today, histories, clock),
    timing: loadTimingFit(db, today),
  };
}

type TargetInputs = Pick<ScheduleContext, "today" | "subjects" | "goals" | "offsets">;

/** Only the inputs that set targets, for a screen that needs no memory fit or due-day changes. */
export function targetInputs(db: StudyDb, today: string): TargetInputs {
  return { today, subjects: new Map(readSubjects(db).map((s) => [s.code, s])), goals: readGoals(db), offsets: skipOffsets(db) };
}

/**
 * The scheduler and every explanation of one note use the same strictest course (SN-9).
 * Only a goal covering this course's key can lift it. All covering goals still affect dates.
 */
export function reviewTarget(ctx: TargetInputs, info: ConceptInfo) {
  if (info.depth === "Reference") return null;
  const held = info.subjects.flatMap((code) => {
    const course = ctx.subjects.get(code);
    if (course === undefined) return [];
    const goals = goalsCovering(ctx.goals, code, info.keys[code] === undefined ? null : [info.keys[code]], ctx.today);
    const base = baseTarget(course.priority, goals);
    return base === null ? [] : [{ course, goals, base }];
  });
  const best = held.reduce<(typeof held)[number] | undefined>((best, h) => {
    if (best === undefined || h.base > best.base) return h;
    if (h.base === best.base && !best.goals.some((g) => g.putFirst) && h.goals.some((g) => g.putFirst)) return h;
    return best;
  }, undefined);
  if (best === undefined) return null;
  const { course, base } = best;
  const goals = [...new Map(held.flatMap((h) => h.goals).map((g) => [g.id, g] as const)).values()];
  const own = subjectTarget(course.priority);
  const liftedBy = own !== null && base > own ? best.goals.find((g) => GOAL_LEVEL_INFO[g.level].target === base) ?? null : null;
  const offset = ctx.offsets.get(info.noteId) ?? 0;
  return { course, base, goals, liftedBy, offset, target: effectiveTarget(base, offset) };
}

/** A scheduled concept as of the context's day. */
export interface ConceptSchedule extends ConceptInfo {
  priority: Priority;
  memory: ConceptMemory;
  /** The target before the skip offset: the subject's, lifted by a dated goal that covers the concept. */
  baseTarget: number;
  /** A put-first goal that covers the concept is running (RD-16, PD-41): its review is packed in the first part of a full day. */
  putFirst: boolean;
  skipOffset: number;
  /** The effective target (RD-11). */
  target: number;
  /** The due day the record holds, "YYYY-MM-DD", and how far the spread moved it. */
  dueDay: string;
  dueSpread: number;
  /** Today's recall (RD-1). */
  recall: number;
  /** The last answer was a miss: a relearning review. */
  relearn: boolean;
}

/**
 * What a due day is worked out for: the target, the active goals' days, and whether the concept has a practice skill (which decides
 * how early a first review before a goal's day goes). A different basis later means it is worked out again.
 */
const basisOf = (target: number, goalDates: readonly string[], skill: boolean): string => `${target.toFixed(4)}|${[...goalDates].sort().join(",")}|${skill ? "skill" : "no skill"}`;

interface Pending {
  info: ConceptInfo;
  priority: Priority;
  history: ConceptHistory;
  memory: ConceptMemory;
  base: number;
  offset: number;
  target: number;
  goalDates: string[];
  putFirst: boolean;
  basis: string;
  stored: StoredDue | null;
}

/**
 * The schedule of every started concept that is scheduled: not in an Off subject, not asked at the Reference depth, in
 * a subject the user has. A due day that is missing or was worked out for another basis is worked out now, in
 * teaching order, and kept; the others are used as they are.
 */
export function schedulesOf(ctx: ScheduleContext): Map<string, ConceptSchedule> {
  const pendings: Pending[] = [];
  for (const history of ctx.histories.values()) {
    const found = ctx.concepts.get(history.noteId);
    if (found === undefined || found.depth === "Reference") continue;
    const merged = reviewTarget(ctx, found);
    if (merged === null) continue;
    const { course: subject, base, goals, offset, target } = merged;
    const info: ConceptInfo = { ...found, subject: subject.code };
    const goalDates = goals.map((g) => g.dueDate as string);
    pendings.push({ info, priority: subject.priority, history, memory: memoryOf(history), base, offset, target, goalDates, putFirst: goals.some((g) => g.putFirst), basis: basisOf(target, goalDates, ctx.skills.has(history.noteId)), stored: moverOf(history).due });
  }
  pendings.sort((a, b) => a.info.teachingRank - b.info.teachingRank || (a.info.noteId < b.info.noteId ? -1 : 1));

  // The minutes already held on each day by the reviews due then (the fresh ones first).
  const held = new Map<number, number>();
  const minutesOf = (p: Pending): number => subjectAverageMinutes(ctx.timing, p.info.subject);
  const hold = (p: Pending, day: number): void => void held.set(day, (held.get(day) ?? 0) + minutesOf(p));
  const isFresh = (p: Pending): boolean => p.stored !== null && p.stored.basis === p.basis;
  for (const p of pendings) if (isFresh(p)) hold(p, dayNumber((p.stored as StoredDue).day));

  const result = new Map<string, ConceptSchedule>();
  const due = new Map<string, StoredDue>();
  for (const p of pendings) if (isFresh(p)) due.set(p.info.noteId, p.stored as StoredDue);

  // The due days to work out. The first reviews that must come before a goal's day are placed first, those of concepts with no
  // practice skill ahead of the others (Practice already works on a concept with a skill before the goal), so they take the earliest
  // days with room; the rest are spread around what those hold. The sort is stable, so each group keeps teaching order.
  const load = { held: (day: number) => held.get(day) ?? 0, limit: (day: number) => limitFor(ctx.studyTime, dayString(day)) };
  const work = pendings
    .filter((p) => !isFresh(p))
    .map((p) => {
      const goalDays = p.goalDates.map(dayNumber);
      const adjusted = beforeGoalDay(dueDay(p.memory, p.target, ctx.fit.theta), p.memory.moved, goalDays);
      const window = firstReviewWindow({ due: adjusted.due, moved: p.memory.moved, today: ctx.todayNumber, goalDays, reviewed: p.history.answers.length > 0 });
      return { p, goalDays, adjusted, window };
    });
  const group = (w: { p: Pending; window: FirstReviewWindow | null }): number => (w.window === null ? 2 : ctx.skills.has(w.p.info.noteId) ? 1 : 0);
  work.sort((a, b) => group(a) - group(b));
  for (const { p, goalDays, adjusted, window } of work) {
    const choice =
      window !== null
        ? chooseFirstReviewDay({ window, due: adjusted.due, minutes: minutesOf(p), load })
        : chooseDueDay({ due: adjusted.due, moved: p.memory.moved, minutes: minutesOf(p), ceiling: adjusted.ceiling, goalDays, load });
    hold(p, choice.day);
    const stored: StoredDue = { day: dayString(choice.day), spread: choice.spread, basis: p.basis };
    saveDue(ctx.db, moverOf(p.history).mover, stored);
    due.set(p.info.noteId, stored);
  }

  for (const p of pendings) {
    const stored = due.get(p.info.noteId) as StoredDue;
    result.set(p.info.noteId, {
      ...p.info,
      priority: p.priority,
      memory: p.memory,
      baseTarget: p.base,
      putFirst: p.putFirst,
      skipOffset: p.offset,
      target: p.target,
      dueDay: stored.day,
      dueSpread: stored.spread,
      recall: recallOn(p.memory, ctx.todayNumber, ctx.fit.theta),
      relearn: p.memory.relearn,
    });
  }
  return result;
}

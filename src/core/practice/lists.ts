// The Practice page (PD-22) and Home's Practice card (PD-36), worked out from the study record: three lists the user picks from (New,
// In progress, Due for upkeep), two tiers in each (the entries in the scope of a goal with a date still ahead, under the goal, nearer
// date first; then the rest), four sorts inside each tier of In progress and Due for upkeep, and All mastered skills. Every entry is
// shown: no list has a cap. The page is a function of the study day, so it is worked out again each morning and after each change.
import { whenText } from "../calls/usage-windows.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { classCourses, learnerContext } from "../learner.ts";
import { classWaits } from "../librarian/in-class.ts";
import { dayNumber } from "../review/days.ts";
import { goalsCovering, type GoalSetting } from "../review/inputs.ts";
import { PRIORITIES, PRIORITY_INFO } from "../../shared/review.ts";
import { studyDayOf } from "../study-day.ts";
import type { ItemSpec } from "../../shared/practice.ts";
import { plannedSections } from "../librarian/sections.ts";
import { filterSectionKey, sourceLine, type GoalGroup, type HomePractice, type PracticeHeld, type PracticeList, type PracticePageOptions, type PracticePageView, type PracticeRow, type PracticeSort, type PracticeWaitingSection, type RowState } from "../../shared/practice-lists.ts";
import { entryConceptKeys, nearestGoal } from "./goal-scope.ts";
import { writeFailures, type ItemRow } from "./items.ts";
import { topRung, type ItemPlan } from "./ladder.ts";
import { nextPlanOf, partnerChecks, waitsForSkill } from "./partners.ts";
import { EFFECTIVE_COUNTED_AS } from "./regrades.ts";
import { savedConversation } from "./conversation.ts";
import { isListed, syncedEntries } from "./rules.ts";
import { activeLadders, courseNames, entryById, reached, hostOf, sectionRun, sectionRuns, sourcesOf, workByKey, type EntryRow, type PracticeWork, type SectionRun } from "./store.ts";
import { entryTarget, loadTargetContext } from "./targets.ts";
import { currentPracticeFit } from "./theta.ts";
import { nextUpkeepDay, recallOnDay } from "./upkeep.ts";
import { weakDueDay, weakDueDays, weakTimes } from "./weak.ts";

// ---- Best order's weights and scaling (PD-22, "Figures") ----------------------------------------------------

/** Best order's weights (the user, 2026-12-01): the goal date counts half, recent trouble and time a quarter each. */
export const BEST_WEIGHTS = { goal: 0.5, trouble: 0.25, time: 0.25 } as const;
/** Recent trouble counts the entry's last 5 attempts (the user, 2026-12-01). */
export const TROUBLE_WINDOW = 5;
// The scaling below is the agent's, not yet measured (docs/practice-design.md, "Figures"); it is looked at again with the user after a month of use.
/** The goal date's factor is 1 for a date today and falls evenly to 0 at 8 weeks or more. */
export const GOAL_FADE_DAYS = 56;
/** A climbing entry's time factor reaches 1 at 3 weeks untouched, for a subject at the medium priority figure. */
export const CLIMB_FULL_DAYS = 21;
/** An upkeep entry's time factor reaches 1 when recall is 0.15 or more below its target. */
export const UPKEEP_FULL_FALL = 0.15;
const MEDIUM_TARGET = PRIORITY_INFO.medium.target as number;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

// ---- Preparing every entry --------------------------------------------------------------------------------------

export interface ListsDeps {
  db: StudyDb;
  clock?: Clock;
  /** The item writer, for "Being written", "Paused" and the usage stop's sentence. */
  writer?: { isBusy(entryId: number): boolean; isWriting(entryId: number): boolean; status(): { held: { until?: string; known?: boolean; text: string } | null; waiting: number; writing: number } };
}

interface Prepared {
  entry: EntryRow;
  row: PracticeRow;
  goal: GoalSetting | null;
  score: number;
  trouble: number;
  /** For the sort by days untouched: the last day the user worked on the entry, else the day it joined or was mastered. */
  sortDay: string;
  /** The subject's priority place, for the New list's order. */
  priorityPlace: number;
  /** When its lesson ended (a skill) or it opened (a capstone), for the New list's order. */
  joinedAt: string;
}

/**
 * When an entry joined New, for its order there: a skill's concept start (a time), unless the skill opened on a later day (the lesson that
 * took it to Apply), when that day; a capstone's day. A day sorts before any time on that day and after every time on the days before.
 */
function joinedAt(started: string | undefined, joinedDay: string | null): string {
  if (started === undefined) return joinedDay ?? "";
  return joinedDay !== null && joinedDay > started.slice(0, 10) ? joinedDay : started;
}

/** "on the course site", "in the app", "in the code box", "on paper": where an item is done, for a row. */
export function whereText(workspace: ItemSpec["workspace"], url: string | null, siteName: (host: string) => string | null): string {
  if (workspace === "outside_site") {
    const host = url === null ? null : hostOf(url);
    return `on ${(host === null ? null : siteName(host)) ?? host ?? "an outside site"}`;
  }
  return workspace === "code_box" ? "in the code box" : workspace === "paper" ? "on paper" : "in the app";
}

/** The name of an outside site by its host, for a subject: the title of the source the plan gave it ("Khan Academy"). */
export function siteNames(db: StudyDb): (subject: string) => (host: string) => string | null {
  const cache = new Map<string, Map<string, string>>();
  return (subject) => (host) => {
    let map = cache.get(subject);
    if (map === undefined) {
      map = new Map(sourcesOf(db, subject).flatMap((s) => (hostOf(s.url) === null || s.title === "" ? [] : [[hostOf(s.url) as string, s.title] as [string, string]])));
      cache.set(subject, map);
    }
    return map.get(host) ?? null;
  };
}

/** A section whose ladders the usage stop holds: it waits, with a time to start that is still ahead. */
const sectionHeld = (run: Pick<SectionRun, "status" | "holdUntil">, now: number): boolean => run.status === "waiting" && run.holdUntil !== null && Date.parse(run.holdUntil) > now;

/**
 * What the usage stop holds of Practice's background work, counted on these rows and on the sections of these subjects (null: every
 * subject); null when it holds nothing.
 */
function heldSummary(deps: ListsDeps, items: readonly Prepared[], shown: Shown): PracticeHeld | null {
  const now = (deps.clock ?? systemClock)();
  const writer = deps.writer?.status().held ?? null;
  const sections = sectionRuns(deps.db).filter((r) => sectionHeld(r, now.getTime()) && shown(r.subject, r.section));
  if (writer === null && sections.length === 0) return null;
  return {
    items: items.filter((p) => p.row.state === "paused").length,
    sections: sections.length,
    text: writer?.text ?? sections[0]?.note ?? "",
    // A time is given only where it is the window's own reset; otherwise the sentence says when the app looks again.
    ...(writer?.known === true && writer.until !== undefined ? { until: whenText(new Date(writer.until), now) } : {}),
  };
}

/** Says whether the filter shows what belongs to a subject and one of its sections. */
type Shown = (subject: string | null, section: string | null) => boolean;

const EVERYTHING: Shown = () => true;

/** The filter of a page: a row is shown when its course is ticked or its section is; with nothing ticked, every row is shown. */
function shownBy(options: Pick<PracticePageOptions, "subjects" | "sections">): Shown {
  const subjects = new Set(options.subjects ?? []);
  const sections = new Set(options.sections ?? []);
  if (subjects.size === 0 && sections.size === 0) return EVERYTHING;
  return (subject, section) => subject !== null && (subjects.has(subject) || sections.has(filterSectionKey(subject, section ?? "")));
}

/** A subject's sections that have Practice entries, in the course plan's order, each with its chapter; a section no plan lists comes last. */
function filterSections(db: StudyDb, subject: string): { title: string; chapter: string | null }[] {
  // The filter includes inactive placements too. Read just their section names in entriesOf order.
  const rows = db.prepare(`SELECT CASE WHEN h.key IS NULL THEN e.section ELSE h.section END AS section
    FROM practice_entries e LEFT JOIN practice_holds h ON h.entry_id = e.id
    WHERE COALESCE(h.subject_code, e.subject_code) = ? AND e.kind <> 'rehearsal'
    ORDER BY COALESCE(h.position, e.position), e.id`).all(subject) as { section: string | null }[];
  const used = new Set(rows.map((r) => r.section ?? ""));
  const planned = plannedSections(db, subject).filter((s) => used.has(s.title));
  const known = new Set(planned.map((s) => s.title));
  return [...planned, ...[...used].filter((t) => t !== "" && !known.has(t)).map((title) => ({ title, chapter: null }))];
}

/** The entries with their rows, scores and tiers, for a study day; the entries the filter leaves out are not read. */
function prepare(deps: ListsDeps, shown: Shown): { today: string; items: Prepared[]; all: PracticeWork[] } {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const today = studyDayOf(clock());
  const { entries: all } = syncedEntries({ db, clock });
  const entries = all.flatMap((e) => {
    const visible = e.courses.filter((c) => shown(c.subject, c.section));
    // The shown course that needs the skill highest; a course with no target needs the whole ladder.
    const course = visible.sort((a, b) => (b.target ?? Infinity) - (a.target ?? Infinity) || 0)[0];
    return course && isListed(e) ? [{ ...course, courses: e.courses, visible }] : [];
  });
  if (entries.length === 0) return { today, items: [], all };

  const targets = loadTargetContext(db, today, entries);
  const theta = currentPracticeFit(db, today, clock).theta;
  const names = new Map((learnerContext(db)?.subjects ?? []).map((s) => [s.code, s.name]));
  const rungsBy = activeLadders(db);
  const checks = partnerChecks(db);
  // The row only needs the waiting item's content. Keep the latest non-spare as waitingItem does.
  const waitingBy = new Map<number, string>();
  for (const item of db.prepare("SELECT entry_id, content FROM practice_items WHERE spare = 0 AND state IN ('written', 'served', 'started') ORDER BY id").all()) {
    waitingBy.set(Number(item.entry_id), String(item.content));
  }
  const conversations = new Set(db.prepare(`SELECT c.entry_id FROM practice_conversations c JOIN review_sessions s ON s.id = c.session_id
    WHERE s.mode = 'practice' AND s.step <> 'ended' AND c.ended_at IS NULL`).all().map((c) => Number(c.entry_id)));
  const attemptsBy = new Map<number, { day: string; counted: string; at: string }[]>();
  for (const a of db.prepare(`SELECT a.entry_id AS entry_id, a.study_day AS study_day, ${EFFECTIVE_COUNTED_AS} AS counted_as, a.finished_at AS finished_at FROM practice_attempts a ORDER BY a.id`).all() as { entry_id: number; study_day: string; counted_as: string; finished_at: string }[]) {
    const list = attemptsBy.get(a.entry_id) ?? [];
    list.push({ day: a.study_day, counted: a.counted_as, at: a.finished_at });
    attemptsBy.set(a.entry_id, list);
  }
  // Weak findings a capstone's judge made (PD-39): they count in Recent trouble, and make a mastered skill due on the next study day.
  const weakAt = weakTimes(db);
  const weakDue = weakDueDays(db);
  const wordDays = new Map<number, string>();
  for (const w of db.prepare("SELECT entry_id, MAX(study_day) AS day FROM practice_word WHERE undone_at IS NULL GROUP BY entry_id").all() as { entry_id: number; day: string }[]) wordDays.set(w.entry_id, w.day);
  const failures = writeFailures(db);
  const now = clock().getTime();
  // While the usage stop holds the writer, an item not being written now waits for the window's reset (or for Resume now).
  const writerHeld = (deps.writer?.status().held ?? null) !== null;
  const startedAt = new Map((db.prepare("SELECT note_id, started_at FROM concept_starts").all() as { note_id: string; started_at: string }[]).map((r) => [r.note_id, r.started_at]));
  const siteName = siteNames(db);

  const items: Prepared[] = [];
  for (const entry of entries) {
    const subject = entry.subject ?? "";
    const rungs = rungsBy.get(entry.id) ?? [];
    const content = waitingBy.get(entry.id);
    const waiting = content === undefined ? null : JSON.parse(content) as ItemRow["content"];
    const attempts = attemptsBy.get(entry.id) ?? [];
    const failure = failures.get(entry.id) ?? null;

    // Where the next item is done: the waiting item, or the place on the ladder it will be written for.
    let workspace: ItemSpec["workspace"] | null = waiting?.workspace ?? null;
    let url: string | null = waiting?.url ?? null;
    let plan: ItemPlan | null = null;
    if (workspace === null && rungs.length > 0) {
      plan = nextPlanOf(db, entry, undefined, rungs, checks);
      if (plan !== null) {
        workspace = plan.spec.workspace;
        url = plan.spec.origin === "outside" ? plan.spec.url : null;
      }
    }
    let state: RowState = "ready";
    let note: string | null = null;
    let ladderFailed = false;
    if (rungs.length === 0 || entry.phase === "climbing" && entry.rung > rungs.length) {
      const run = entry.section === null ? null : sectionRun(db, subject, entry.section);
      state = run?.status === "planning" ? "ladder_planning" : run !== null && sectionHeld(run, now) ? "ladder_paused" : "no_ladder";
      note = run === null || run.status === "planned" ? null : run.note;
      ladderFailed = run?.status === "failed";
    } else if (waiting === null) {
      const talking = conversations.has(entry.id);
      const needs = talking ? null : waitsForSkill(db, entry, plan, rungs, checks);
      state =
        talking ? "in_conversation" : needs !== null ? "waiting_for_skill" : failure !== null ? "write_failed" : writerHeld && deps.writer?.isWriting(entry.id) !== true ? "paused" : "being_written";
      note = needs ?? failure?.message ?? null;
    }

    const priorities = entry.courses.map((c) => targets.subjects.get(c.subject ?? "")?.priority);
    const priority = PRIORITIES.find((p) => priorities.includes(p));
    const covering = entry.courses.flatMap((c) =>
      c.subject === null || targets.subjects.get(c.subject)?.priority === "off" ? [] : goalsCovering(targets.goals, c.subject, entryConceptKeys(c), today),
    );
    const goal = nearestGoal(covering);
    const lastDay = [...attempts.map((a) => a.day), ...(wordDays.has(entry.id) ? [wordDays.get(entry.id) as string] : [])].sort().at(-1) ?? null;

    let dueOn: string | null = null;
    let timeFactor = 0;
    const target = entryTarget(targets, entry);
    if (entry.phase === "mastered") {
      if (entry.memory !== null && target !== null) {
        dueOn = nextUpkeepDay(entry.memory, target, theta);
        const found = weakDue.get(entry.id);
        if (found !== undefined && found < dueOn) dueOn = found;
        timeFactor = clamp01((target - recallOnDay(entry.memory, today, theta)) / UPKEEP_FULL_FALL);
      }
    } else if (entry.phase === "climbing") {
      const since = lastDay ?? entry.joinedNewDay ?? today;
      const figure = priority === undefined ? null : PRIORITY_INFO[priority].target;
      timeFactor = clamp01(((dayNumber(today) - dayNumber(since)) / CLIMB_FULL_DAYS) * ((figure ?? MEDIUM_TARGET) / MEDIUM_TARGET));
    }
    // Recent trouble (PD-22): the misses and the weak findings among the entry's last 5 attempts and findings, newest last.
    const events = [...attempts.map((a) => ({ at: a.at, bad: a.counted === "miss" })), ...(weakAt.get(entry.id) ?? []).map((at) => ({ at, bad: true }))].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const trouble = events.slice(-TROUBLE_WINDOW).filter((x) => x.bad).length;
    const goalFactor = goal === null ? 0 : clamp01(1 - (dayNumber(goal.dueDate as string) - dayNumber(today)) / GOAL_FADE_DAYS);
    const score = BEST_WEIGHTS.goal * goalFactor + BEST_WEIGHTS.trouble * (trouble / TROUBLE_WINDOW) + BEST_WEIGHTS.time * timeFactor;

    // A skill that climbs on for a course the filter leaves out, past the rung every shown course needs, is mastered for the shown
    // courses: it stands in All mastered skills, with the courses it is still in progress for (the user, 2026-12-20).
    const doneHere = entry.phase === "climbing" && reached(entry);
    const row: PracticeRow = {
      entryId: entry.id,
      subject,
      subjectName: courseNames({ ...entry, courses: entry.visible }, names),
      section: entry.section ?? "",
      key: entry.key,
      title: entry.title,
      kind: entry.kind === "capstone" ? "capstone" : "skill",
      phase: doneHere ? "mastered" : entry.phase,
      rung: Math.min(entry.rung, topRung(rungs) || entry.rung),
      rungCount: topRung(rungs),
      target: entry.target,
      where: workspace === null ? null : whereText(workspace, url, siteName(subject)),
      minutes: waiting?.minutes ?? null,
      state,
      note,
      ...(ladderFailed ? { ladderFailed } : {}),
      dueOn,
      lastDay,
      ...(doneHere ? { inProgressFor: courseNames({ ...entry, courses: entry.courses.filter((c) => !reached(c)) }, names) } : {}),
      ...(waiting?.source == null ? {} : { from: sourceLine(waiting.source) }),
    };
    items.push({
      entry,
      row,
      goal,
      score,
      trouble,
      sortDay: lastDay ?? entry.joinedNewDay ?? entry.masteredDay ?? today,
      priorityPlace: priority === undefined ? PRIORITIES.length : PRIORITIES.indexOf(priority),
      joinedAt: joinedAt(entry.noteId === null ? undefined : startedAt.get(entry.noteId), entry.joinedNewDay),
    });
  }
  return { today, items, all };
}

// ---- Tiers and sorts ----------------------------------------------------------------------------------------------

type Compare = (a: Prepared, b: Prepared) => number;

const byBest: Compare = (a, b) => b.score - a.score || a.entry.position - b.entry.position || a.entry.id - b.entry.id;

/** The order of a sort inside one tier; every sort falls back to Best order for ties, and the goal sort is Best order inside a goal's group (the groups are already by date). */
function comparator(sort: PracticeSort): Compare {
  if (sort === "untouched") return (a, b) => (a.sortDay < b.sortDay ? -1 : a.sortDay > b.sortDay ? 1 : 0) || byBest(a, b);
  if (sort === "trouble") return (a, b) => b.trouble - a.trouble || byBest(a, b);
  return byBest;
}

/** The New list's one fixed order (PD-22): the subject's priority, then the oldest lesson first. */
const byNew: Compare = (a, b) => a.priorityPlace - b.priorityPlace || (a.joinedAt < b.joinedAt ? -1 : a.joinedAt > b.joinedAt ? 1 : 0) || a.entry.position - b.entry.position || a.entry.id - b.entry.id;

/** A list's two tiers: the entries under their goals (the nearer date first), then the rest. */
function tiers(items: readonly Prepared[], compare: Compare): PracticeList {
  const groups = new Map<number, { goal: GoalSetting; rows: Prepared[] }>();
  const rest: Prepared[] = [];
  for (const p of items) {
    if (p.goal === null) rest.push(p);
    else (groups.get(p.goal.id) ?? groups.set(p.goal.id, { goal: p.goal, rows: [] }).get(p.goal.id)!).rows.push(p);
  }
  const tier1: GoalGroup[] = [...groups.values()]
    .sort((a, b) => ((a.goal.dueDate as string) < (b.goal.dueDate as string) ? -1 : (a.goal.dueDate as string) > (b.goal.dueDate as string) ? 1 : a.goal.id - b.goal.id))
    .map((g) => ({ goalId: g.goal.id, goalName: g.goal.name, dueDate: g.goal.dueDate as string, rows: g.rows.sort(compare).map((p) => p.row) }));
  return { tier1, tier2: rest.sort(compare).map((p) => p.row), count: items.length };
}

/** The Practice page for a sort and a subject filter. */
export function practicePage(deps: ListsDeps, options: PracticePageOptions): PracticePageView {
  const { db } = deps;
  const shown = shownBy(options);
  const { today, items, all } = prepare(deps, shown);
  const compare = comparator(options.sort);
  const due = items.filter((p) => p.entry.phase === "mastered" && p.row.dueOn !== null && p.row.dueOn <= today);
  const mastered = items
    .filter((p) => p.row.phase === "mastered")
    .map((p) => p.row)
    .sort((a, b) => (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31") || a.title.localeCompare(b.title));
  const withEntries = new Set(all.flatMap((e) => e.courses.map((c) => c.subject)));
  return {
    today,
    sort: options.sort,
    filter: options.subjects,
    subjects: (learnerContext(db)?.subjects ?? []).map((s) => ({ code: s.code, name: s.name, hasPractice: withEntries.has(s.code), sections: filterSections(db, s.code) })),
    inProgress: tiers(items.filter((p) => p.row.phase === "climbing"), compare),
    due: tiers(due, compare),
    fresh: tiers(items.filter((p) => p.entry.phase === "new"), byNew),
    mastered,
    waiting: waitingSections(db, shown, today, all),
    held: heldSummary(deps, items, shown),
    saved: savedConversation(db),
  };
}

/**
 * The entries of the Practice plans that have not joined New (`prepare` has just joined every one that may), grouped by section in
 * teaching order, for the subjects shown. A capstone names the skills it still waits for.
 */
function waitingSections(db: StudyDb, shown: Shown, today: string, all: PracticeWork[]): PracticeWaitingSection[] {
  // The notes whose class has not covered their topic yet (a course learned in class that follows its timetable).
  const forClass = classWaits(db, today);
  const written = new Set((db.prepare("SELECT note_id FROM plan_concepts WHERE status IN ('done', 'existing')").all() as { note_id: string }[]).map((r) => r.note_id));
  const names = new Map((learnerContext(db)?.subjects ?? []).map((s) => [s.code, s.name]));
  const byKey = workByKey(all);
  const inClass = classCourses(db);
  const out: PracticeWaitingSection[] = [];
  for (const e of all) {
    if (isListed(e) || e.kind === "rehearsal" || e.subject === null || !e.courses.some((c) => shown(c.subject, c.section))) continue;
    const visible = e.courses.filter((c) => shown(c.subject, c.section));
    const subject = visible[0]?.subject ?? e.subject;
    const section = visible[0]?.section ?? "";
    const subjectName = courseNames({ ...e, courses: visible }, names);
    let group = out.find((g) => g.subject === subject && g.section === section && g.subjectName === subjectName);
    if (group === undefined) out.push((group = { subject, subjectName, section, rows: [] }));
    const needs =
      e.kind === "capstone"
        ? e.needs.flatMap((k) => {
            const need = byKey(subject, k);
            return need === undefined || reached(need) ? [] : [need.title];
          })
        : [];
    // A written note of a course learned in class waits only for its class; the row then names the topic, which can be started now.
    const wait = e.kind === "skill" && e.noteId !== null && written.has(e.noteId) ? forClass.get(e.noteId) : undefined;
    const waitsFor = e.kind === "capstone" ? "skills" : wait !== undefined ? "class" : inClass.has(subject) ? "note" : "lesson";
    const topic = wait === undefined ? null : { subject: wait.subject, id: wait.topic.id, title: wait.topic.title, day: wait.topic.coverDay as string };
    group.rows.push({ entryId: e.id, kind: e.kind, title: e.title, noteId: e.kind === "skill" ? e.noteId : null, waitsFor, topic, needs });
  }
  return out;
}

/** A mastered entry's next upkeep day now, or null when it has none (its subject is Off, or it is not mastered). */
export function nextUpkeepOf(deps: Pick<ListsDeps, "db" | "clock">, entryId: number): string | null {
  const clock = deps.clock ?? systemClock;
  const entry = entryById(deps.db, entryId);
  if (entry === null || !entry.active || entry.phase !== "mastered" || entry.memory === null) return null;
  const today = studyDayOf(clock());
  const target = entryTarget(loadTargetContext(deps.db, today), entry);
  if (target === null) return null;
  const due = nextUpkeepDay(entry.memory, target, currentPracticeFit(deps.db, today, clock).theta);
  const found = weakDueDay(deps.db, entry.id);
  return found !== null && found < due ? found : due;
}

/** Home's Practice card (PD-36): the three lists' counts, and the top entry by Best order, which the card opens. */
export function homePractice(deps: ListsDeps): HomePractice {
  const { today, items } = prepare(deps, EVERYTHING);
  const climbing = items.filter((p) => p.entry.phase === "climbing");
  const due = items.filter((p) => p.entry.phase === "mastered" && p.row.dueOn !== null && p.row.dueOn <= today);
  const fresh = items.filter((p) => p.entry.phase === "new");
  const best = [...climbing, ...due].sort(byBest)[0];
  const first = best ?? [...fresh].sort(byNew)[0];
  const list: "in_progress" | "due" | "new" = best === undefined ? "new" : best.entry.phase === "climbing" ? "in_progress" : "due";
  const status = deps.writer?.status();
  return {
    any: items.length > 0,
    fresh: fresh.length,
    inProgress: climbing.length,
    due: due.length,
    top: first === undefined ? null : { entryId: first.row.entryId, title: first.row.title, subjectName: first.row.subjectName, minutes: first.row.minutes, list, state: first.row.state },
    writing: status === undefined ? 0 : status.waiting + status.writing,
    held: heldSummary(deps, items, EVERYTHING),
    saved: savedConversation(deps.db),
  };
}

// What the window shows of the Librarian's work: each subject's course, from its plan
// to the progress of its notes. Everything is read from the saved state.
import type { StudyDb } from "../db.ts";
import type { NoteStore } from "../notes/store.ts";
import type { SourceStore } from "../sources/store.ts";
import type {
  AdditionView,
  AtYesView,
  ConceptMark,
  ConceptView,
  CoursePlan,
  CoursesView,
  CourseStage,
  GoalDate,
  MoreCourse,
  MoreStage,
  PlanConcept,
  PlanEdits,
  PlanPart,
  PlanPartView,
  PlanRepairs,
  PlanSection,
  QueueItemView,
  RefineFile,
  RefineMarks,
  RefineView,
  SplitView,
  StudiedSectionView,
  SubjectCourse,
  UnsureView,
} from "../../shared/courses.ts";
import type { SubjectMode } from "../../shared/first-run.ts";
import { usageWaitNote } from "../calls/plan-usage.ts";
import { materialRows, readableBy, usesInForce } from "../materials/uses.ts";
import { materialNeeds } from "../materials/view.ts";
import { NO_MATERIAL_NEEDS } from "../../shared/materials.ts";
import { studyDayOf } from "../study-day.ts";
import { dayNumber } from "../review/days.ts";
import { readGoals, type GoalSetting } from "../review/inputs.ts";
import { timetableNeeds } from "../timetable/view.ts";
import { ownPageIds } from "../sources/own-pages.ts";
import { writtenAtYes } from "./at-yes.ts";
import { conceptsOf, conceptsToWrite, withDepthChoice } from "./plan.ts";
import { isDeeper } from "./lenses.ts";
import { deepestTaught, type Taught } from "../teach/taught.ts";
import { aheadCount, dependenciesOf, NOTES_AHEAD, pendingNotes, waitingFor } from "./ahead.ts";
import { notesAtOnce } from "./at-once.ts";
import { courseSections } from "./sections.ts";
import { studiedConceptKeys } from "./studied.ts";
import { conceptRows, filesRead, getPause, getUsageStopped, openMore, openRefine, planRow, planRows, refineFiles, startedNoteIds, type ConceptRow, type MoreRow, type PlanRow } from "./state.ts";

const TITLE_FALLBACK = "(unnamed)";

/**
 * What a queued plan, refine or plan for new pages says while the usage stop holds the planner back
 * (the Librarian keeps which jobs are held, with when each may start); null when it is not held.
 */
function plannerWaitNote(db: StudyDb): string | null {
  const held = getUsageStopped(db)["course_planner"];
  const now = new Date();
  if (held === undefined || Date.parse(held.until) <= now.getTime()) return null;
  return usageWaitNote(db, "course_planner", new Date(held.until), now);
}

/** The names of the user's pages a concept is written from, in the order the plan gives them. */
function pageNames(concept: PlanConcept, sources: SourceStore | undefined): string[] {
  const names = concept.passages.flatMap((p) => {
    if (sources === undefined) return [p.source];
    const record = sources.record(p.source);
    return record !== null && record.kind === "yours" ? [record.short] : [];
  });
  return [...new Set(names)];
}

/** The older notes a plan would split, by note id: the title and the name of the first course that holds each (for the yes page). */
function splitSources(db: StudyDb, plan: CoursePlan): Map<string, { title: string; course: string }> {
  const found = new Map<string, { title: string; course: string }>();
  const wanted = new Set(conceptsOf(plan).flatMap((c) => ((c.splitFrom ?? null) === null ? [] : [c.splitFrom as string])));
  if (wanted.size === 0) return found;
  const names = new Map((db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  for (const r of conceptRows(db)) {
    if (wanted.has(r.noteId) && !found.has(r.noteId)) found.set(r.noteId, { title: r.title, course: names.get(r.subject) ?? r.subject });
  }
  return found;
}

/**
 * Whether a concept of a plan is ticked "Studied before" on the yes page: the user's tick on the concept, else their tick on its section,
 * else the planner's mark on the section.
 */
export function studiedTick(section: PlanSection, key: string, edits: PlanEdits): boolean {
  return edits.studiedConcepts?.[key] ?? edits.studied?.[section.title] ?? (section.studiedBefore ?? null) !== null;
}

/** What a plan's yes page shows: the concepts from the pages (or the course), and the recommended additions apart from them. */
function planPartView(
  plan: CoursePlan,
  edits: PlanEdits,
  sources: SourceStore | undefined,
  course: ReadonlyMap<string, string> = new Map(),
  marks: RefineMarks | null = null,
  repairs: PlanRepairs | null = null,
  older: ReadonlyMap<string, { title: string; course: string }> = new Map(),
  taught: ReadonlyMap<string, Taught> = new Map(),
): Pick<PlanPartView, "sections" | "additions" | "unsure" | "splits" | "refined" | "repairs"> {
  const markOf = (key: string): ConceptMark | null => (marks === null ? null : marks.added.includes(key) ? "new" : marks.changed.includes(key) ? "changed" : null);
  const all = conceptsOf(plan);
  const additions = plan.additions ?? [];
  // A prerequisite is a concept of this plan, or (for pages added later) one the course already has.
  const titles = new Map([...course, ...[...all, ...additions].map((c): [string, string] => [c.key, c.title])]);
  const dropped = new Set(edits.dropped);
  const fixed = new Set(repairs?.fixed ?? []);
  const unsplit = new Set(edits.unsplit ?? []);
  const splitOf = (c: PlanConcept): ConceptView["split"] => ((c.splitFrom ?? null) === null ? null : { from: c.splitFrom as string, ticked: !unsplit.has(c.key) });
  const withEditsOf = <C extends PlanConcept>(c: C): C => withDepthChoice(c, edits);
  // A concept is written unless it was dropped; an addition only if it was ticked.
  const written = [...all.filter((c) => !dropped.has(c.key)), ...additions.filter((a) => edits.added.includes(a.key))];
  return {
    sections: plan.sections.map((s) => {
      const ticks = s.concepts.filter((c) => !dropped.has(c.key)).map((c) => studiedTick(s, c.key, edits));
      return {
      title: s.title,
      chapter: s.chapter ?? null,
      studied: ticks.length > 0 && ticks.every((t) => t),
      studiedSome: ticks.some((t) => t) && !ticks.every((t) => t),
      concepts: s.concepts.map(withEditsOf).map((c): ConceptView => ({
        key: c.key,
        title: c.title,
        idea: c.idea,
        kind: c.kind,
        keyInsight: c.keyInsight ?? null,
        depth: c.depth,
        depthReason: c.depthReason,
        dropped: dropped.has(c.key),
        studied: studiedTick(s, c.key, edits),
        existingNote: c.existingNote,
        deeper: c.existingNote !== null && isDeeper(c.depth, taught.get(c.existingNote)?.depth ?? c.depth),
        prerequisites: c.prerequisites.map((p) => titles.get(p) ?? p),
        neededBy: written.filter((o) => o.prerequisites.includes(c.key)).map((o) => o.title),
        fromPages: pageNames(c, sources),
        whyHere: c.whyHere ?? null,
        split: splitOf(c),
        mark: markOf(c.key),
        fixed: fixed.has(c.key),
      })),
      };
    }),
    additions: additions.map(withEditsOf).map((a): AdditionView => ({
      key: a.key,
      title: a.title,
      idea: a.idea,
      kind: a.kind,
      keyInsight: a.keyInsight ?? null,
      depth: a.depth,
      depthReason: a.depthReason,
      reason: a.reason,
      ticked: edits.added.includes(a.key),
      prerequisites: a.prerequisites.map((p) => titles.get(p) ?? p),
      neededBy: written.filter((o) => o.prerequisites.includes(a.key)).map((o) => o.title),
      mark: markOf(a.key),
      fixed: fixed.has(a.key),
    })),
    splits: all.flatMap((c): SplitView[] => {
      const split = splitOf(c);
      const from = split === null ? undefined : older.get(split.from);
      return split === null || dropped.has(c.key) ? [] : [{ key: c.key, title: c.title, fromId: split.from, fromTitle: from?.title ?? split.from, fromCourse: from?.course ?? "its course", ticked: split.ticked }];
    }),
    refined: marks === null ? null : { summary: marks.summary, dropped: marks.dropped },
    repairs: repairs === null || repairs.problems.length === 0 ? null : repairs.problems,
    unsure: (plan.unsure ?? []).map(
      (u): UnsureView => ({
        key: u.key,
        summary: u.summary,
        file: sources?.record(u.source)?.short ?? u.source,
        reason: u.reason,
        ticked: edits.taught.includes(u.key),
        concept: titles.get(u.concept) ?? null,
      }),
    ),
  };
}

/**
 * What a plan's yes sets writing at once (at-yes.ts), for the line beside the yes button. A concept counts as ticked studied before as
 * the yes page shows it (studiedTick); a plan of pages added later goes after the course's own concepts, with their marks.
 */
function atYesOf(db: StudyDb, subject: string, plan: CoursePlan, edits: PlanEdits, part: PlanPart, inClass: boolean): AtYesView {
  const ticks = new Map(plan.sections.flatMap((s) => s.concepts.map((c): [string, boolean] => [c.key, studiedTick(s, c.key, edits)])));
  const others = planRows(db)
    .filter((p) => p.status === "approved" && p.subject !== subject)
    .map((p) => ({ subject: p.subject, rows: conceptRows(db, p.subject), forward: p.plan?.forwardLinks ?? [] }));
  return writtenAtYes({
    subject,
    before: part === "more" ? conceptRows(db, subject) : [],
    added: conceptsToWrite(plan, edits).map((concept) => ({ concept, studied: ticks.get(concept.key) ?? false })),
    studiedBefore: part === "more" ? studiedConceptKeys(db, subject) : new Set(),
    // The writer waits on the course plan's own forward links, also once a later plan has its yes.
    forward: planRow(db, subject)?.plan?.forwardLinks ?? [],
    others,
    started: startedNoteIds(db),
    inClass,
  });
}

/** The nearest goal with a date ahead that is ticked for the course; a goal whose day is today leaves no day to study in. */
function nearestGoalDate(goals: readonly GoalSetting[], subject: string, today: string): GoalDate | null {
  const dated = goals.filter((g) => !g.done && g.dueDate !== null && g.dueDate > today && g.subjects.includes(subject));
  const nearest = dated.sort((a, b) => (a.dueDate as string).localeCompare(b.dueDate as string))[0];
  if (nearest === undefined) return null;
  const dueDate = nearest.dueDate as string;
  return { name: nearest.name, dueDate, days: dayNumber(dueDate) - dayNumber(today) };
}

/** A course's sections after its yes, each concept with its depth in this course and whether it counts as studied before (studied.ts). */
function studiedSectionsView(db: StudyDb, subject: string): StudiedSectionView[] {
  const studied = studiedConceptKeys(db, subject);
  const rows = new Map(conceptRows(db, subject).map((r) => [r.key, r] as const));
  return courseSections(db, subject).map((s) => {
    const ticked = s.concepts.filter((c) => studied.has(c.key)).length;
    return {
      title: s.title,
      chapter: s.chapter,
      concepts: s.concepts.length,
      keys: s.concepts.map((c) => c.key),
      studied: ticked === s.concepts.length,
      some: ticked > 0 && ticked < s.concepts.length,
      items: s.concepts.map((c) => {
        const row = rows.get(c.key) as ConceptRow;
        return { key: c.key, title: c.title, idea: row.entry.idea, depth: row.depth, studied: studied.has(c.key) };
      }),
    };
  });
}

function moreView(db: StudyDb, more: MoreRow, sources: SourceStore | undefined, course: ReadonlyMap<string, string>, inClass: boolean): MoreCourse {
  const ready = more.status === "ready" && more.plan !== null;
  const part = ready
    ? { ...planPartView(more.plan as CoursePlan, more.edits, sources, course, more.marks, more.repairs, splitSources(db, more.plan as CoursePlan), deepestTaught(db)), atYes: atYesOf(db, more.subject, more.plan as CoursePlan, more.edits, "more", inClass) }
    : { sections: [], additions: [], unsure: [], splits: [], refined: null, repairs: null, atYes: null };
  return {
    stage: more.status as MoreStage,
    note: more.status === "queued" && more.note === null ? plannerWaitNote(db) : more.note,
    summary: more.plan?.summary ?? null,
    references: [],
    pages: more.pages.map((id) => sources?.record(id)?.short ?? id),
    text: more.text,
    ...part,
    refine: refineView(db, sources, more.subject, "more"),
  };
}

// ---- Refining ---------------------------------------------------------------------------------

/**
 * Why a refine cannot be started now, in plain words; null when it can. Before the course's yes
 * (and before the yes of a plan for later concepts) a refine rewrites the plan that waits; after the
 * course's yes it adds a plan for later concepts, so it waits while one is being made or is open.
 */
export function refineBlocked(db: StudyDb, subject: string, part: PlanPart): string | null {
  const plan = planRow(db, subject);
  if (plan === null) return "This course has no plan yet.";
  const more = openMore(db, subject);
  if (part === "more") {
    if (more === null || more.status !== "ready") return "No new concepts are waiting to be confirmed.";
  } else if (plan.status === "queued" || plan.status === "planning") {
    return "The course is still being planned. Refining works once the plan is ready.";
  } else if (plan.status === "failed") {
    return "The course plan did not work out. Plan it again first.";
  } else if (plan.status === "approved" && more !== null) {
    if (more.status === "queued" || more.status === "planning") return "The app is still planning the new concepts from your earlier input. Refining works once they are ready.";
    if (more.status === "ready") return "Your new concepts are waiting to be confirmed. Refine them there, or confirm them first.";
  }
  const open = openRefine(db, subject, part);
  if (open !== null && open.status !== "failed") return "The app is already refining this plan.";
  return null;
}

/** The "Refine the plan" area of one plan of a subject. */
function refineView(db: StudyDb, sources: SourceStore | undefined, subject: string, part: PlanPart): RefineView {
  const open = openRefine(db, subject, part);
  // The course's files a refine could read: the ones a planner may read (materials/uses.ts) that no plan has read yet.
  const read = filesRead(db, subject);
  const picked = new Set(refineFiles(db, subject));
  const rows = materialRows(db, subject);
  const files: RefineFile[] =
    sources === undefined
      ? []
      : ownPageIds(sources, subject, readableBy(db, subject, "planner"))
          .filter((id) => picked.has(id) || !read.has(id))
          .flatMap((id) => {
            const record = sources.record(id);
            if (record === null) return [];
            const uses = usesInForce(rows.get(id) ?? null);
            return [{ id, name: record.fileName ?? record.title, path: record.path ?? null, kind: rows.get(id)?.kind ?? "", forGaps: uses.includes("gaps") && !uses.includes("teach"), picked: picked.has(id) }];
          });
  return {
    stage: open === null ? "idle" : open.status === "failed" ? "failed" : "refining",
    note: open?.status === "failed" ? open.note : open?.status === "queued" ? plannerWaitNote(db) : null,
    blocked: refineBlocked(db, subject, part),
    files,
    addsOnly: part === "course" && planRow(db, subject)?.status === "approved",
  };
}

/** The statuses of a concept whose note is still to be written. */
const NOT_WRITTEN_YET: ReadonlySet<string> = new Set(["shell", "queued", "writing"]);

function queueView(rows: readonly ConceptRow[], forward: readonly { earlier: string; later: string }[], pending: ReadonlyMap<string, string>): QueueItemView[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return rows.map((r) => {
    const waiting = r.status === "queued" || r.status === "writing" ? waitingFor(r, forward, byKey, pending) : [];
    const after = dependenciesOf(r, forward).filter((k) => NOT_WRITTEN_YET.has(byKey.get(k)?.status ?? ""));
    return { key: r.key, noteId: r.noteId, title: r.title || TITLE_FALLBACK, status: r.status, problem: r.problem, waitingFor: waiting, after, asked: r.asked, urgent: r.urgent > 0 };
  });
}

/**
 * "done" means every concept is written (or dropped, or already in the Library). While a note is being written,
 * waiting its turn or failed the course is "writing"; when only shells are left it is "ahead": the app is not
 * writing, and writes the rest as the user comes close to them.
 */
function stageOf(plan: PlanRow, rows: readonly ConceptRow[]): CourseStage {
  if (plan.status === "approved") {
    if (rows.every((r) => r.status === "done" || r.status === "dropped" || r.status === "existing")) return "done";
    return rows.some((r) => r.status === "queued" || r.status === "writing" || r.status === "failed") ? "writing" : "ahead";
  }
  return plan.status === "queued" ? "queued" : plan.status;
}

/** Whether a call is sorting a course's files now, and why the last one did not work out (the Materials object knows; materials.ts). */
export type SortingNow = Parameters<typeof materialNeeds>[3];


/**
 * The courses for the window. `sources` gives the names of the user's pages on the yes page;
 * without it the pages show by their ids. `sorting` is for what each course's materials wait for.
 */
export function coursesView(db: StudyDb, sources?: SourceStore, _notes?: NoteStore, sorting?: SortingNow): CoursesView {
  const subjectRows = db.prepare("SELECT code, name, mode, in_class FROM subjects ORDER BY position").all() as { code: string; name: string; mode: SubjectMode; in_class: number }[];
  const info = new Map(subjectRows.map((s, order) => [s.code, { ...s, order }]));
  const all = conceptRows(db);
  const pending = pendingNotes(all);
  const started = startedNoteIds(db);
  const today = studyDayOf(new Date());
  const goals = readGoals(db);
  const subjects: SubjectCourse[] = planRows(db).map((plan) => {
    const rows = all.filter((r) => r.subject === plan.subject);
    const forward = plan.plan?.forwardLinks ?? [];
    const inClass = info.get(plan.subject)?.in_class === 1;
    const part =
      plan.status === "ready" && plan.plan !== null
        ? { ...planPartView(plan.plan, plan.edits, sources, new Map(), plan.marks, plan.repairs, splitSources(db, plan.plan), deepestTaught(db)), atYes: atYesOf(db, plan.subject, plan.plan, plan.edits, "course", inClass) }
        : { sections: [], additions: [], unsure: [], splits: [], refined: null, repairs: null, atYes: null };
    const more = openMore(db, plan.subject);
    return {
      code: plan.subject,
      name: info.get(plan.subject)?.name ?? plan.subject,
      order: info.get(plan.subject)?.order ?? subjectRows.length,
      mode: info.get(plan.subject)?.mode ?? "taught",
      inClass,
      stage: stageOf(plan, rows),
      note: plan.status === "queued" && plan.note === null ? plannerWaitNote(db) : plan.note,
      summary: plan.plan?.summary ?? null,
      references: plan.plan?.references ?? [],
      ...part,
      queue: plan.status === "approved" ? queueView(rows, forward, pending) : [],
      ahead: plan.status === "approved" ? aheadCount(rows, started) : 0,
      writtenUnstarted: plan.status === "approved" ? rows.filter((r) => r.status === "done" && !started.has(r.noteId)).length : 0,
      studiedSections: plan.status === "approved" ? studiedSectionsView(db, plan.subject) : [],
      keepAhead: inClass ? null : NOTES_AHEAD,
      goalDate: inClass ? null : nearestGoalDate(goals, plan.subject, today),
      refine: refineView(db, sources, plan.subject, "course"),
      more: more === null ? null : moreView(db, more, sources, new Map(rows.map((r) => [r.key, r.title])), inClass),
      materials: sources === undefined ? NO_MATERIAL_NEEDS : materialNeeds(db, sources, plan.subject, sorting),
      timetable: timetableNeeds(db, plan.subject, today),
    };
  });
  return { subjects, pause: getPause(db), atOnce: notesAtOnce(db) };
}

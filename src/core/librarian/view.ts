// What the window shows of the Librarian's work: each subject's course, from its plan
// to the progress of its notes. Everything is read from the saved state.
import type { StudyDb } from "../db.ts";
import type { NoteStore } from "../notes/store.ts";
import type { SourceStore } from "../sources/store.ts";
import type {
  AdditionView,
  ConceptMark,
  ConceptView,
  CoursePlan,
  CoursesView,
  CourseStage,
  GoalDate,
  MoreCourse,
  MoreStage,
  PlanConcept,
  PlanPart,
  PlanPartView,
  QueueItemView,
  RefineFile,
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
import { countProposal, proposal } from "./at-yes.ts";
import { libraryChange } from "./compare.ts";
import { libraryIndex } from "./library-index.ts";
import { conceptsOf, withDepthChoice, type LibraryIndexEntry } from "./plan.ts";
import { aheadCount, dependenciesOf, NOTES_AHEAD, pendingNotes, waitingFor } from "./ahead.ts";
import { notesAtOnce } from "./at-once.ts";
import { courseSections } from "./sections.ts";
import { studiedConceptKeys } from "./studied.ts";
import { conceptRows, courseForwardLinks, filesRead, getPause, getUsageStopped, openMore, openRefine, planRow, planRows, refineFiles, startedNoteIds, type ConceptRow, type MoreRow, type PlanRow } from "./state.ts";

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

interface SplitSource {
  title: string;
  courses: string[];
}

/** A split changes every course still holding the older note. Show the writing course's title even when a reuse has another name. */
function splitSources(db: StudyDb, plan: CoursePlan): Map<string, SplitSource> {
  const found = new Map<string, SplitSource>();
  const wanted = new Set(conceptsOf(plan).flatMap((c) => c.splitFrom ?? []));
  if (wanted.size === 0) return found;
  const holders = db.prepare(
    `SELECT pc.title, pc.status, s.name FROM plan_concepts pc JOIN subjects s ON s.code = pc.subject_code
     WHERE pc.note_id = ? AND pc.status <> 'dropped' ORDER BY s.position`,
  );
  for (const id of wanted) {
    const rows = holders.all(id) as { title: string; status: string; name: string }[];
    const owner = rows.find((r) => r.status === "done") ?? rows[0];
    if (owner !== undefined) found.set(id, { title: owner.title, courses: rows.map((r) => r.name) });
  }
  return found;
}

/** Both kinds of plan show the proposal the yes will apply, including choices about additions and splits. */
function planPartView(
  db: StudyDb,
  row: PlanRow | MoreRow,
  part: PlanPart,
  sources: SourceStore | undefined,
  getIndex: () => LibraryIndexEntry[],
  inClass: boolean,
): Omit<PlanPartView, "summary" | "references" | "refine"> {
  const { plan, edits, marks, repairs, subject } = row;
  if (row.status !== "ready" || plan === null) {
    return { sections: [], additions: [], unsure: [], splits: [], refined: null, repairs: null, atYes: null, counts: null, libraryChange: null };
  }
  const effective = proposal(db, subject, plan, edits, part);
  const { counts, atYes, deeper } = countProposal(db, subject, plan, part, inClass, effective);
  const kept = new Map(effective.kept.map((c) => [c.key, c]));
  const index = getIndex();
  const unwritten = new Set(index.filter((n) => n.written === false).map((n) => n.id));
  const course = new Map(effective.before.map((r) => [r.key, r.title]));
  const older = splitSources(db, plan);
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
  return {
    atYes,
    counts,
    libraryChange: libraryChange(db, index, row.libraryIds, effective.kept),
    sections: plan.sections.map((s) => {
      const ticks = s.concepts.filter((c) => kept.has(c.key)).map((c) => effective.ticks.get(c.key));
      return {
      title: s.title,
      chapter: s.chapter ?? null,
      studied: ticks.length > 0 && ticks.every((t) => t),
      studiedSome: ticks.some((t) => t) && !ticks.every((t) => t),
      // The row shows what the yes keeps (an unticked split becomes a reuse of the older note), with the plan's own split and links.
      concepts: s.concepts.map((planned): ConceptView => {
        const c = kept.get(planned.key) ?? withEditsOf(planned);
        const named = (o: PlanConcept): boolean => o.prerequisites.includes(c.key) || (c.existingNote !== null && planned.splitFrom === c.existingNote && o.prerequisites.includes(c.existingNote));
        return {
        key: c.key,
        title: c.title,
        idea: c.idea,
        kind: c.kind,
        keyInsight: c.keyInsight ?? null,
        depth: c.depth,
        depthReason: c.depthReason,
        dropped: dropped.has(c.key),
        kept: kept.has(c.key),
        studied: effective.ticks.get(c.key) ?? false,
        existingNote: c.existingNote,
        unwritten: c.existingNote !== null && unwritten.has(c.existingNote),
        deeper: deeper.has(c.key),
        prerequisites: planned.prerequisites.map((p) => titles.get(p) ?? p),
        neededBy: effective.kept.filter((o) => o !== c && named(o)).map((o) => o.title),
        fromPages: pageNames(c, sources),
        whyHere: c.whyHere ?? null,
        split: splitOf(planned),
        mark: markOf(c.key),
        fixed: fixed.has(c.key),
        };
      }),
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
      neededBy: effective.kept.filter((o) => o.prerequisites.includes(a.key)).map((o) => o.title),
      mark: markOf(a.key),
      fixed: fixed.has(a.key),
    })),
    splits: all.flatMap((c): SplitView[] => {
      const split = splitOf(c);
      const from = split === null ? undefined : older.get(split.from);
      return split === null || dropped.has(c.key) ? [] : [{ key: c.key, title: c.title, fromId: split.from, fromTitle: from?.title ?? split.from, fromCourses: from?.courses ?? [], ticked: split.ticked }];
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

function moreView(db: StudyDb, more: MoreRow, sources: SourceStore | undefined, index: () => LibraryIndexEntry[], inClass: boolean): MoreCourse {
  const part = planPartView(db, more, "more", sources, index, inClass);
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

function queueView(rows: readonly ConceptRow[], forward: readonly { earlier: string; later: string }[], pending: ReadonlyMap<string, string>, writers: ReadonlyMap<string, ConceptRow>, sharedFailures: ReadonlySet<string>): QueueItemView[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return rows.map((r) => {
    const waiting = r.status === "queued" || r.status === "writing" ? waitingFor(r, forward, byKey, pending) : [];
    const after = dependenciesOf(r, forward).filter((k) => NOT_WRITTEN_YET.has(byKey.get(k)?.status ?? ""));
    const shared = r.status === "existing" ? writers.get(r.noteId) : undefined;
    return {
      key: r.key, noteId: r.noteId, title: r.title || TITLE_FALLBACK, status: r.status, problem: shared?.problem ?? r.problem,
      waitingFor: waiting, after, asked: r.asked, urgent: r.urgent > 0,
      ...(shared && shared.status !== "done" ? { sharedStatus: shared.status } : {}),
      ...(r.status !== "dropped" && sharedFailures.has(r.noteId) ? { sharedFailure: true } : {}),
    };
  });
}

/**
 * "done" means every concept is written (or dropped, or already in the Library). While a note is being written,
 * waiting its turn or failed the course is "writing"; when only shells are left it is "ahead": the app is not
 * writing, and writes the rest as the user comes close to them.
 */
function stageOf(plan: PlanRow, queue: readonly QueueItemView[]): CourseStage {
  if (plan.status === "approved") {
    const statuses = queue.map((r) => r.sharedStatus ?? r.status);
    if (statuses.every((s) => s === "done" || s === "dropped" || s === "existing")) return "done";
    return statuses.some((s) => s === "queued" || s === "writing" || s === "failed") ? "writing" : "ahead";
  }
  return plan.status === "queued" ? "queued" : plan.status;
}

/** Whether a call is sorting a course's files now, and why the last one did not work out (the Materials object knows; materials.ts). */
export type SortingNow = Parameters<typeof materialNeeds>[3];


/**
 * The courses for the window. `sources` gives the names of the user's pages on the yes page;
 * without it the pages show by their ids. `sorting` is for what each course's materials wait for.
 */
export function coursesView(db: StudyDb, sources?: SourceStore, notes?: NoteStore, sorting?: SortingNow): CoursesView {
  const subjectRows = db.prepare("SELECT code, name, mode, in_class FROM subjects ORDER BY position").all() as { code: string; name: string; mode: SubjectMode; in_class: number }[];
  const info = new Map(subjectRows.map((s, order) => [s.code, { ...s, order }]));
  const all = conceptRows(db);
  const pending = pendingNotes(all);
  const writers = new Map(all.filter((r) => r.status !== "existing" && r.status !== "dropped").map((r) => [r.noteId, r]));
  const sharedFailures = new Set(all.filter((r) => r.status === "existing" && writers.get(r.noteId)?.status === "failed").map((r) => r.noteId));
  // Read the files only while a plan needs comparison, once for all waiting plans. Without a store the saved
  // concepts supply the titles and terms (for callers that only have the database).
  let current: LibraryIndexEntry[] | undefined;
  const index = (): LibraryIndexEntry[] => current ??= notes === undefined
    ? all.filter((r) => r.status !== "dropped" && r.status !== "existing").map((r) => ({ id: r.noteId, title: r.title, terms: r.entry.terms, written: r.status === "done" }))
    : libraryIndex(db, notes);
  const started = startedNoteIds(db);
  const today = studyDayOf(new Date());
  const goals = readGoals(db);
  const subjects: SubjectCourse[] = planRows(db).map((plan) => {
    const rows = all.filter((r) => r.subject === plan.subject);
    const forward = courseForwardLinks(db, plan.subject, plan.plan);
    const inClass = info.get(plan.subject)?.in_class === 1;
    const part = planPartView(db, plan, "course", sources, index, inClass);
    const queue = plan.status === "approved" ? queueView(rows, forward, pending, writers, sharedFailures) : [];
    const more = openMore(db, plan.subject);
    return {
      code: plan.subject,
      name: info.get(plan.subject)?.name ?? plan.subject,
      order: info.get(plan.subject)?.order ?? subjectRows.length,
      mode: info.get(plan.subject)?.mode ?? "taught",
      inClass,
      stage: stageOf(plan, queue),
      note: plan.status === "queued" && plan.note === null ? plannerWaitNote(db) : plan.note,
      summary: plan.plan?.summary ?? null,
      references: plan.plan?.references ?? [],
      ...part,
      queue,
      ahead: plan.status === "approved" ? aheadCount(rows, started) : 0,
      writtenUnstarted: queue.filter((r) => (r.status === "done" || (r.status === "existing" && !r.sharedStatus)) && !started.has(r.noteId)).length,
      studiedSections: plan.status === "approved" ? studiedSectionsView(db, plan.subject) : [],
      keepAhead: inClass ? null : NOTES_AHEAD,
      goalDate: inClass ? null : nearestGoalDate(goals, plan.subject, today),
      refine: refineView(db, sources, plan.subject, "course"),
      more: more === null ? null : moreView(db, more, sources, index, inClass),
      materials: sources === undefined ? NO_MATERIAL_NEEDS : materialNeeds(db, sources, plan.subject, sorting),
      timetable: timetableNeeds(db, plan.subject, today),
    };
  });
  return { subjects, pause: getPause(db), atOnce: notesAtOnce(db) };
}

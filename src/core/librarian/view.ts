// What the window shows of the Librarian's work: each subject's course, from its plan
// to the progress of its notes. Everything is read from the saved state.
import type { StudyDb } from "../db.ts";
import type { NoteStore } from "../notes/store.ts";
import type { SourceStore } from "../sources/store.ts";
import { writingStatus } from "../../shared/courses.ts";
import type {
  AdditionView,
  ConceptMark,
  ConceptView,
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
  StudiedSectionView,
  SubjectCourse,
  UnsureView,
} from "../../shared/courses.ts";
import type { SubjectMode } from "../../shared/first-run.ts";
import type { CourseFacts } from "../../shared/notifications.ts";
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
import { conceptsOf, withDepthChoice } from "./plan.ts";
import { toldRepairs } from "./repair-kinds.ts";
import { dependenciesOf, NOTES_AHEAD, pendingNotes, waitingFor } from "./ahead.ts";
import { courseNumbers, WRITE_CONCURRENCY } from "./at-once.ts";
import { isTaught } from "./sifting.ts";
import { courseSections } from "./sections.ts";
import { studiedConceptKeys } from "./studied.ts";
import { depthReviewView } from "./depths.ts";
import { conceptRows, courseForwardLinks, filesRead, getPause, getUsageStopped, openMore, openRefine, planRow, planRows, refineFiles, startedNoteIds, type ConceptRow, type MoreRow, type PlanRow } from "./state.ts";

const TITLE_FALLBACK = "(unnamed)";
type Sources = Pick<SourceStore, "record" | "forSubject">;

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
function pageNames(concept: PlanConcept, sources: Sources | undefined): string[] {
  const names = concept.passages.flatMap((p) => {
    if (sources === undefined) return [p.source];
    const record = sources.record(p.source);
    return record !== null && record.kind === "yours" ? [record.short] : [];
  });
  return [...new Set(names)];
}

/** Both kinds of plan show the proposal the yes will apply. */
function planPartView(
  db: StudyDb,
  row: PlanRow | MoreRow,
  part: PlanPart,
  sources: Sources | undefined,
  unwritten: (id: string) => boolean,
  inClass: boolean,
): Omit<PlanPartView, "summary" | "references" | "refine"> {
  const { plan, edits, marks, repairs, subject } = row;
  if (row.status !== "ready" || plan === null) {
    return { sections: [], additions: [], unsure: [], refined: null, repairs: null, atYes: null, counts: null };
  }
  const effective = proposal(db, subject, plan, edits, part);
  const { counts, atYes, deeper } = countProposal(db, subject, plan, part, inClass, effective);
  const course = new Map(effective.before.map((r) => [r.key, r.title]));
  const markOf = (key: string): ConceptMark | null => (marks === null ? null : marks.added.includes(key) ? "new" : marks.changed.includes(key) ? "changed" : null);
  const all = conceptsOf(plan);
  const additions = plan.additions ?? [];
  // A prerequisite is a concept of this plan, or (for pages added later) one the course already has.
  const titles = new Map([...course, ...[...all, ...additions].map((c): [string, string] => [c.key, c.title])]);
  const dropped = new Set(edits.dropped);
  const told = toldRepairs(repairs, (key) => titles.get(key));
  const fixed = new Set(told.fixed);
  const withEditsOf = <C extends PlanConcept>(c: C): C => withDepthChoice(c, edits);
  return {
    atYes,
    counts,
    sections: plan.sections.map((s) => {
      const ticks = s.concepts.filter((c) => !dropped.has(c.key)).map((c) => effective.ticks.get(c.key));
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
          studied: effective.ticks.get(c.key) ?? false,
          existingNote: c.existingNote,
          unwritten: c.existingNote !== null && unwritten(c.existingNote),
          deeper: deeper.has(c.key),
          prerequisites: c.prerequisites.map((p) => titles.get(p) ?? p),
          neededBy: effective.kept.filter((o) => o.prerequisites.includes(c.key)).map((o) => o.title),
          fromPages: pageNames(c, sources),
          whyHere: c.whyHere ?? null,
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
      section: a.section ?? null,
      ticked: edits.added.includes(a.key),
      prerequisites: a.prerequisites.map((p) => titles.get(p) ?? p),
      neededBy: effective.kept.filter((o) => o.prerequisites.includes(a.key)).map((o) => o.title),
      mark: markOf(a.key),
      fixed: fixed.has(a.key),
    })),
    refined: marks === null ? null : { summary: marks.summary, dropped: marks.dropped },
    repairs: told.problems.length > 0 ? told.problems : null,
    unsure: (plan.unsure ?? []).map(
      (u): UnsureView => ({
        key: u.key,
        summary: u.summary,
        file: sources?.record(u.source)?.short ?? u.source,
        reason: u.reason,
        ticked: isTaught(u, edits),
        concept: titles.get(u.concept) ?? null,
      }),
    ),
  };
}

/** The nearest day ahead that the user prepares for with the course; one that is today leaves no day to study in. */
function nearestGoalDate(goals: readonly GoalSetting[], subject: string, today: string): GoalDate | null {
  const dated = goals.filter((g) => !g.done && g.dueDate !== null && g.dueDate > today && g.subjects.includes(subject));
  const nearest = dated.sort((a, b) => (a.dueDate as string).localeCompare(b.dueDate as string))[0];
  if (nearest === undefined) return null;
  const dueDate = nearest.dueDate as string;
  return { name: nearest.name, dueDate, days: dayNumber(dueDate) - dayNumber(today) };
}

/** A course's sections after its yes, each concept with its depth in this course and whether it counts as studied before (studied.ts). */
function studiedSectionsView(db: StudyDb, plan: PlanRow, concepts: ConceptRow[]): StudiedSectionView[] {
  const subject = plan.subject;
  const studied = studiedConceptKeys(db, subject, concepts);
  const rows = new Map(concepts.map((r) => [r.key, r] as const));
  return courseSections(db, subject, concepts, plan.plan).map((s) => {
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

function moreView(db: StudyDb, more: MoreRow, sources: Sources | undefined, unwritten: (id: string) => boolean, inClass: boolean, refine: RefineView): MoreCourse {
  const part = planPartView(db, more, "more", sources, unwritten, inClass);
  return {
    stage: more.status as MoreStage,
    note: more.status === "queued" && more.note === null ? plannerWaitNote(db) : more.note,
    summary: more.plan?.summary ?? null,
    references: [],
    pages: more.pages.map((id) => sources?.record(id)?.short ?? id),
    files: more.pages,
    text: more.text,
    ...part,
    refine,
  };
}

// ---- Refining ---------------------------------------------------------------------------------

/**
 * Why a refine cannot be started now, in plain words; null when it can. Before the course's yes
 * (and before the yes of a plan for later concepts) a refine rewrites the plan that waits; after the
 * course's yes it adds a plan for later concepts, so it waits while one is being made or is open.
 */
export function refineBlocked(db: StudyDb, subject: string, part: PlanPart): string | null {
  return blockedBy(part, planRow(db, subject), openMore(db, subject), openRefine(db, subject, part));
}

function blockedBy(part: PlanPart, plan: PlanRow | null, more: MoreRow | null, open: ReturnType<typeof openRefine>): string | null {
  if (plan === null) return "This course has no plan yet.";
  if (part === "more") {
    if (more === null || more.status !== "ready") return "No new concepts are waiting to be confirmed.";
  } else if (plan.status === "files") {
    return "The course is not planned yet.";
  } else if (plan.status === "queued" || plan.status === "planning") {
    return "The course is still being planned. Refining works once the plan is ready.";
  } else if (plan.status === "failed") {
    return "The course plan did not work out. Plan it again first.";
  } else if (plan.status === "approved" && more !== null) {
    if (more.status === "files") return "Your new files are not planned yet. Look at them first.";
    if (more.status === "queued" || more.status === "planning") return "The app is still planning the new concepts from your earlier input. Refining works once they are ready.";
    if (more.status === "ready") return "Your new concepts are waiting to be confirmed. Refine them there, or confirm them first.";
  }
  if (open !== null && open.status !== "failed") return open.confirmOnSuccess ? "The plan is being confirmed." : "The app is already refining this plan.";
  return null;
}

/** The course's files a refine could read, shared by the two plans. */
function availableFiles(db: StudyDb, sources: Sources | undefined, subject: string, rows: ReturnType<typeof materialRows>): RefineFile[] {
  if (sources === undefined) return [];
  const read = filesRead(db, subject);
  const picked = new Set(refineFiles(db, subject));
  return ownPageIds(sources, subject, readableBy(db, subject, "planner", rows))
    .filter((id) => picked.has(id) || !read.has(id))
    .flatMap((id) => {
      const record = sources.record(id, subject);
      if (record === null) return [];
      const uses = usesInForce(rows.get(id) ?? null);
      return [{ id, name: record.fileName ?? record.title, path: record.path ?? null, kind: rows.get(id)?.kind ?? "", forGaps: uses.includes("gaps") && !uses.includes("teach"), picked: picked.has(id) }];
    });
}

/** The "Refine the plan" area of one plan of a subject. */
function refineView(db: StudyDb, plan: PlanRow, more: MoreRow | null, part: PlanPart, files: RefineFile[]): RefineView {
  const open = openRefine(db, plan.subject, part);
  return {
    stage: open === null ? "idle"
      : open.confirmOnSuccess ? (open.status === "failed" ? "confirmation_failed" : "confirming")
      : open.status === "failed" ? "failed" : "refining",
    note: open?.status === "failed" ? open.note : open?.status === "queued" ? plannerWaitNote(db) : null,
    blocked: blockedBy(part, plan, more, open),
    files,
    addsOnly: part === "course" && plan.status === "approved",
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
 * "done" means every kept note has its text, whoever writes it. While a note is being written,
 * waiting its turn or failed the course is "writing"; when only shells are left it is "ahead": the app is not
 * writing, and writes the rest as the user comes close to them.
 */
function stageOf(plan: PlanRow, queue: readonly QueueItemView[]): CourseStage {
  if (plan.status === "approved") {
    const statuses = queue.map(writingStatus);
    if (statuses.every((s) => s === "done" || s === "dropped")) return "done";
    return statuses.some((s) => s === "queued" || s === "writing" || s === "failed") ? "writing" : "ahead";
  }
  return plan.status === "queued" ? "queued" : plan.status;
}

/** The open plan for later concepts. New files that were all taken out again leave nothing to look at. */
function moreOf(db: StudyDb, subject: string, sources: Sources | undefined): MoreRow | null {
  const open = openMore(db, subject);
  return open?.status === "files" && sources !== undefined && !open.pages.some((id) => sources.record(id)?.subjects.includes(subject)) ? null : open;
}

/** Whether a call is sorting a course's files now, and why the last one did not work out (the Materials object knows; materials.ts). */
export type SortingNow = Parameters<typeof materialNeeds>[3];


/**
 * The courses for the window. `sources` gives the names of the user's pages on the yes page;
 * without it the pages show by their ids. `sorting` is for what each course's materials wait for.
 */
export function coursesView(db: StudyDb, store?: SourceStore, notes?: NoteStore, sorting?: SortingNow): CoursesView {
  const plans = planRows(db);
  const sources = plans.length === 0 ? undefined : store?.index();
  const subjectRows = db.prepare("SELECT code, name, mode, in_class, purpose FROM subjects ORDER BY position").all() as { code: string; name: string; mode: SubjectMode; in_class: number; purpose: string }[];
  const info = new Map(subjectRows.map((s, order) => [s.code, { ...s, order }]));
  const all = conceptRows(db);
  const pending = pendingNotes(all);
  const writers = new Map(all.filter((r) => r.status !== "existing" && r.status !== "dropped").map((r) => [r.noteId, r]));
  const sharedFailures = new Set(all.filter((r) => r.status === "existing" && writers.get(r.noteId)?.status === "failed").map((r) => r.noteId));
  // A general note can be on disk while its writer still has to trim the older note.
  let written: Set<string> | undefined;
  const unwritten = (id: string): boolean => {
    if (!pending.has(id)) return false;
    if (notes === undefined) return true;
    written ??= notes.ids();
    return !written.has(id);
  };
  const started = startedNoteIds(db);
  const today = studyDayOf(new Date());
  const goals = readGoals(db);
  const atOnce = courseNumbers(db);
  const subjects: SubjectCourse[] = plans.map((plan) => {
    const rows = all.filter((r) => r.subject === plan.subject);
    const forward = courseForwardLinks(db, plan.subject, plan.plan);
    const inClass = info.get(plan.subject)?.in_class === 1;
    const part = planPartView(db, plan, "course", sources, unwritten, inClass);
    const queue = plan.status === "approved" ? queueView(rows, forward, pending, writers, sharedFailures) : [];
    const unstarted = queue.filter((r) => !started.has(r.noteId)).map(writingStatus);
    const more = moreOf(db, plan.subject, sources);
    const materials = materialRows(db, plan.subject);
    const files = availableFiles(db, sources, plan.subject, materials);
    return {
      code: plan.subject,
      name: info.get(plan.subject)?.name ?? plan.subject,
      order: info.get(plan.subject)?.order ?? subjectRows.length,
      mode: info.get(plan.subject)?.mode ?? "taught",
      inClass,
      purpose: info.get(plan.subject)?.purpose ?? "",
      stage: stageOf(plan, queue),
      note: plan.status === "queued" && plan.note === null ? plannerWaitNote(db) : plan.note,
      summary: plan.plan?.summary ?? null,
      references: plan.plan?.references ?? [],
      ...part,
      queue,
      ahead: unstarted.filter((s) => s === "done" || s === "writing" || s === "queued").length,
      writtenUnstarted: unstarted.filter((s) => s === "done").length,
      studiedSections: plan.status === "approved" ? studiedSectionsView(db, plan, rows) : [],
      keepAhead: inClass ? null : NOTES_AHEAD,
      atOnce: atOnce.get(plan.subject) ?? WRITE_CONCURRENCY,
      atOnceOwn: atOnce.has(plan.subject),
      goalDate: inClass ? null : nearestGoalDate(goals, plan.subject, today),
      refine: refineView(db, plan, more, "course", files),
      more: more === null ? null : moreView(db, more, sources, unwritten, inClass, refineView(db, plan, more, "more", files)),
      depths: depthReviewView(db, plan.subject, plannerWaitNote(db)),
      materials: sources === undefined ? NO_MATERIAL_NEEDS : materialNeeds(db, sources, plan.subject, sorting, materials),
      timetable: timetableNeeds(db, plan.subject, today),
    };
  });
  return { subjects, pause: getPause(db) };
}

/**
 * What each course's needs are read from, and nothing else (the Notifications page and the number on the side bar's bell). The number
 * is read after every change of a course, whatever page is shown, so it leaves out what makes the whole view slow: 25 ms where the
 * whole view takes 200 (five courses of 1,160 concepts and 2,400 sources, 2026-12-28).
 */
export function courseFacts(db: StudyDb, store: SourceStore, sorting?: SortingNow): CourseFacts[] {
  const plans = planRows(db);
  // Only the user's own files are asked about.
  const sources = plans.length === 0 ? undefined : store.index("yours");
  const names = new Map((db.prepare("SELECT code, name FROM subjects").all() as { code: string; name: string }[]).map((s) => [s.code, s.name]));
  const today = studyDayOf(new Date());
  const size = (row: PlanRow | MoreRow): CourseFacts["sections"] => (row.status === "ready" ? (row.plan?.sections ?? []) : []).map((s) => ({ concepts: s.concepts.map((c) => c.key) }));
  const refine = (plan: PlanRow, more: MoreRow | null, part: PlanPart): CourseFacts["refine"] => {
    const { stage, note } = refineView(db, plan, more, part, []);
    return { stage, note };
  };
  return plans.map((plan) => {
    const more = moreOf(db, plan.subject, sources);
    return {
      code: plan.subject,
      name: names.get(plan.subject) ?? plan.subject,
      // How far the writing is changes no need: a course that has had its yes is "writing" here.
      stage: plan.status === "approved" ? "writing" : plan.status,
      note: plan.note,
      sections: size(plan),
      refine: refine(plan, more, "course"),
      more: more === null ? null : { stage: more.status as MoreStage, note: more.note, text: more.text, sections: size(more), refine: refine(plan, more, "more") },
      depths: depthReviewView(db, plan.subject, null),
      materials: sources === undefined ? NO_MATERIAL_NEEDS : materialNeeds(db, sources, plan.subject, sorting),
      timetable: timetableNeeds(db, plan.subject, today),
    };
  });
}

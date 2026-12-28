// What a course needs from the user. Home's course banners, the banners of the course's own page in the Library and
// the mark on its line in the Library's list all read the same list of needs, so they never disagree, and each need
// names the page that answers it.
import { writingCounts, type SubjectCourse } from "../../shared/courses.ts";
import { sizeText, type SubjectToolsView } from "../../shared/finder.ts";
import type { SubjectPracticeView } from "../../shared/practice.ts";
import type { BannerTarget } from "../banner-target.ts";
import { planUnderWay } from "./course-work.ts";

export interface Retry {
  action: "plan" | "more" | "refine" | "refine-more" | "depths" | "practice" | "sort" | "timetable" | "tools" | "read" | "intake" | "notes";
  count: number;
  text: string;
  key?: string;
}

/** The stages in which a course has had its yes and shows its writing progress. */
export const WRITING_STAGES: ReadonlySet<SubjectCourse["stage"]> = new Set(["writing", "ahead", "done"]);

/**
 * A page of one course that opens across the Library: the course's plan (its yes page, or the plan that stopped), the new
 * concepts that wait for a yes, the new depths that do, its checking tools, its Practice plan, Refine the plan, its Materials, or its Timetable.
 */
export type CoursePageKind = "plan" | "more" | "depths" | "tools" | "practice" | "refine" | "materials" | "timetable" | "writing";

export interface Need {
  target: BannerTarget;
  retry?: Retry;
  text: string;
  kind: "yes" | "trouble" | "offer";
  /** One line of detail, shown when the pointer rests on the words, such as the tools' names and size; empty when there is none. */
  why: string;
  /** The page of the course that answers it. */
  page: CoursePageKind;
}

/** "1 note" or "2 notes". */
function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "A", "A and B" or "A, B and C". */
function joined(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** "14 concepts in 4 sections", for a plan that waits for its yes. */
function planSize(sections: readonly { concepts: readonly unknown[] }[]): string {
  const concepts = sections.reduce((n, s) => n + s.concepts.length, 0);
  return `${count(concepts, "concept", "concepts")} in ${count(sections.length, "section", "sections")}`;
}

/** What the tool finder picked, in one line: the ticked languages, and the size of the download when it is known. */
function pickLine(tools: SubjectToolsView): string {
  const names = (tools.pick?.languages ?? []).filter((l) => l.ticked).map((l) => l.name);
  const size = tools.pick?.totalBytes ?? null;
  return [joined(names), size === null ? "" : `${sizeText(size)} to download`].filter((part) => part !== "").join(", ");
}

/**
 * Everything inside a course that waits on the user, most urgent first: something to confirm that holds work up,
 * then something that went wrong, then an offer the user may take or leave. Each thing to confirm is worded as an
 * ask, "Please confirm …" (the user, 2026-12-09). The plan's own ask comes with the course's stage, so it is not listed
 * here (`courseNeeds` adds it). An ask is gone as soon as its answer is being worked on (the user, 2026-12-27): the course's line
 * says the work instead (course-work.ts).
 */
function needs(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): Need[] {
  const writing = WRITING_STAGES.has(course.stage);
  const yes: Need[] = [];
  const trouble: Need[] = [];
  const offers: Need[] = [];
  function add(list: Need[], kind: Need["kind"], page: CoursePageKind, target: BannerTarget, text: string, why = "", action?: Retry["action"], count = 1): void {
    const need: Need = { text, kind, page, target, why };
    if (action && count > 0) need.retry = { action, count, text };
    list.push(need);
  }
  if (course.more?.stage === "ready" && course.stage !== "ready" && !planUnderWay(course.more.refine)) {
    // The user has said yes already, and the app could not carry it out.
    if (course.more.refine?.stage === "confirmation_failed") add(trouble, "trouble", "more", "proposal", "New concepts could not be added", course.more.refine.note ?? "");
    else add(yes, "yes", "more", "proposal", "Please confirm the new concepts", planSize(course.more.sections));
  }
  if (writing && course.more?.stage === "files" && !course.materials.sorting) add(yes, "yes", "more", "files", "Please check the new files", "What each is used for, before new concepts are planned from them");
  if (writing && course.depths?.stage === "ready") {
    const changes = course.depths.sections.flatMap((s) => s.changes);
    add(yes, "yes", "depths", "depths", "Please confirm the new depths", `${count(changes.length, "concept", "concepts")} would go to another depth`);
  }
  if (writing && tools !== null) {
    if (tools.stage === "pick") add(yes, "yes", "tools", "tools", "Please confirm the checking tools", pickLine(tools));
    const requests = tools.requests.filter((r) => !r.adding);
    if (requests.length > 0) {
      add(yes, "yes", "tools", "libraries", requests.length === 1 ? "Please confirm a library" : `Please confirm ${requests.length} libraries`, joined(requests.map((r) => r.name)));
    }
    if (tools.stage === "failed") add(trouble, "trouble", "tools", "tools", "Checking tools could not be found", tools.note ?? "", "tools");
  }
  if (writing && practice?.stage === "ready" && !practice.refining) {
    add(yes, "yes", "practice", "skills", "Please confirm the Practice plan", "How each skill of this course is practised");
    if (practice.note) add(trouble, "trouble", "practice", "skills", "Practice plan could not be refined", practice.note);
  }
  // What the course's files wait for is answered on its Materials.
  const files = course.materials;
  if (files.copies > 0) add(yes, "yes", "materials", "copy", files.copies === 1 ? "Please confirm a changed file" : `Please confirm ${files.copies} changed files`, "A file has the name of one this course has, with other words in it");
  // What the course's timetable waits for is answered on its Timetable.
  const table = course.timetable;
  if (table.confirm) add(yes, "yes", "timetable", "timetable", "Please confirm the timetable", "Whether its dates are your own class's, for this term");
  if (table.exams > 0) add(yes, "yes", "timetable", "exam", table.exams === 1 ? "Please confirm an exam" : `Please confirm ${table.exams} exams`, "The app can plan your practice for an exam of the timetable");
  if (table.dates > 0) add(yes, "yes", "timetable", "date", table.dates === 1 ? "Please confirm an exam's new date" : `Please confirm ${table.dates} exams' new dates`, "Your files give another day than the exam's schedule has");
  if (table.failure !== null) add(trouble, "trouble", "timetable", "timetable-failure", "Timetable could not be read", table.failure, "timetable");
  // Before a plan is made from them, the files are sorted and looked at on the plan's own page.
  const looking = course.stage === "files";
  if (files.sortProblem !== null) add(trouble, "trouble", looking ? "plan" : "materials", "sort", "Files could not be sorted", files.sortProblem, "sort");
  if (files.failedFiles > 0) add(trouble, "trouble", "materials", "intake", intakeText(files.failedFiles), "", "intake", files.retryableFiles);
  if (files.failedReads > 0) add(trouble, "trouble", "materials", "read", readText(files.failedReads), "", "read", files.failedReads);
  if (files.failedAdditions > 0) add(trouble, "trouble", "materials", "additions", `${count(files.failedAdditions, "addition", "additions")} to your notes could not be written`, "What your extra reading adds to them");
  if (course.more?.stage === "failed") add(trouble, "trouble", "more", "plan-failure", course.more.text ? "New concepts could not be planned" : "New pages could not be planned", course.more.note ?? "", "more");
  if (course.refine?.stage === "failed") add(trouble, "trouble", writing ? "refine" : "plan", "refine", "Refine failed", course.refine.note ?? "", "refine");
  if (course.more?.refine?.stage === "failed") add(trouble, "trouble", "more", "refine", "Refine failed", course.more.refine.note ?? "", "refine-more");
  if (writing && course.depths?.stage === "failed") add(trouble, "trouble", "depths", "depths", "New depths could not be worked out", course.depths.note ?? "", "depths");
  if (writing && practice?.stage === "failed") add(trouble, "trouble", "practice", "practice", "Practice plan did not work out", practice.note ?? "", "practice");
  // A completed request has a result to read and dismiss, without a new decision on Home.
  if (writing && course.more?.stage === "nothing") add(offers, "offer", "more", "proposal", "No new concepts");
  if (writing && course.depths?.stage === "nothing") add(offers, "offer", "depths", "depths", "No depth changes");
  if (writing && files.additions > 0) add(offers, "offer", "materials", "additions", `Look over the additions to ${count(files.additions, "note", "notes")}`, "They come from your extra reading");
  if (writing && tools?.stage === "offer") add(offers, "offer", "tools", "tools", "Look for checking tools", "They check answers that are code");
  if (writing && practice?.stage === "offer") add(offers, "offer", "practice", "practice", "Set up Practice", "The app plans how this course is practised");
  if (!looking && files.sortProblem === null && files.unsorted > 0) add(offers, "offer", "materials", "sort", `Sort ${count(files.unsorted, "file", "files")}`, "The app says what each file is and what it may be used for");
  return [...yes, ...trouble, ...offers];
}

/**
 * Every need of a course, as the banners of its page in the Library, most urgent first. The stage's own ask leads: a
 * plan to confirm, or a plan that stopped.
 */
export function courseNeeds(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): Need[] {
  const list = needs(course, tools, practice);
  if (course.stage === "ready") {
    if (course.refine?.stage === "confirmation_failed") list.unshift({ text: "Course could not be started", kind: "trouble", page: "plan", target: "proposal", why: course.refine.note ?? "" });
    else if (!planUnderWay(course.refine)) list.unshift({ text: "Please confirm the course plan", kind: "yes", page: "plan", target: "proposal", why: planSize(course.sections) });
  } else if (course.stage === "files" && !course.materials.sorting && course.materials.sortProblem === null)
    list.unshift({ text: "Please check the files", kind: "yes", page: "plan", target: "files", why: "What each is used for, before the course is planned from them" });
  else if (course.stage === "failed") list.unshift({ text: "Planning stopped", kind: "trouble", page: "plan", target: "plan-failure", retry: { action: "plan", count: 1, text: "Planning stopped" }, why: course.note ?? "The plan did not work out." });
  return list;
}

/**
 * The most urgent need, then each other need that the banner's retry button acts on, with "+N more" for the rest. A retry is
 * named in the words beside it, so its button never acts on something the line hides.
 */
function needLabel(list: readonly Need[]): string | null {
  const first = list[0];
  if (first === undefined) return null;
  const named = [first, ...list.slice(1).filter((n) => n.retry !== undefined)];
  const rest = list.length - named.length;
  return named.map((n) => n.text).join(" · ") + (rest > 0 ? ` +${rest} more` : "");
}

export const intakeText = (n: number): string => `${count(n, "file", "files")} you gave could not be read`;
export const readText = (n: number): string => `${count(n, "file", "files")} could not be read for problems`;
export const notesText = (n: number): string => `${count(n, "note", "notes")} could not be written`;

/** The notes of a course that could not be written, as a line such as "1 note could not be written"; null when none failed. */
export function failedNotes(course: SubjectCourse): string | null {
  if (!WRITING_STAGES.has(course.stage)) return null;
  const { failed } = writingCounts(course);
  return failed === 0 ? null : notesText(failed);
}

/** What a course needs the user for on Home: the words of its banner, and the page of the course its Open button shows. */
export interface Attention {
  target: BannerTarget;
  retries: Retry[];
  /** A line of its own after the course's name: "Please confirm the course plan". */
  text: string;
  /** Whether the most urgent thing is an ask or something that went wrong: the banner's colour. */
  kind: "yes" | "trouble";
  page: CoursePageKind;
}

/**
 * What a course needs the user for, as the line Home's banner shows after the course's name, or null when the course
 * needs nothing now. It is the course's list of needs without the offers (an offer waits in the Library).
 */
export function attention(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): Attention | null {
  const list = courseNeeds(course, tools, practice).filter((n) => n.kind !== "offer");
  // Each note has one writer. Its other courses show the failure locally without adding another request on Home.
  const failed = WRITING_STAGES.has(course.stage) ? course.queue.filter((q) => q.status === "failed") : [];
  if (failed.length > 0) {
    const text = notesText(failed.length);
    const retry: Retry = { action: "notes", text, count: failed.length };
    if (failed.length === 1) retry.key = failed[0]!.key;
    list.push({ text, kind: "trouble", why: "", page: "writing", target: "notes", retry });
  }
  return firstNeed(list);
}

function firstNeed(list: Need[]): Attention | null {
  const label = needLabel(list);
  const first = list[0];
  return label === null || first === undefined ? null : { text: label, kind: first.kind === "trouble" ? "trouble" : "yes", page: first.page, target: first.target, retries: list.flatMap((n) => n.retry ?? []) };
}

/**
 * Why a course's line in the Library's list is marked: what Home's banner says for it, or its notes that could not be
 * written, with the colour of the mark (an ask, or something that went wrong). Null when the course needs nothing from
 * the user now.
 */
export function waiting(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): Pick<Attention, "text" | "kind"> | null {
  const waits = firstNeed(courseNeeds(course, tools, practice).filter((n) => n.kind !== "offer"));
  if (waits !== null) return { text: waits.text, kind: waits.kind };
  const failed = failedNotes(course);
  return failed === null ? null : { text: failed, kind: "trouble" };
}

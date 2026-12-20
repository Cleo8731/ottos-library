// What a course needs from the user. Home's course banners, the banners of the course's own page in the Library and
// the mark on its line in the Library's list all read the same list of needs, so they never disagree, and each need
// names the page that answers it.
import type { SubjectCourse } from "../../shared/courses.ts";
import { sizeText, type SubjectToolsView } from "../../shared/finder.ts";
import type { SubjectPracticeView } from "../../shared/practice.ts";
import { writingCounts } from "./Progress.tsx";

/** The stages in which a course has had its yes and shows its writing progress. */
export const WRITING_STAGES: ReadonlySet<SubjectCourse["stage"]> = new Set(["writing", "ahead", "done"]);

/**
 * A page of one course that opens across the Library: the course's plan (its yes page, or the plan that stopped), the new
 * concepts that wait for a yes, its checking tools, its Practice plan, Refine the plan, its Materials, or its Timetable.
 */
export type CoursePageKind = "plan" | "more" | "tools" | "practice" | "refine" | "materials" | "timetable" | "writing";

export interface Need {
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
 * here (`courseNeeds` adds it).
 */
function needs(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): Need[] {
  const writing = WRITING_STAGES.has(course.stage);
  const yes: Need[] = [];
  const trouble: Need[] = [];
  const offers: Need[] = [];
  const add = (list: Need[], kind: Need["kind"], page: CoursePageKind, text: string, why = ""): void => void list.push({ text, kind, page, why });
  if (course.more?.stage === "ready" && course.stage !== "ready") add(yes, "yes", "more", "Please confirm the new concepts", planSize(course.more.sections));
  if (writing && tools !== null) {
    if (tools.stage === "pick") add(yes, "yes", "tools", "Please confirm the checking tools", pickLine(tools));
    if (tools.requests.length > 0) {
      add(yes, "yes", "tools", tools.requests.length === 1 ? "Please confirm a library" : `Please confirm ${tools.requests.length} libraries`, joined(tools.requests.map((r) => r.name)));
    }
  }
  if (writing && practice?.stage === "ready") add(yes, "yes", "practice", "Please confirm the Practice plan", "How each skill of this course is practised");
  // What the course's files wait for is answered on its Materials.
  const files = course.materials;
  if (files.copies > 0) add(yes, "yes", "materials", files.copies === 1 ? "Please confirm a changed file" : `Please confirm ${files.copies} changed files`, "A file has the name of one this course has, with other words in it");
  if (files.solutions > 0) add(yes, "yes", "materials", files.solutions === 1 ? "Please confirm a solution's problem" : `Please confirm the problems of ${files.solutions} solutions`, "The app is not sure which problem a solution answers");
  // What the course's timetable waits for is answered on its Timetable.
  const table = course.timetable;
  if (table.confirm) add(yes, "yes", "timetable", "Please confirm the timetable", "Whether its dates are your own class's, for this term");
  if (table.exams > 0) add(yes, "yes", "timetable", table.exams === 1 ? "Please confirm an exam" : `Please confirm ${table.exams} exams`, "An exam of the timetable can be one of your goals");
  if (table.dates > 0) add(yes, "yes", "timetable", table.dates === 1 ? "Please confirm an exam's new date" : `Please confirm ${table.dates} exams' new dates`, "Your files give another day than the exam's goal has");
  if (table.failure !== null) add(trouble, "trouble", "timetable", "Timetable could not be read", table.failure);
  if (files.sortProblem !== null) add(trouble, "trouble", "materials", "Files could not be sorted", files.sortProblem);
  if (files.failedFiles > 0) add(trouble, "trouble", "materials", `${count(files.failedFiles, "file", "files")} you gave could not be read`);
  if (files.failedReads > 0) add(trouble, "trouble", "materials", `${count(files.failedReads, "file", "files")} could not be read for problems`);
  if (course.more?.stage === "failed") add(trouble, "trouble", "more", "New pages could not be planned", course.more.note ?? "");
  if (writing && practice?.stage === "failed") add(trouble, "trouble", "practice", "Practice plan did not work out", practice.note ?? "");
  // An offer starts something, so it is named for what it starts.
  if (writing && tools?.stage === "offer") add(offers, "offer", "tools", "Look for checking tools", "They check answers that are code");
  if (writing && practice?.stage === "offer") add(offers, "offer", "practice", "Set up Practice", "The app plans how this course is practised");
  if (files.sortProblem === null && files.unsorted > 0) add(offers, "offer", "materials", `Sort ${count(files.unsorted, "file", "files")}`, "The app says what each file is and what it may be used for");
  return [...yes, ...trouble, ...offers];
}

/**
 * Every need of a course, as the banners of its page in the Library, most urgent first. The stage's own ask leads: a
 * plan to confirm, or a plan that stopped.
 */
export function courseNeeds(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): Need[] {
  const list = needs(course, tools, practice);
  if (course.stage === "ready") list.unshift({ text: "Please confirm the course plan", kind: "yes", page: "plan", why: planSize(course.sections) });
  else if (course.stage === "failed") list.unshift({ text: "Planning stopped", kind: "trouble", page: "plan", why: course.note ?? "The plan did not work out." });
  return list;
}

/** The most urgent need, with "+N more" when others wait too. */
function needLabel(list: readonly string[]): string | null {
  if (list.length === 0) return null;
  return list.length === 1 ? list[0]! : `${list[0]!} +${list.length - 1} more`;
}

/** The notes of a course that could not be written, as a line such as "1 note could not be written"; null when none failed. */
export function failedNotes(course: SubjectCourse): string | null {
  if (!WRITING_STAGES.has(course.stage)) return null;
  const { failed } = writingCounts(course);
  return failed === 0 ? null : `${count(failed, "note", "notes")} could not be written`;
}

/** What a course needs the user for on Home: the words of its banner, and the page of the course its Open button shows. */
export interface Attention {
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
  const failed = WRITING_STAGES.has(course.stage) ? course.queue.filter((q) => q.status === "failed").length : 0;
  if (failed > 0) list.push({ text: `${count(failed, "note", "notes")} could not be written`, kind: "trouble", why: "", page: "writing" });
  return firstNeed(list);
}

function firstNeed(list: Need[]): Attention | null {
  const label = needLabel(list.map((n) => n.text));
  const first = list[0];
  return label === null || first === undefined ? null : { text: label, kind: first.kind === "trouble" ? "trouble" : "yes", page: first.page };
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

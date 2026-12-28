// The work the app does on a course now: sorting its files, planning, starting it, a refine, its depths, its checking tools and its
// Practice plan. The course's page in the Library says each as a line, and its line in the list of courses carries a turning mark while
// any of them runs, so the two never disagree. The writing of its notes is counted apart (Outline.tsx).
import type { RefineView, SubjectCourse } from "../../shared/courses.ts";
import type { SubjectToolsView } from "../../shared/finder.ts";
import type { SubjectPracticeView } from "../../shared/practice.ts";

export interface WorkLine {
  text: string;
  /** False while the work only waits, for its turn or for a pause to end. */
  turns: boolean;
}

/** Whether the user's yes to a plan, or a refine of it, is being worked on: the plan then asks for nothing. */
export function planUnderWay(refine: Pick<RefineView, "stage"> | undefined): boolean {
  return refine?.stage === "confirming" || refine?.stage === "refining";
}

export function courseWork(course: SubjectCourse, tools: SubjectToolsView | null, practice: SubjectPracticeView | null, paused: boolean): WorkLine[] {
  const lines: WorkLine[] = [];
  /** Work of the planners: it does not turn while the app's work is paused, and says why it waits when it knows. */
  const plans = (text: string, waits: string | null = null): void => void lines.push(waits === null ? { text, turns: !paused } : { text: waits, turns: false });
  const refines = (refine: RefineView | undefined, yes: string, change: string): void => {
    if (refine?.stage === "confirming") plans(yes, refine.note);
    if (refine?.stage === "refining") plans(change, refine.note);
  };
  if (course.materials.sorting) lines.push({ text: "The app is sorting this course’s files.", turns: true });
  if (course.stage === "queued") plans("", course.note ?? "Waiting to be planned.");
  if (course.stage === "planning") plans("The app is planning this course. This can take half an hour or more.");
  // The yes first compares the plan with a Library that has changed since it was made: 10 to 12 minutes for 161 and 247 concepts, 36 for 292 (2026-12-27).
  refines(course.refine, "The app is starting this course. This can take half an hour or more.", "The app is refining the course plan.");
  // Pages added to a course that waits for its yes only wait too, and its ask says so.
  const more = course.stage === "ready" ? null : course.more;
  if (more?.stage === "queued") plans("", more.note ?? "New concepts for this course are waiting to be planned.");
  if (more?.stage === "planning") plans("The app is planning new concepts for this course.");
  refines(more?.refine, "The app is adding the new concepts. This can take half an hour or more.", "The app is refining the new concepts.");
  if (course.depths?.stage === "waiting") plans("", course.depths.note ?? "The depths of this course are waiting to be gone over.");
  if (course.depths?.stage === "running") plans("The app is going over how deep each concept goes.");
  if (tools?.stage === "finding") lines.push({ text: "The app is looking for checking tools.", turns: true });
  if (tools?.stage === "downloading" || tools?.requests.some((r) => r.adding)) lines.push({ text: "The app is downloading checking tools.", turns: true });
  if (practice?.stage === "waiting" || practice?.stage === "planning") lines.push({ text: "The app is planning Practice for this course.", turns: true });
  else if (practice?.refining) lines.push({ text: "The app is refining the Practice plan.", turns: true });
  else if (practice?.sections?.some((s) => s.status === "planning")) lines.push({ text: "The app is planning Practice ladders.", turns: true });
  return lines;
}

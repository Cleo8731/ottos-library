// One page of one course, across the whole Library with the way back: the course's plan for the user's yes (or the plan that
// stopped, with Plan again), the new concepts that wait for a yes, its checking tools, its Practice plan, Refine the plan, its
// Materials, or its Timetable. A course's row in the Library and Home's banner open the page that answers what waits. A page whose thing is done (the yes was
// said, the new pages were dismissed) has nothing left to show and gives the page back to the Library.
import { useEffect, type ReactNode } from "react";
import type { DockerStatus } from "../../shared/checking.ts";
import type { MoreCourse, SubjectCourse } from "../../shared/courses.ts";
import type { SubjectToolsView } from "../../shared/finder.ts";
import type { SubjectPracticeView } from "../../shared/practice.ts";
import { useDestination } from "../banner-target.ts";
import { MaterialsPage } from "../materials/MaterialsPage.tsx";
import { PracticeCard } from "../practice/PracticeCard.tsx";
import { TimetablePage } from "../timetable/TimetablePage.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { WRITING_STAGES, type CoursePageKind } from "./course-needs.ts";
import { PlanYes } from "./PlanYes.tsx";
import { RefineArea } from "./RefineArea.tsx";
import { ToolsCard } from "./ToolsCard.tsx";

interface Props {
  course: SubjectCourse;
  what: CoursePageKind;
  tools: SubjectToolsView | null;
  docker: DockerStatus | null;
  practice: SubjectPracticeView | null;
  /** The page has nothing left to show: the Library shows its two sides again, with this course's row open. */
  onDone: () => void;
}

/** Whether a page of a course has something to show now. */
function hasContent(course: SubjectCourse, what: CoursePageKind, tools: SubjectToolsView | null, practice: SubjectPracticeView | null): boolean {
  const writing = WRITING_STAGES.has(course.stage);
  // A course has materials at every stage: its files are listed while it is still being planned. Its timetable's page says at
  // every stage where the timetable stands.
  if (what === "materials" || what === "timetable") return true;
  if (what === "plan") return !writing;
  if (what === "more") return course.more !== null;
  if (what === "tools") return writing && tools !== null;
  if (what === "practice") return writing && practice !== null && practice.stage !== "idle";
  return writing;
}

export function CoursePage({ course, what, tools, docker, practice, onDone }: Props) {
  const root = useDestination<HTMLElement>(`${what}/${course.code}`);
  const shows = hasContent(course, what, tools, practice);
  useEffect(() => {
    if (!shows) onDone();
  }, [shows, onDone]);
  if (!shows) return null;
  return (
    <article ref={what === "materials" || what === "timetable" ? undefined : root} className={`lib-page-column course-page${keepsTabsInView(course, what, practice) ? " plan-page" : ""}${what === "materials" ? " materials-page" : ""}`} data-drop-course={course.code}>
      <h1>{pageTitle(course, what, practice)}</h1>
      {what === "plan" && <PlanPage course={course} />}
      {what === "more" && course.more !== null && <MorePages course={course} more={course.more} />}
      {what === "tools" && tools !== null && <ToolsCard tools={tools} docker={docker} />}
      {what === "practice" && practice !== null && <PracticeCard practice={practice} />}
      {what === "refine" && <RefineArea subject={course.code} part="course" refine={course.refine} page />}
      {what === "materials" && <MaterialsPage subject={course.code} />}
      {what === "timetable" && <TimetablePage subject={course.code} />}
    </article>
  );
}

/** Whether the page holds a plan for the user's yes: the course's plan, its new concepts, or its Practice plan. */
function waitsForYes(course: SubjectCourse, what: CoursePageKind, practice: SubjectPracticeView | null): boolean {
  return (what === "plan" && course.stage === "ready") || (what === "more" && course.more?.stage === "ready") || (what === "practice" && practice?.stage === "ready");
}

/** Whether the page is a row of tabs over one box (TabsBox.tsx). Such a page stands still, and its chosen tab scrolls inside the box. */
function keepsTabsInView(course: SubjectCourse, what: CoursePageKind, practice: SubjectPracticeView | null): boolean {
  return what === "materials" || what === "timetable" || waitsForYes(course, what, practice);
}

/**
 * The page's one title. A plan that waits for the user's yes, a course's Materials and its Timetable are named as what they are, with
 * the course's name in a lighter ink; every other page is named by its course.
 */
function pageTitle(course: SubjectCourse, what: CoursePageKind, practice: SubjectPracticeView | null): ReactNode {
  const kind = what === "materials" ? "Materials: " : what === "timetable" ? "Timetable: " : !waitsForYes(course, what, practice) ? null : what === "plan" ? "New course plan: " : what === "more" ? "New concepts: " : "New Practice plan: ";
  if (kind === null) return course.name;
  return (
    <>
      {kind}
      <span className="title-of">{course.name}</span>
    </>
  );
}

/** The course's plan before its yes: being made, ready for the yes, or stopped. */
function PlanPage({ course }: { course: SubjectCourse }) {
  const planAgain = useWork(`plan-again/${course.code}`);
  if (course.stage === "ready") {
    return (
      <>
        <PlanYes subject={course.code} plan={course} keepAhead={course.keepAhead} goalDate={course.goalDate} />
        {course.more !== null && <MorePages course={course} more={course.more} underPlan />}
      </>
    );
  }
  if (course.stage === "failed") {
    return (
      <>
        <h2 className="course-page-what">Planning stopped</h2>
        <p className="problem" data-destination="plan-failure">{course.note ?? "The plan did not work out."}</p>
        <div className="button-row">
          <WorkButton className="quiet" working={planAgain.working} workingLabel="Planning again…" tick={false} onClick={() => void planAgain.run(() => window.otto.planAgain(course.code))}>
            Plan again
          </WorkButton>
        </div>
        {planAgain.error !== null && <WorkError>{planAgain.error}</WorkError>}
      </>
    );
  }
  return (
    <>
      <h2 className="course-page-what">{course.stage === "queued" ? "Waiting to plan" : "Planning"}</h2>
      <p className="working">
        {course.stage === "queued" && course.note !== null
          ? course.note
          : course.mode === "course"
            ? "The app is reading your pages for the concepts they teach. This takes a few minutes."
            : "The app is planning this course. This takes a few minutes."}
      </p>
      {course.more !== null && <MorePages course={course} more={course.more} />}
    </>
  );
}

/**
 * The pages the user added to an imported course later: planning them, their plan waiting
 * for a yes (shown like the course's own plan), or one plain line when they bring nothing new.
 */
function MorePages({ course, more, underPlan = false }: { course: SubjectCourse; more: MoreCourse; underPlan?: boolean }) {
  const planAgain = useWork(`plan-more-again/${course.code}`);
  const names = joinNames(more.pages);
  const pages = more.pages.length === 0 ? "your new pages" : joinNames(more.pages.map((p) => `"${p}"`));
  const waitsForYes = course.stage === "queued" || course.stage === "planning" || course.stage === "ready";
  // A plan for later concepts that a refine made (the user's words) is told apart from pages added by themselves.
  const refined = more.text !== "";
  if (more.stage === "nothing") {
    return (
      <div className="more more-nothing" role="status">
        <p>
          {refined
            ? `Your refine brings nothing new to ${course.name}: the course already has what it asks for. ${more.pages.length === 0 ? "" : "Your files stay as sources that notes read."}`
            : `${pages} bring nothing new to ${course.name}: the course already has what they teach. They stay as sources that notes read.`}
        </p>
        <button type="button" className="quiet small" onClick={() => void window.otto.dismissMore(course.code)}>
          Got it
        </button>
      </div>
    );
  }
  if (more.stage === "ready") {
    return (
      <div className="more more-ready">
        {/* On its own page the title names it; under the course's plan it needs a heading of its own. */}
        {underPlan && <h2 className="course-page-what">New concepts</h2>}
        <PlanYes subject={course.code} plan={more} part="more" keepAhead={course.keepAhead} />
      </div>
    );
  }
  return (
    <div className="more">
      <h2 className="course-page-what">{refined ? "Your refine" : `New pages: ${names === "" ? "waiting" : names}`}</h2>
      {more.stage === "failed" ? (
        <>
          <p className="problem" data-destination="plan-failure">{more.note ?? (refined ? "The refine could not be planned." : "The new pages could not be planned.")}</p>
          <div className="button-row">
            <WorkButton className="quiet small" working={planAgain.working} workingLabel="Planning again…" tick={false} onClick={() => void planAgain.run(() => window.otto.planAgain(course.code, "more"))}>
              Plan again
            </WorkButton>
            <button type="button" className="quiet small" disabled={planAgain.working} onClick={() => void window.otto.dismissMore(course.code)}>
              {refined ? "Dismiss" : "Leave them as sources"}
            </button>
          </div>
          {planAgain.error !== null && <WorkError>{planAgain.error}</WorkError>}
        </>
      ) : (
        <p className="working">
          {waitsForYes
            ? "These pages are kept as sources. The app looks for their new concepts once you confirm the course plan."
            : more.stage === "queued" && more.note !== null
              ? more.note
              : refined
                ? "The app is planning the new concepts your words and files call for. Notes already written stay as they are. The new concepts appear here for you to confirm."
                : "The app is reading these pages for concepts the course does not have yet. They appear here for you to confirm."}
        </p>
      )}
    </div>
  );
}

/** "A", "A and B" or "A, B and C". */
function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

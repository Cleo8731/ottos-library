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
import { PageMessage } from "../PageMessage.tsx";
import { PracticeCard } from "../practice/PracticeCard.tsx";
import { TimetablePage } from "../timetable/TimetablePage.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { WRITING_STAGES, type CoursePageKind } from "./course-needs.ts";
import { FailedBox } from "./FailedBox.tsx";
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
  const kind = pageKind(what, practice);
  return (
    <article ref={what === "materials" || what === "timetable" ? undefined : root} className={`lib-page-column course-page${keepsTabsInView(course, what, practice) ? " plan-page" : ""}${what === "materials" ? " materials-page" : ""}`} data-drop-course={course.code}>
      <h1>
        {kind}: <span className="title-of">{course.name}</span>
      </h1>
      {what === "plan" && <PlanPage course={course} />}
      {what === "more" && course.more !== null && <MorePages course={course} more={course.more} />}
      {what === "tools" && tools !== null && <ToolsCard tools={tools} docker={docker} page />}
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

/** What each page of a course is, at the front of its title; the course's name follows it in a lighter ink. */
const PAGE_KINDS: Record<CoursePageKind, string> = {
  plan: "New course plan",
  more: "New concepts",
  tools: "Checking code answers",
  refine: "Refine the plan",
  materials: "Materials",
  timetable: "Timetable",
  practice: "Practice",
  writing: "Notes",
};

/** A page keeps its name while its work runs, waits or fails. Only a Practice plan that waits for the yes is called new. */
function pageKind(what: CoursePageKind, practice: SubjectPracticeView | null): string {
  return what === "practice" && practice?.stage === "ready" ? "New Practice plan" : PAGE_KINDS[what];
}

/** A line about work that runs, with the turning mark, as every page says it. */
function Working({ children }: { children: ReactNode }) {
  return (
    <p className="working learn-spinner" role="status">
      <span className="spinner" aria-hidden="true" />
      {children}
    </p>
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
        <FailedBox target="plan-failure" title="Planning stopped" reason={course.note}>
          <WorkButton className="quiet" working={planAgain.working} workingLabel="Planning again…" tick={false} onClick={() => void planAgain.run(() => window.otto.planAgain(course.code))}>
            Plan again
          </WorkButton>
        </FailedBox>
        {planAgain.error !== null && <WorkError>{planAgain.error}</WorkError>}
      </>
    );
  }
  return (
    <>
      {course.stage === "queued" ? (
        <p className="working">{course.note ?? "Waiting to be planned."}</p>
      ) : (
        <Working>
          {course.mode === "course"
            ? "The app is reading your pages for the concepts they teach. This takes a few minutes."
            : "The app is planning this course. This takes a few minutes."}
        </Working>
      )}
      {course.more !== null && <MorePages course={course} more={course.more} underPlan />}
    </>
  );
}

/**
 * The pages the user added to an imported course later: planning them, their plan waiting
 * for a yes (shown like the course's own plan), or one plain line when they bring nothing new.
 * On a page of its own the page's title names it. Under the course's plan (`underPlan`) it has a heading.
 */
function MorePages({ course, more, underPlan = false }: { course: SubjectCourse; more: MoreCourse; underPlan?: boolean }) {
  const planAgain = useWork(`plan-more-again/${course.code}`);
  // A few pages are named. More than that would be a paragraph of names, and the course's Materials lists them all.
  const pages = more.pages.length === 0 ? "your new pages" : more.pages.length > 3 ? `your ${more.pages.length} new pages` : joinNames(more.pages.map((p) => `"${p}"`));
  const waitsForYes = course.stage === "queued" || course.stage === "planning" || course.stage === "ready";
  // A plan for later concepts that a refine made (the user's words) is told apart from pages added by themselves.
  const refined = more.text !== "";
  if (more.stage === "nothing") {
    const answer = refined ? "This course already covers the concepts you requested." : `This course already covers the concepts in ${pages}.`;
    const sources = more.pages.length > 0 ? "Your files remain available as sources." : null;
    const done = <button type="button" className="quiet" onClick={() => void window.otto.dismissMore(course.code)}>Got it</button>;
    if (!waitsForYes) {
      return (
        <PageMessage title={answer}>
          {sources && <p>{sources}</p>}
          <p className="button-row">{done}</p>
        </PageMessage>
      );
    }
    return (
      <div className="more more-nothing" role="status" data-destination="proposal">
        <p>{answer} {sources}</p>
        {done}
      </div>
    );
  }
  if (more.stage === "ready") {
    // On its own page the plan must be the direct child that fits the available height under the title.
    const proposal = <PlanYes subject={course.code} plan={more} part="more" keepAhead={course.keepAhead} />;
    if (!underPlan) return proposal;
    return (
      <div className="more more-ready">
        <h2 className="course-page-what">New concepts</h2>
        {proposal}
      </div>
    );
  }
  return (
    <div className="more">
      {underPlan && <h2 className="course-page-what">New concepts</h2>}
      {more.stage === "failed" ? (
        <>
          <FailedBox target="plan-failure" title={refined ? "New concepts could not be planned" : `${pages.charAt(0).toUpperCase()}${pages.slice(1)} could not be planned`} reason={more.note}>
            <WorkButton className="quiet" working={planAgain.working} workingLabel="Planning again…" tick={false} onClick={() => void planAgain.run(() => window.otto.planAgain(course.code, "more"))}>
              Plan again
            </WorkButton>
            <button type="button" className="quiet" disabled={planAgain.working} onClick={() => void window.otto.dismissMore(course.code)}>
              {refined ? "Dismiss" : "Leave them as sources"}
            </button>
          </FailedBox>
          {planAgain.error !== null && <WorkError>{planAgain.error}</WorkError>}
        </>
      ) : waitsForYes ? (
        <p className="working">The app looks for new concepts in {pages} once you confirm the course plan.</p>
      ) : more.stage === "queued" ? (
        <p className="working">{more.note ?? "Waiting to be planned."}</p>
      ) : (
        <Working>{refined ? "The app is planning the new concepts." : `The app is reading ${pages} for concepts the course does not have yet.`} This takes a few minutes.</Working>
      )}
    </div>
  );
}

/** "A", "A and B" or "A, B and C". */
function joinNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { TriangleAlert } from "lucide-react";
import type { HomeReview, ReviewChoice } from "../../shared/review-session.ts";
import { FloatTip } from "../HoverNote.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { useDestination } from "../banner-target.ts";
import { forgetLasting, lasting } from "../lasting.ts";
import { WorkError } from "../WorkButton.tsx";
import { Count, CourseName, emptyLine, estimate, Extras, InProgress, planLine, questions, QuestionsLeft, RetryQuestions, ReviewNotices, useStartReview, type StartButton } from "./ReviewParts.tsx";
import "./overview.css";

type Course = HomeReview["courses"][number];

function group(c: Course) {
  if (c.priority === "off") return 5;
  if (c.ready || c.earlier) return 0;
  if (c.left.questions || c.failure) return 1;
  if (c.canKeepGoing) return 2;
  if (c.hadPlan || c.answeredToday || c.skippedToday) return 3;
  return 4;
}

function status(c: Course): string {
  if (c.priority === "off") return "Off";
  if (c.canKeepGoing) return c.hadPlan || c.answeredToday || c.skippedToday ? "More questions due" : "Outside today's plan";
  if (c.skippedToday && !c.answeredToday) return "Skipped today";
  if (c.hadPlan || c.answeredToday) return "Done for today";
  return "Nothing due";
}

function Writing({ choice }: { choice: ReviewChoice }) {
  return !choice.ready && choice.writing > 0
    ? <span className="review-writing-line"><span className="spinner" aria-hidden="true" />Writing questions…</span> : null;
}

function CourseReviewCard({ course: c, day, button, extras }: { course: Course; day: HomeReview; button: StartButton; extras: boolean }) {
  const { studyDay, active } = day;
  const request = { studyDay, courseCode: c.code };
  const n = c.left.questions;
  const blocked = !!active;
  const actionable = !!(n || c.earlier || c.canKeepGoing);
  // Under "Extra questions by course" a course with extras needs no word of its own: the heading has said it.
  const state = !n && !c.earlier && (c.canKeepGoing || !c.failure) && !(extras && c.canKeepGoing) ? status(c) : null;
  const allowance = !n && c.canKeepGoing && !!c.extrasHeld && !day.mixed.canKeepGoing && !active;
  return <li id={`review-course-${c.code}`} data-course={c.code} className="tray-card review-course">
    <div className={actionable || c.failure ? "" : "muted"}><CourseName course={c} count={n} /></div>
    {/* What the course is in sits under its name; the time and the button sit at the card's foot, so a row's buttons line up. */}
    {(c.writing > 0 || c.failure || state || allowance) && <div className="review-course-state">
      <Writing choice={c} />
      {c.failure && <span className="review-failed"><TriangleAlert size={15} aria-hidden="true" /> Couldn't be written<Count n={c.failure.ids.length} /></span>}
      {state && <span>{state}</span>}
      {allowance && <span>Starting this review will use some of your remaining allowance.</span>}
    </div>}
    {(n > 0 || !!c.earlier || c.canKeepGoing || (!actionable && c.failure)) && <div className="review-course-detail">
      {n > 0 ? (
        <div className="review-line">
          <span>{estimate(c.left.minutes, true)}</span>
          {button({ ...request, kind: "planned" }, "Start", `Start ${c.name} review, ${questions(n)}`, false, blocked)}
        </div>
      ) : <>
        {!!c.earlier && <div className="review-line">
          <span>From before<Count n={c.earlier} /></span>
          {button({ ...request, kind: "earlier" }, "See answers", `See answers in ${c.name}`, false, blocked)}
        </div>}
        {c.canKeepGoing && <Extras {...request} name={c.name} button={button} count={c.extras} disabled={blocked} />}
        {!actionable && c.failure && <div className="review-actions-row"><RetryQuestions course={c} ids={c.failure.ids} retrying={c.failure.retrying} /></div>}
      </>}
    </div>}
  </li>;
}

function LeadingChoice({ day, course, button }: { day: HomeReview; course: Course | undefined; button: StartButton }) {
  const { mixed, studyDay } = day;
  const choice = course ?? mixed;
  const courseCode = course?.code ?? null;
  const name = course?.name ?? "Mixed review";
  const request = { studyDay, courseCode };
  const n = choice.left.questions;
  const title = course && <CourseName course={course} />;
  if (n) {
    const label = course ? "Start review" : "Start mixed review";
    const action = button({ ...request, kind: "planned" }, label, `${course ? `Start ${name} review` : label}, ${questions(n)}`, true);
    return <>
      {title}
      <QuestionsLeft left={choice.left} action={action} answered={mixed.answeredToday} />
      <Writing choice={choice} />
    </>;
  }
  return <>
    {title}
    {choice.earlier > 0 ? (
      <div className="review-line">
        <strong>From before<Count n={choice.earlier} /></strong>
        {button({ ...request, kind: "earlier" }, "See answers", `See answers in ${name}`, true)}
      </div>
    ) : !mixed.failure && <>
      <strong className="home-review-line">{planLine(mixed)}</strong>
      {!!mixed.answeredToday && <span className="muted">Answered<Count n={mixed.answeredToday} /></span>}
    </>}
    {choice.canKeepGoing && (course ? <Extras {...request} name={name} button={button} count={choice.extras} /> : <div className="review-line">
      <span>Mixed review</span>
      <Extras {...request} name={name} button={button} count={choice.extras} />
    </div>)}
  </>;
}

/** Keep the course in view as columns change, and leave room for both bars after their words wrap. */
function useCourseList() {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const parts = root.current;
    const panel = parts?.closest<HTMLElement>(".review-overview-panel");
    const summary = parts?.querySelector<HTMLElement>(".review-lead");
    const heading = parts?.querySelector<HTMLElement>(".review-courses > .tray-head");
    if (!parts || !panel || !summary || !heading) return;
    // The first visible row starts at the course heading. Cards at the panel's top are behind the bars.
    const cards = parts.getElementsByClassName("review-course");
    let place: { card: Element; offset: number } | undefined;
    const remember = () => {
      place = undefined;
      if (panel.scrollTop === 0) return;
      const line = heading.getBoundingClientRect().bottom;
      for (const card of cards) {
        const { top, bottom } = card.getBoundingClientRect();
        if (bottom > line) {
          place = { card, offset: top - line };
          break;
        }
      }
    };
    const measure = () => {
      panel.style.setProperty("--review-summary-height", `${summary.getBoundingClientRect().height}px`);
      const { height, bottom } = heading.getBoundingClientRect();
      panel.style.setProperty("--review-heading-height", `${height}px`);
      if (place?.card.isConnected) panel.scrollTop += place.card.getBoundingClientRect().top - bottom - place.offset;
      remember();
    };
    const observer = new ResizeObserver(measure);
    for (const el of [parts, summary, heading]) observer.observe(el);
    panel.addEventListener("scroll", remember);
    measure();
    return () => {
      observer.disconnect();
      panel.removeEventListener("scroll", remember);
      panel.style.removeProperty("--review-summary-height");
      panel.style.removeProperty("--review-heading-height");
    };
  }, []);
  return root;
}

/** A Start button needs its course name in view too. */
function showControl(control: Element) {
  if (control.closest(".top-bar")) return;
  (control.closest(".review-course") ?? control).scrollIntoView({ block: "nearest" });
}

function useReturnFocus(root: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const code = lasting<string | null>("review/return", null);
    if (code === null) return;
    forgetLasting("review/return");
    if (!root.current) return;
    const cards = [...root.current.querySelectorAll<HTMLElement>("[data-course]")];
    const card = cards.find((el) => el.dataset.course === code);
    const next = card && cards.slice(cards.indexOf(card) + 1).find((item) => item.querySelector("button:enabled"));
    const target = card?.querySelector<HTMLElement>("button:enabled") ??
      (card && next?.querySelector<HTMLElement>("button:enabled")) ??
      root.current.querySelector<HTMLElement>("[data-leading]:enabled, .review-today .review-actions-row button:enabled, .review-course button:enabled");
    if (target) {
      target.focus({ preventScroll: true });
      showControl(target);
    }
  }, [root]);
}

function CourseList({ day, button, courses, leading, details, other, extras }: {
  day: HomeReview; button: StartButton; courses: Course[]; leading: ReactNode; details: ReactNode; other: boolean; extras: boolean;
}) {
  const root = useCourseList();
  // Keep an action under the pointer when a question finishes writing. Group the courses afresh on the next visit.
  const [order] = useState(() => new Map([...courses].sort((a, b) => group(a) - group(b)).map((c, index) => [c.code, index])));
  const sorted = [...courses].sort((a, b) => (order.get(a.code) ?? order.size) - (order.get(b.code) ?? order.size));
  const { active } = day;
  const blocked = active && courses.some((c) => c.code !== active.courseCode && (c.left.questions || c.earlier || c.canKeepGoing));
  const shared = day.sharedQuestions > 0 || (day.sharedExtras > 0 && courses.some((c) => c.canKeepGoing));
  return <div className="review-overview-parts" ref={root} style={{ "--courses": courses.length } as CSSProperties} onFocus={(event) => {
    const control = event.target;
    if (control.matches(":focus-visible")) showControl(control);
  }}>
    <section className="tray-section review-section review-lead top-bar">
      <h2 className="tray-head">
        {active ? "In progress" : "Today"}
        <FloatTip label="About the time" tip="The time is an estimate for the questions alone. Reading your answers, talking them through and a re-teach take their own time." />
      </h2>
      <div className="tray">
        <div className={active ? "home-tile home-today" : "tray-card review-today"}>{leading}</div>
      </div>
      {blocked && <p className="review-blocked">Please finish this sitting before starting another.</p>}
    </section>
    <div className="review-details">{details}</div>
    <section className="tray-section review-section review-courses">
      <h2 className="tray-head top-bar">
        {other ? "Other courses" : extras ? "Extra questions by course" : "Questions by course"}
        {shared && <FloatTip label="About shared questions" tip="Shared questions count in each course. You answer them once." />}
      </h2>
      <div className="tray">
        <ul className="review-course-grid">
          {sorted.map((c) => <CourseReviewCard key={c.code} course={c} day={day} button={button} extras={extras} />)}
        </ul>
      </div>
    </section>
  </div>;
}

export function ReviewOverview({ day, refresh, onFinish, openFailure }: {
  day: HomeReview; refresh: () => void; onFinish: () => void; openFailure: (id?: string) => void;
}) {
  const { mixed, courses, active } = day;
  const { left, failure, earlier, extras, answeredToday, skippedToday } = mixed;
  const { button, problem } = useStartReview(refresh);
  const root = useDestination<HTMLDivElement>("review");
  useReturnFocus(root);
  const notices = <ReviewNotices failure={failure} held={mixed.held || mixed.extrasHeld ? day.held : null} open={openFailure} />;
  if (!active && !left.questions && !extras && !earlier) {
    if (failure) return <div className="review-details" ref={root}>{notices}</div>;
    return <PageMessage title={emptyLine(day)}>
      {!!(answeredToday || skippedToday) && <p>
        {!!answeredToday && <>Answered<Count n={answeredToday} /> </>}
        {!!skippedToday && <>Skipped<Count n={skippedToday} /></>}
      </p>}
    </PageMessage>;
  }

  const onlyExtras = !left.questions && !earlier;
  const choices = courses.filter((c) => left.questions ? c.left.questions : c.earlier || c.canKeepGoing);
  const course = !active && choices.length === 1 ? choices[0] : undefined;
  const rest = courses.filter((c) => c !== course);
  const leading = active ? <InProgress day={day} active={active} onFinish={onFinish} /> : <LeadingChoice day={day} course={course} button={button} />;
  const details = <>
    {active && !!left.questions && <p>Questions left today<Count n={left.questions} /><br />{estimate(left.minutes)}</p>}
    {active?.problem && <WorkError>{active.problem}</WorkError>}
    {problem && !active && <WorkError>{problem}</WorkError>}
    {notices}
    {!active && !!(mixed.held || (mixed.canKeepGoing && mixed.extrasHeld)) && <p>Starting this review will use some of your remaining allowance.</p>}
  </>;
  return <div className="review-overview" ref={root}>
    {courses.length === 1 ? <section className="review-single">
      <div className="review-today">{leading}</div>
      <div className="review-details">{details}</div>
    </section> : <CourseList day={day} button={button} courses={rest} leading={leading} details={details} other={!!course} extras={onlyExtras && !active} />}
  </div>;
}

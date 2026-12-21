// Small pieces shared by Home, Review and the result of a sitting.
import type { CSSProperties, ReactNode } from "react";
import type { ActiveReview, HomeReview, LeftToday, ReviewChoice, ReviewCourse, ReviewFailure, StartReview } from "../../shared/review-session.ts";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { formatDay } from "../goals/format-day.ts";
import { HomeNotice } from "../home/HomeNotice.tsx";
import { ActIcon } from "../learn/LessonActions.tsx";
import { REGION_COLOUR_COUNT } from "../library/graph/colors.ts";
import { setLasting, useActions } from "../lasting.ts";
import { showReview } from "../nav.ts";
import { ResumeNowButton } from "../ResumeNow.tsx";
import { usePressed, useWork, WorkButton, WorkError } from "../WorkButton.tsx";

export const questions = (n: number) => `${n} ${n === 1 ? "question" : "questions"}`;

export function estimate(minutes: number, short = false): string {
  if (short && minutes < 1) return "Under 1 min";
  const n = Math.max(1, Math.round(minutes));
  return short ? `~${n} min` : `About ${n} ${n === 1 ? "minute" : "minutes"}`;
}

export function Count({ n }: { n: number }) {
  return <>{"\u00a0"}<span className="count">({n})</span></>;
}

export function CourseName({ course, count }: { course: ReviewCourse; count?: number }) {
  return <span className="review-course-name" style={{ "--c": `var(--graph-region-${course.order % REGION_COLOUR_COUNT})` } as CSSProperties}>
    <i className="lib-swatch" aria-hidden="true" />
    <span>{course.name}{!!count && <Count n={count} />}</span>
  </span>;
}

export function QuestionsLeft({ left, action, answered }: { left: LeftToday; action: ReactNode; answered?: number }) {
  return <>
    <div className="home-review-line review-line">
      <strong>Questions left<Count n={left.questions} /></strong>
      {!!answered && <span className="muted">Answered<Count n={answered} /></span>}
    </div>
    <div className="review-line"><span>{estimate(left.minutes)}</span>{action}</div>
  </>;
}

export function planLine(choice: ReviewChoice) {
  return choice.hadPlan ? "Today's plan is done." : "No questions are planned for today.";
}

export function emptyLine({ courses, mixed }: HomeReview) {
  if (!courses.length) return "There are no courses to review yet.";
  if (courses.every((c) => c.priority === "off")) return "Review is off for every course.";
  if (mixed.answeredToday || mixed.skippedToday) return "Review done for today.";
  return "Nothing is due for review today.";
}

export function resumeWords(a: ActiveReview): [string, string] {
  switch (a.step) {
    case "quiz":
      if (a.state === "writing") return ["Writing questions…", "Open"];
      if (!a.total) return ["No questions are available.", "Open"];
      return [`Question ${a.number} of ${a.total}`, "Resume quiz"];
    case "review": return ["Is anything still unclear?", "See answers"];
    case "conversation":
      if (a.state === "writing") return ["Writing a reply…", "Open conversation"];
      return [a.state === "reply" ? "Talking it through" : "Your conversation is saved.", "Resume conversation"];
    case "reteach":
      if (a.state === "writing") return ["Writing your re-teach…", "Open"];
      if (a.state === "stopped") return ["Your conversation is finished.", "Open"];
      if (a.state === "reading") return [a.total > 1 ? `Re-teach · Lesson ${a.number} of ${a.total}` : "Re-teach", "Resume re-teach"];
      return ["Your conversation is finished.", "Write my re-teach"];
  }
}

export function InProgress({ day, active, onFinish }: { day: HomeReview; active: ActiveReview; onFinish?: () => void }) {
  const { busy, run, problem } = useActions("review", () => {});
  const course = day.courses.find((c) => c.code === active.courseCode);
  const [line, action] = resumeWords(active);
  const resume = () => {
    setLasting("review/return", active.courseCode ?? "", null);
    if (active.step === "reteach" && active.state === "write") {
      void run(() => window.otto.writeReteach(active.sessionId), () => showReview(active.sessionId));
    } else showReview(active.sessionId);
  };
  return <>
    <div>
      <strong className="home-review-line">
        {course ? <CourseName course={course} /> : "Mixed review"}
        {active.studyDay !== day.studyDay && <> · {formatDay(active.studyDay)}</>}
      </strong>
      <div>{line}</div>
    </div>
    <div className="review-actions-row">
      {active.step === "quiz" && onFinish && <button type="button" className="quiet" disabled={busy} onClick={onFinish}>Finish for now</button>}
      <button type="button" className="primary" disabled={busy} data-leading="" onClick={resume}>
        {action.startsWith("Resume") && <ActIcon kind="resume" />}{action}
      </button>
    </div>
    {!onFinish && active.problem && <WorkError>{active.problem}</WorkError>}
    {problem && <WorkError>{problem}</WorkError>}
  </>;
}

/** Every start owns one press. The main process returns only the saved id, so a late reply cannot show a question. */
export function useStartReview(refresh: () => void) {
  const { busy, run, problem } = useActions("review", refresh);
  const { press, working } = usePressed("review", busy);
  const button = (request: StartReview, label: string, name: string, main = false, disabled = false) => {
    const key = JSON.stringify(request);
    return <WorkButton className={main ? "primary" : "quiet"} aria-label={name} disabled={disabled || busy}
      working={working(key)} workingLabel="Opening…" tick={false} data-leading={main ? "" : undefined}
      onClick={() => {
        press(key);
        void run(() => window.otto.startReview(request), (id) => {
          if (id === null) return refresh();
          setLasting("review/return", request.courseCode ?? "", null);
          showReview(id);
        });
      }}>{label.startsWith("Start") && <ActIcon kind="start" />}{label}</WorkButton>;
  };
  return { button, busy, problem };
}

export type StartButton = ReturnType<typeof useStartReview>["button"];

/** The first offer takes up to ten (RD-21). All is the full remaining set. */
export function Extras({ button, studyDay, courseCode, name, count, disabled = false }: {
  button: StartButton; studyDay: string; courseCode: string | null; name: string; count: number; disabled?: boolean;
}) {
  const batch = Math.min(count, 10);
  const request = { studyDay, courseCode, kind: "extra" } as const;
  return <div className="review-actions-row">
    {button({ ...request, keepGoing: batch }, `Keep going (${batch})`, `Keep going in ${name}, ${questions(batch)}`, false, disabled)}
    {count > batch && button({ ...request, keepGoing: "all" }, `All (${count})`, `All ${questions(count)} in ${name}`, false, disabled)}
  </div>;
}

export function RetryQuestions({ ids, course, retrying }: { ids: string[]; course?: Pick<ReviewCourse, "code" | "name">; retrying?: boolean }) {
  const work = useWork(`review/retry/${ids.join(",")}`, null);
  const action = ids.length === 1 ? "Try again" : "Try all again";
  return <>
    <WorkButton className="quiet" working={work.working || !!retrying} workingLabel="Trying again…" tick={false}
      aria-label={course ? `${action} in ${course.name}, ${questions(ids.length)}` : undefined}
      onClick={() => void work.run(() => window.otto.tryWritingAgain(course?.code ?? null))}>{action}</WorkButton>
    {work.error && <WorkError>{work.error}</WorkError>}
  </>;
}

export function ReviewNotices({ failure, held, open, course }: {
  failure: ReviewFailure | null; held: string | null; open: (id?: string) => void; course?: Pick<ReviewCourse, "code" | "name">;
}) {
  return <>
    {failure && <RetryBanner target="questions" text={`Questions that couldn't be written (${failure.ids.length})`}>
      {failure.reason && !failure.retrying && <span className="review-reason">{failure.reason}</span>}
      <RetryQuestions ids={failure.ids} retrying={failure.retrying} {...(course ? { course } : {})} />
      <button type="button" className="quiet" onClick={() => open(failure.ids.length === 1 ? failure.ids[0] : undefined)}>Open</button>
    </RetryBanner>}
    {held && <HomeNotice tone="paused" action={<ResumeNowButton />}>{held}</HomeNotice>}
  </>;
}

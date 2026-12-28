// The Notifications page: every thing that waits for the user, and everything that went wrong and that they can do something about, each
// a banner of its own with its own buttons (the user, 2026-12-28). First what the whole app waits for (a sign-in, the drawing tools, a
// failed backup), then each course's under the course's name, in the courses' order, then the practice schedules'. A notification goes
// away when what it is about is answered.
import type { ReactElement } from "react";
import type { ScheduleNotification } from "../../shared/notifications.ts";
import { BackupFailedView } from "../BackupNotice.tsx";
import { pointAt } from "../banner-target.ts";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { NeedBanner } from "../courses/NeedBanner.tsx";
import { CourseRetry } from "../courses/RetryBanner.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import { WorkView } from "../lasting.ts";
import { FiguresBannerView } from "../library/FiguresBanner.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { openView, showReview } from "../nav.ts";
import { PageMessage } from "../PageMessage.tsx";
import { openSchedule } from "../practice/open-schedule.ts";
import { ProviderAsksView } from "../providers/Providers.tsx";
import { RetryQuestions } from "../review/ReviewParts.tsx";
import { sayStarted } from "../started.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { courseGroups, notificationCount, useNotifications, type CourseGroup, type Notifications } from "./notifications.ts";
import { PassedScheduleBanner, type PassedActions } from "./PassedSchedule.tsx";
import "../banners.css";
import "./notifications.css";

type OpenCourse = (code: string, page: CoursePageKind) => void;

export function NotificationsScreen({ onOpenCourse }: { onOpenCourse: OpenCourse }): ReactElement {
  const all = useNotifications();
  return (
    <main className="screen">
      <KeptScroll place="notifications" className="panel panel-pad glass" data-design-rules="">
        <PageTitle mode="notifications">Notifications</PageTitle>
        <NotificationsList all={all} onOpenCourse={onOpenCourse} />
      </KeptScroll>
    </main>
  );
}

/** The page's list, drawn from what it is given so a test can draw it without the main process. */
export function NotificationsList({ all, onOpenCourse }: { all: Notifications; onOpenCourse: OpenCourse }): ReactElement | null {
  const { view, signIn, tools, inUse, lookAgain, figures, backup } = all;
  if (view === null) return null;
  // A download of the drawing tools that runs is shown until it is done, though it waits for nothing.
  if (notificationCount(all).count === 0 && (figures?.getting ?? null) === null) return <PageMessage title="You have no notifications." />;
  const schedules = view.schedules.length + view.passed.length > 0;
  return (
    <div className="notifications">
      <div className="banners">
        <ProviderAsksView
          signIn={signIn}
          tools={tools}
          inUse={inUse}
          onLookAgain={lookAgain}
          modelsWhere="Settings > LLM"
          onOpenModels={(tool) => {
            pointAt("settings", "models", tool);
            openView("settings", "target");
          }}
        />
        {figures !== null && <FiguresBannerView view={figures} />}
        {backup?.state === "failed" && <BackupFailedView lastGoodAt={backup.lastGoodAt} />}
      </div>
      {/* A press on one of these is at work until the notifications read after it are shown (lasting.ts, WorkView). */}
      <WorkView value={view}>
        {courseGroups(view).map((group) => (
          <Course key={group.code} group={group} onOpenCourse={onOpenCourse} />
        ))}
        {schedules && (
          <section aria-labelledby="notifications-schedules">
            <h2 className="notifications-group" id="notifications-schedules">
              Practice schedules
            </h2>
            <div className="banners">
              {view.schedules.map((s) => (
                <Schedule key={s.goalId} schedule={s} />
              ))}
              {view.passed.map((s) => (
                <PassedScheduleBanner key={s.goalId} schedule={s} today={view.today} actions={PASSED} />
              ))}
            </div>
          </section>
        )}
      </WorkView>
    </div>
  );
}

const PASSED: PassedActions = {
  setDay: (goalId, day) => window.otto.setScheduleDay(goalId, day),
  end: (goalId) => window.otto.endPracticeSchedule(goalId, true),
};

/** One course's notifications under its name. The name has no dot in the course's colour here: beside red and blue banners it would read as a state. */
function Course({ group: { code, name, needs, questions }, onOpenCourse }: { group: CourseGroup; onOpenCourse: OpenCourse }): ReactElement {
  const heading = `notifications-${code}`;
  return (
    <section aria-labelledby={heading}>
      <h2 className="notifications-group" id={heading}>
        {name}
      </h2>
      <div className="banners">
        {needs.map((need) => (
          <NeedBanner
            key={`${need.page}/${need.target}`}
            need={need}
            retry={need.retry && <CourseRetry subject={code} name={name} retry={need.retry} />}
            onOpen={() => {
              pointAt(`${need.page}/${code}`, need.target, need.id);
              onOpenCourse(code, need.page);
            }}
          />
        ))}
        {questions !== null && (
          <NeedBanner
            need={{ text: `${questions.ids.length} Review ${questions.ids.length === 1 ? "question" : "questions"} could not be written`, kind: "trouble", why: questions.reason ?? "" }}
            retry={<RetryQuestions ids={questions.ids} course={{ code, name }} retrying={questions.retrying} />}
            onOpen={() => {
              pointAt("review", "questions");
              showReview();
            }}
          />
        )}
      </div>
    </section>
  );
}

/** A schedule whose skills are to be looked at, or that could not be planned. */
function Schedule({ schedule: { goalId, name, kind, failure } }: { schedule: ScheduleNotification }): ReactElement {
  const again = useWork(`schedule-again/${goalId}`);
  const failed = kind === "failed";
  return (
    <NeedBanner
      name={name}
      need={failed ? { text: "This schedule could not be planned", kind: "trouble", why: failure ?? "" } : { text: "Please check the skills it covers", kind: "yes", why: "" }}
      retry={
        failed && (
          <>
            <WorkButton
              className="quiet"
              working={again.working}
              workingLabel="Starting…"
              tick={false}
              onClick={() =>
                void again.run(async () => {
                  const result = await window.otto.planPracticeSchedule(goalId);
                  if (result.ok) sayStarted(name, "schedule");
                  return result;
                })
              }
            >
              Plan again
            </WorkButton>
            {again.error !== null && <WorkError>{again.error}</WorkError>}
          </>
        )
      }
      onOpen={() => {
        pointAt(`schedule/${goalId}`, failed ? "schedule-failure" : "schedule");
        openSchedule(goalId);
      }}
    />
  );
}

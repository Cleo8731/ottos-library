// The skills a practice schedule covers, for the user to look over before it is planned (the user, 2026-12-23): the first of its two parts.
// The description was read into these ticks; the user changes any of them, and one button plans the order and the rungs from what is ticked.
// The same list is opened later from the schedule, to change what it covers.
import { type ReactElement } from "react";
import type { PracticeScheduleView } from "../../shared/practice-schedule.ts";
import { coveredKeysOf } from "../../shared/goal-scope.ts";
import { showLibraryPage } from "../library/library-state.ts";
import { openView } from "../nav.ts";
import { useStart } from "../started.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { SkillTicks } from "./SkillTicks.tsx";

/** Opens a course's page where a schedule needs something of it: its plan to confirm, or its Practice to set up. */
export function OpenCourse({ code, name, what }: { code: string; name: string; what: "plan" | "practice" }): ReactElement {
  return (
    <button
      type="button"
      className="quiet small"
      onClick={() => {
        showLibraryPage({ kind: "course", code, what });
        openView("library", "target");
      }}
    >
      Open {name}
    </button>
  );
}

export function ScheduleSkills({ schedule: s, onBack, onPlanned }: { schedule: PracticeScheduleView; /** Back to the plan it has; undefined when there is none to go back to. */ onBack: (() => void) | undefined; onPlanned: () => void }): ReactElement {
  const plan = useStart(`schedule-again/${s.goalId}`);
  const again = useWork(`schedule-read/${s.goalId}`);
  const ticks = useWork(`schedule-ticks/${s.goalId}`);
  const read = s.state === "look" ? s.read : null;
  const several = s.courses.length > 1;
  const withoutPractice = s.courses.filter((c) => !c.practice && coveredKeysOf(c.sections, c.scope).size > 0);
  return (
    <section className="schedule-skills" aria-labelledby={`schedule-${s.goalId}-skills`} data-destination="skills">
      <h4 id={`schedule-${s.goalId}-skills`} className="schedule-days-title">
        Skills it covers ({s.skillCount})
      </h4>
      {read !== null && read.problem !== null && (
        <div className="practice-notice">
          <p>Your description could not be read, so every skill is ticked. {read.problem}</p>
          <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.readScheduleAgain(s.goalId))}>
            Read it again
          </WorkButton>
          {again.error !== null && <WorkError>{again.error}</WorkError>}
        </div>
      )}
      {read !== null && (read.summaries.length > 0 || read.notInCourse.length > 0 || read.onlyExplained.length > 0) && (
        <div className="schedule-read">
          {read.summaries.map(({ subject, text }) => (
            <p key={subject}>
              {several && <b>{s.courses.find((c) => c.code === subject)?.name}: </b>}
              {text}
            </p>
          ))}
          {read.notInCourse.length > 0 && (
            <p>
              <b>Not in {several ? "these courses" : "this course"}:</b> {read.notInCourse.join("; ")}
            </p>
          )}
          {read.onlyExplained.length > 0 && (
            <p>
              <b>Explained in the course, with nothing to practise:</b> {read.onlyExplained.join("; ")}
            </p>
          )}
        </div>
      )}
      {s.courses.map((c) => (c.scope.missing ?? []).length > 0 && (
        <p key={c.code} className="schedule-missing" role="status">
          {c.name} no longer has {(c.scope.missing ?? []).map((t) => `"${t}"`).join(", ")}. Its skills that are still in the course stay ticked.
        </p>
      ))}
      {s.courses.map((c) => (
        <SkillTicks key={c.code} idBase={`schedule-${s.goalId}-${c.code}`} name={c.name} sections={c.sections} scope={c.scope} onChange={(scope) => void ticks.run(() => window.otto.setScheduleCovers(s.goalId, c.code, scope))} />
      ))}
      {ticks.error !== null && <WorkError>{ticks.error}</WorkError>}
      <div className="schedule-make-foot action-row">
        {onBack !== undefined && (
          <button type="button" className="quiet" onClick={onBack}>
            Back to the plan
          </button>
        )}
        {s.planBlocked !== null && <span className="muted">{s.planBlocked}</span>}
        {withoutPractice.map((c) => (
          <OpenCourse key={c.code} code={c.code} name={c.name} what="practice" />
        ))}
        <WorkButton
          className="primary"
          working={plan.working}
          workingLabel="Starting…"
          tick={false}
          disabled={s.planBlocked !== null}
          onClick={() =>
            void plan.start("schedule", async () => {
              const result = await window.otto.planPracticeSchedule(s.goalId);
              if (result.ok) onPlanned();
              return result;
            })
          }
        >
          {onBack === undefined ? "Plan this schedule" : "Plan again"}
        </WorkButton>
      </div>
      {plan.error !== null && <WorkError>{plan.error}</WorkError>}
    </section>
  );
}

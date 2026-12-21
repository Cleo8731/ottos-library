// A course's Practice part (PD-36), on the course's Practice page and in the Practice settings window. It shows for a course that
// has had its yes.
//
// A Practice plan that waits for the user's yes is the whole of the course's Practice page (PracticeYes.tsx). In every other
// state the part is one heading, a line that says how Practice stands with the button that answers it (a plan that stopped has
// Try again), the settings the plan is made from (PracticeSetup.tsx) and, once the plan has had its yes, the ladders.
//
// A course whose Practice is not set up (it is from before Practice, or the user switched Practice off on the course plan's yes
// page) shows the settings as a form to fill in, which "Set up Practice" ends: this is the way back in.
//
// In the Practice settings window the part is that window's cards: how Practice stands and the settings in the first, the ladders
// in the second. The window's title names it, so it has no heading of its own there. There the settings wait for Apply
// (applying.tsx), and a button that plans from them (Set up Practice, Try again, Plan Practice again) applies them first.
import type { SubjectPracticeView } from "../../shared/practice.ts";
import { useApplyFirst } from "../applying.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { PracticeLadders } from "./PracticeLadders.tsx";
import { useCourseLink } from "../courses/course-links.ts";
import { PracticeSetup } from "./PracticeSetup.tsx";
import { PracticeYes } from "./PracticeYes.tsx";
import "./practice.css";

/** `inWindow`: the part stands in the Practice settings window, which points to the course's page for a plan that waits. */
export function PracticeCard({ practice, inWindow = false, courseName }: { practice: SubjectPracticeView; inWindow?: boolean; courseName?: string }) {
  const { stage, subject, settings } = practice;
  const open = useCourseLink(subject);
  const setUp = useWork(`practice-set-up/${subject}`);
  const applyFirst = useApplyFirst();
  const start = (): void => void setUp.run(() => window.otto.setUpPractice(subject), applyFirst);
  if (stage === "idle") return null;
  if (stage === "ready" && practice.yes !== null && !inWindow) return <PracticeYes subject={subject} practice={practice} yes={practice.yes} />;
  // The settings are a form to send while Practice is not set up, and a thing to change once it is.
  const form = stage === "offer" || stage === "off";
  const changed = settings.changed && (stage === "approved" || stage === "ready");
  // How Practice stands, then the settings the plan is made from.
  const standing = (
    <>
      {stage === "waiting" && <p className="working">Practice is planned once the app has looked for checking tools and read this course's files for problems.</p>}
      {stage === "planning" && (
        <p className="working learn-spinner" role="status">
          <span className="spinner" aria-hidden="true" />
          The app is planning how this course is practised. This takes a few minutes.
        </p>
      )}
      {stage === "none" && <p>This course has no concept at Apply depth, so it has no Practice.</p>}
      {stage === "off" && <p>Practice is off for this course.</p>}
      {stage === "ready" && (
        <section className="goal-banner">
          <p className="goal-banner-question">Please confirm the Practice plan</p>
          <div className="goal-banner-actions">
            <button type="button" className="quiet" onClick={() => open("practice", "skills")}>Open</button>
          </div>
        </section>
      )}
      {stage === "approved" && <Counts practice={practice} />}
      {stage === "failed" && (
        <div className="practice-state" data-destination="practice" role="group" aria-label="The Practice plan did not work out">
          <p className="problem">{practice.note ?? "The Practice plan did not work out."}</p>
          <WorkButton className="quiet small" working={setUp.working} workingLabel="Planning Practice…" failed={setUp.failed} doneLabel="Started" onClick={start}>
            Try again
          </WorkButton>
          {setUp.error !== null && <WorkError onRetry={start}>{setUp.error}</WorkError>}
        </div>
      )}
      {changed && (
        <div className="practice-state" role="status">
          <p>The plan was made before these settings changed.</p>
          <WorkButton className="quiet small" working={setUp.working} workingLabel="Planning Practice…" failed={setUp.failed} doneLabel="Started" onClick={start}>
            Plan Practice again
          </WorkButton>
          {setUp.error !== null && <WorkError onRetry={start}>{setUp.error}</WorkError>}
        </div>
      )}
      {(form || stage === "failed" || stage === "ready" || stage === "approved") && <PracticeSetup subject={subject} settings={settings} {...(courseName === undefined ? {} : { courseName })} />}
      {form && (
        <>
          {/* The form's end: the button that steps aside, then the one that goes on, at the right (styles.css, .action-row). */}
          <div className="action-row practice-send" data-destination="practice">
            {stage === "offer" && (
              <button type="button" className="quiet" disabled={setUp.working} onClick={() => void window.otto.setPracticeWanted(subject, false)}>
                No thanks
              </button>
            )}
            <WorkButton className="primary" working={setUp.working} workingLabel="Planning Practice…" failed={setUp.failed} doneLabel="Started" onClick={start}>
              Set up Practice
            </WorkButton>
            <HelpTip
              place="above-end"
              label="What Set up Practice does"
              tip="The app reads this course's files for problems, looks at your links, searches the web for practice sites and plans a way to practise each skill. Nothing is made until you confirm that plan."
            />
          </div>
          {setUp.error !== null && <WorkError onRetry={start}>{setUp.error}</WorkError>}
        </>
      )}
    </>
  );
  if (inWindow) {
    return (
      <>
        <section className="settings-window-section" aria-label="How this course is practised">
          <div className={`practice practice-${stage}`}>{standing}</div>
        </section>
        {stage === "approved" && <PracticeLadders practice={practice} inWindow />}
      </>
    );
  }
  return (
    <div className={`practice practice-${stage}`}>
      <h4>Practice</h4>
      {standing}
      {stage === "approved" && <PracticeLadders practice={practice} />}
    </div>
  );
}

/** "1 skill" or "2 skills". */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** How much the course's Practice holds, and how many of its entries wait for the user to look at the way the app proposed. */
function Counts({ practice }: { practice: SubjectPracticeView }) {
  const entries = practice.sections.flatMap((s) => s.entries);
  const skills = entries.filter((e) => e.kind === "skill").length;
  const capstones = entries.length - skills;
  const proposed = entries.filter((e) => e.recipeProposed).length;
  return (
    <>
      <p>
        {count(skills, "skill", "skills")}
        {capstones > 0 ? ` and ${count(capstones, "capstone", "capstones")}` : ""}.
      </p>
      {proposed > 0 && <p>{proposed === 1 ? "1 concept you added later has" : `${proposed} concepts you added later have`} a way of practising the app proposed, under The ladders.</p>}
    </>
  );
}

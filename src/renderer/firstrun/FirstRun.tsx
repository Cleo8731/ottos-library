// The first run (M2, M5, M6, M27): the background, the daily review time (both optional) and the courses, added one by one. Each course
// asks what the user wants from it, and then for exams and interviews to prepare for, as "Create new course" does (the user, 2026-12-22). Nothing is filled in for
// the user: the app starts empty and generic. The yes saves everything and starts planning the courses. A study record saved on
// another computer can be opened instead, from the box under the opening line (WelcomeImport). The page's first part is the
// provider (Claude, ChatGPT or Gemini), with what that provider still needs from the user: no course can be planned until it can
// run. Models by job, the table of Settings > LLM, opens from there in a window.
import { useEffect, useState, type FormEvent } from "react";
import { HelpTip } from "../HelpTip.tsx";
import { NO_BACKGROUND, type Background } from "../../shared/background.ts";
import { purposeProblem, type FirstRunGoal, type FirstRunState, type NewSubject } from "../../shared/first-run.ts";
import { firstRunTooLong } from "../../shared/input-caps.ts";
import { ProviderPart } from "../providers/Providers.tsx";
import { ModelsByJob } from "../settings/ModelsByJob.tsx";
import { ApplyingWindow } from "../applying.tsx";
import { DAILY_REVIEW_ABOUT, MinutesInput } from "../review/DailyReviewTime.tsx";
import { BackgroundBoxes } from "../background/BackgroundBoxes.tsx";
import { preparesFor, preparesGate, useCoursePrepares } from "../subjects/course-prepares.ts";
import { SubjectsEditor } from "../subjects/SubjectsEditor.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { pagesGate, useSavedPages } from "../subjects/useSubjectPages.ts";
import { WelcomeImport } from "./WelcomeImport.tsx";
import "./firstrun.css";

interface Props {
  state: FirstRunState;
  onDone: () => void;
}

/** Today as "YYYY-MM-DD" in the user's time zone: the earliest day an exam can have. */
const localToday = (): string => new Date().toLocaleDateString("en-CA");

/** A part left blank can be left out. A course that is typed and not added would be lost. */
export function firstRunGate({ importPending, tooLong, count, courseTyped }: {
  importPending: boolean; tooLong: string | null; count: number; courseTyped: boolean;
}): string | null {
  if (importPending) return "A saved study record is open above.";
  if (tooLong) return tooLong;
  if (courseTyped) return "The course you typed has not been added yet.";
  return count === 0 ? "Add at least one course." : null;
}

export function FirstRun({ onDone }: Props) {
  const [background, setBackground] = useState<Background>(NO_BACKGROUND);
  // The daily review time; null while the box is empty, and Home's Review box then asks for it.
  const [minutes, setMinutes] = useState<number | null>(null);
  const [importPending, setImportPending] = useState(false);
  /** A course's name is typed in the form and not added: sending the page would lose it. */
  const [courseTyped, setCourseTyped] = useState(false);
  const [subjects, setSubjects] = useState<NewSubject[]>([]);
  const prepares = useCoursePrepares({ today: localToday() });
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  // The pages already saved for each subject come from the main process: they survive closing the app before the yes.
  const { saved, items } = useSavedPages(subjects.map((s) => s.code));

  useEffect(() => {
    document.title = "Welcome to Otto's Library";
  }, []);

  /** What the user prepares for, as the main process takes it, each with its course. */
  const goals = (): FirstRunGoal[] => subjects.flatMap((s) => preparesFor(prepares.written, s.code).map((p) => ({ ...p, dueDate: p.dueDate ?? "", subjects: [s.code] })));
  const tooLong = firstRunTooLong({ background, goals: goals(), subjects });
  // What is missing is said in the order the page asks for it.
  const gate =
    firstRunGate({ importPending, tooLong, count: subjects.length, courseTyped }) ?? subjects.map(purposeProblem).find((p) => p !== null) ?? preparesGate(subjects, prepares) ?? pagesGate(subjects, saved, items);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving || gate !== null) return;
    const invalid = event.currentTarget.querySelector<HTMLInputElement>('#first-minutes[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      const result = await window.otto.completeFirstRun({ background, goals: goals(), subjects, minutes });
      if (result.ok) onDone();
      else setProblem(result.reason);
    } catch {
      setProblem("Your courses could not be started. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="first-run">
      <form className="first-run-card glass" data-design-rules onSubmit={(e) => void submit(e)}>
        <h1>Welcome to Otto's Library</h1>
        <p className="lead">Your courses are planned from what you write here.</p>
        <WelcomeImport onPending={setImportPending} />

        {/* The page asks four things, each a part with its name over it: the provider, your background, your daily review time, your courses. */}
        <section className="first-part" aria-label="Provider">
          <ProviderPart headingClass="with-tip" waits="Your courses can't be planned until you sign in." />
          <button type="button" className="quiet first-models" onClick={() => setModelsOpen(true)}>
            Models by job
          </button>
          {modelsOpen && (
            <ApplyingWindow title="Models by job" size="wide" onClose={() => setModelsOpen(false)}>
              <ModelsByJob heading={false} />
            </ApplyingWindow>
          )}
        </section>
        <section className="first-part" aria-label="Background">
          <h2>Background (optional)</h2>
          <BackgroundBoxes value={background} onBox={(key, text) => setBackground((now) => ({ ...now, [key]: text }))} />
        </section>

        <section className="first-part" aria-label="Daily review time">
          <h2 className="with-tip">
            <label htmlFor="first-minutes">Daily review time (optional)</label>
            <HelpTip label="About: Daily review time" tip={DAILY_REVIEW_ABOUT} />
          </h2>
          <MinutesInput id="first-minutes" saved={null} onValid={setMinutes} firstReview />
        </section>

        <section className="first-part subjects" aria-label="Your courses">
          <h2>Your courses</h2>
          <SubjectsEditor onTyped={setCourseTyped} subjects={subjects} onChange={setSubjects} saved={saved} items={items} prepares={prepares} />
        </section>

        <div className="first-run-foot action-row">
          {gate !== null && (
            <p className="gate" role="status">
              {gate}
            </p>
          )}
          <WorkButton type="submit" className="primary" working={saving} workingLabel="Starting your courses…" tick={false} disabled={gate !== null}>
            Yes, start my courses
          </WorkButton>
          <HelpTip
            place="above-end"
            label="What happens after you confirm"
            tip="A course with files of yours first shows you what each file is used for. Then it is planned, which can take half an hour or more. You’ll see each course plan for confirmation before any notes are written."
          />
        </div>
        {problem !== null && <WorkError>{problem}</WorkError>}
      </form>
    </main>
  );
}

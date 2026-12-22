// The first run (M2, M3, M5, M6, M27): About me, an optional list of goals, the daily review time (optional too) and the courses,
// added one by one. Each goal has the Goals page's fields: a name, a description, its kind, and a date with how well to know it by
// then (GoalKindPicker, GoalDating). Once a goal is named, each course asks which goals it serves (RD-53). Nothing is filled in for
// the user: the app starts empty and generic. The yes saves everything and starts planning the courses. A study record saved on
// another computer can be opened instead, from the box under the opening words (WelcomeImport). The page's first part is the
// provider (Claude, ChatGPT or Gemini), with what that provider still needs from the user: no course can be planned until it can
// run. Models by job, the table of Settings > LLM, opens from there in a window.
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { ABOUT_ME_EXAMPLE, type FirstRunGoal, type FirstRunState, type NewSubject } from "../../shared/first-run.ts";
import { KIND_PRESETS, type GoalKind } from "../../shared/goals.ts";
import type { GoalLevel } from "../../shared/review.ts";
import { GoalDating } from "../goals/GoalDating.tsx";
import { GoalKindPicker } from "../goals/GoalKind.tsx";
import { GOALS_MAX, firstRunTooLong } from "../../shared/input-caps.ts";
import { ProviderPart } from "../providers/Providers.tsx";
import { ModelsByJob } from "../settings/ModelsByJob.tsx";
import { ApplyingWindow } from "../applying.tsx";
import { DAILY_REVIEW_ABOUT, MinutesInput } from "../review/DailyReviewTime.tsx";
import { SubjectsEditor } from "../subjects/SubjectsEditor.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import type { GoalPicker } from "../subjects/SubjectGoalPicker.tsx";
import { pagesGate, useSavedPages } from "../subjects/useSubjectPages.ts";
import { WelcomeImport } from "./WelcomeImport.tsx";
import "./firstrun.css";

interface Props {
  state: FirstRunState;
  onDone: () => void;
}

/** A goal in the form, with the Goals page's fields; the id only keeps a goal's place when others move or go. */
interface GoalRow {
  id: number;
  name: string;
  description: string;
  kind: GoalKind;
  dueDate: string | null;
  level: GoalLevel;
  putFirst: boolean;
}

const blankGoal = (id: number): GoalRow => ({ id, name: "", description: "", kind: "other", dueDate: null, level: KIND_PRESETS.other.level, putFirst: false });

/** Today as "YYYY-MM-DD" in the user's time zone: the earliest day a goal's date can take. */
const localToday = (): string => new Date().toLocaleDateString("en-CA");

/** A goal as the main process takes it. */
const sentGoal = (g: GoalRow, subjects: string[]): FirstRunGoal => ({ name: g.name, description: g.description, kind: g.kind, dueDate: g.dueDate ?? "", level: g.level, putFirst: g.putFirst, subjects });

export function FirstRun({ onDone }: Props) {
  const [aboutMe, setAboutMe] = useState("");
  const [goals, setGoals] = useState<GoalRow[]>([blankGoal(1)]);
  const [nextGoalId, setNextGoalId] = useState(2);
  // The daily review time; null while the box is empty, and Home's Review box then asks for it.
  const [minutes, setMinutes] = useState<number | null>(null);
  const [subjects, setSubjects] = useState<NewSubject[]>([]);
  /** The goal rows ticked for each subject code, by the row's id. */
  const [ticked, setTicked] = useState<Record<string, string[]>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  // The pages already saved for each subject come from the main process: they survive closing the app before the yes.
  const { saved, items } = useSavedPages(subjects.map((s) => s.code));

  useEffect(() => {
    document.title = "Welcome to Otto's Library";
  }, []);

  const tooLong = firstRunTooLong({ aboutMe, goals: goals.map((g) => sentGoal(g, [])), subjects });
  const gate = tooLong ?? (subjects.length === 0 ? "Add at least one course." : pagesGate(subjects, saved, items));
  // A course asks which goals it serves only once a goal has been typed (RD-53).
  const typed = goals.filter((g) => g.name.trim() !== "");
  const picker: GoalPicker = { choices: typed.map((g) => ({ key: String(g.id), text: g.name.trim() })), ticked, onTick: (code, keys) => setTicked({ ...ticked, [code]: keys }) };

  const changeGoal = (id: number, change: Partial<GoalRow>): void => setGoals(goals.map((g) => (g.id === id ? { ...g, ...change } : g)));
  const moveGoal = (index: number, by: -1 | 1): void => {
    const next = [...goals];
    const [row] = next.splice(index, 1);
    if (row !== undefined) next.splice(index + by, 0, row);
    setGoals(next);
  };
  const addGoal = (): void => {
    setGoals([...goals, blankGoal(nextGoalId)]);
    setNextGoalId(nextGoalId + 1);
  };

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setProblem(null);
    const serving = (id: number): string[] => subjects.filter((s) => (ticked[s.code] ?? []).includes(String(id))).map((s) => s.code);
    const result = await window.otto.completeFirstRun({ aboutMe, goals: goals.map((g) => sentGoal(g, serving(g.id))), subjects, minutes });
    if (result.ok) onDone();
    else {
      setProblem(result.reason);
      setSaving(false);
    }
  }

  return (
    <main className="first-run">
      <form className="first-run-card glass" data-design-rules onSubmit={(e) => void submit(e)}>
        <h1>Welcome to Otto's Library</h1>
        <p className="lead">Tell the app a little about you and what you want to learn. It plans your courses from this, and writes your notes once you confirm.</p>
        <WelcomeImport />

        {/* The page asks five things, each a part with its name over it: the provider, about you, your goals, your daily review time, your courses. */}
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
        <section className="first-part" aria-label="About you">
          <h2>
            <label htmlFor="about-me">About you (optional)</label>
          </h2>
          <textarea id="about-me" rows={5} value={aboutMe} onChange={(e) => setAboutMe(e.target.value)} placeholder={ABOUT_ME_EXAMPLE} />
        </section>

        <section className="first-part goals" aria-label="Your goals">
          <h2 className="with-tip">
            Your goals (optional)
            <HelpTip
              label="About: your goals"
              tip="When two goals compete, the one higher in the list comes first. The app reads each goal's name and description when it plans your courses, so say there what the goal covers and what you have already studied."
            />
          </h2>
          <ol className="goal-list">
            {goals.map((g, i) => (
              <li key={g.id} className="goal-row">
                <div className="goal-row-head">
                  <label className="visually-hidden" htmlFor={`first-goal-${g.id}-name`}>
                    Goal {i + 1}'s name
                  </label>
                  <input
                    type="text"
                    id={`first-goal-${g.id}-name`}
                    className="goal-name-input"
                    value={g.name}
                    onChange={(e) => changeGoal(g.id, { name: e.target.value })}
                    placeholder="Name this goal. For example: Finance final exam"
                  />
                  <div className="goal-tools">
                    <button type="button" className="quiet small" onClick={() => moveGoal(i, -1)} disabled={i === 0} aria-label={`Move goal ${i + 1} up`}>
                      <ChevronUp {...ICON} size={16} aria-hidden="true" />
                    </button>
                    <button type="button" className="quiet small" onClick={() => moveGoal(i, 1)} disabled={i === goals.length - 1} aria-label={`Move goal ${i + 1} down`}>
                      <ChevronDown {...ICON} size={16} aria-hidden="true" />
                    </button>
                    <button type="button" className="quiet small" onClick={() => setGoals(goals.filter((o) => o.id !== g.id))} aria-label={`Remove goal ${i + 1}`}>
                      <X {...ICON} size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <label className="visually-hidden" htmlFor={`first-goal-${g.id}-description`}>
                  What goal {i + 1} is for, or what it covers
                </label>
                <textarea
                  id={`first-goal-${g.id}-description`}
                  className="goal-description"
                  rows={2}
                  value={g.description}
                  onChange={(e) => changeGoal(g.id, { description: e.target.value })}
                  placeholder="What it is for, or what it covers (optional). For example: The final tests only Part 4; Parts 1 to 3 were on earlier exams."
                />
                <GoalKindPicker idBase={`first-goal-${g.id}`} kind={g.kind} onChange={(kind) => changeGoal(g.id, { kind, level: KIND_PRESETS[kind].level })} />
                <GoalDating
                  idBase={`first-goal-${g.id}`}
                  dueDate={g.dueDate}
                  level={g.level}
                  putFirst={g.putFirst}
                  today={localToday()}
                  showTargets={false}
                  dateAsked={KIND_PRESETS[g.kind].dateAsked}
                  onChange={(change) => changeGoal(g.id, change)}
                />
              </li>
            ))}
          </ol>
          <button type="button" className="quiet add-goal" onClick={addGoal} disabled={goals.length >= GOALS_MAX}>
            <Plus {...ICON} size={16} aria-hidden="true" />
            Add a goal
          </button>
        </section>

        <section className="first-part" aria-label="Daily review time">
          <h2 className="with-tip">
            <label htmlFor="first-minutes">Daily review time (optional)</label>
            <HelpTip label="About: Daily review time" tip={DAILY_REVIEW_ABOUT} />
          </h2>
          <MinutesInput id="first-minutes" saved={null} onValid={setMinutes} />
        </section>

        <section className="first-part subjects" aria-label="Your courses">
          <h2>Your courses</h2>
          <SubjectsEditor subjects={subjects} onChange={setSubjects} saved={saved} items={items} goals={picker} />
        </section>

        <div className="first-run-foot action-row">
          {gate !== null && (
            <p className="gate" role="status">
              {gate}
            </p>
          )}
          <WorkButton type="submit" className="primary" working={saving} workingLabel="Starting your courses…" tick={false} disabled={gate !== null}>
            Yes, plan my courses
          </WorkButton>
          <HelpTip
            place="above-end"
            label="What happens after you confirm"
            tip="The app plans each course: it reads your files first, and searches the web for what they leave out. That takes a few minutes. Nothing is written until you have seen each plan and confirmed it."
          />
        </div>
        {problem !== null && <WorkError>{problem}</WorkError>}
      </form>
    </main>
  );
}

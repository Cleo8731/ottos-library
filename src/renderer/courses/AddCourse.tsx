// "Create new course" (M28: a subject can be added "at the first run, or later"), a page across the Library with the same form as the
// first run's. A Taught subject is planned at once and its plan comes to its row in the Library for a yes; an imported course
// needs one taken page first, as at the first run. What the user has filled in is theirs until it is sent or thrown away, so the
// app keeps it (lasting.ts): leaving the page and coming back shows the form as it was.
import { useEffect, useState } from "react";
import type { NewSubject, SubjectGoals } from "../../shared/first-run.ts";
import type { GoalFields, GoalsPage } from "../../shared/goals.ts";
import { forgetLastingUnder, useLasting } from "../lasting.ts";
import { useShowTargets } from "../retention-targets.ts";
import type { GoalPicker } from "../subjects/SubjectGoalPicker.tsx";
import { SubjectsEditor } from "../subjects/SubjectsEditor.tsx";
import { pagesGate, useSavedPages } from "../subjects/useSubjectPages.ts";

/** The names the form's parts are kept under. */
const KEPT = "add-course/";

interface Props {
  existing: readonly { code: string; name: string }[];
  /** The courses were added, or the form was thrown away: the page closes. */
  onDone: () => void;
}

export function AddCourse({ existing, onDone }: Props) {
  const [drafts, setDrafts] = useLasting<NewSubject[]>(`${KEPT}drafts`, []);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // While a course is being added, the page shows only that form's own buttons: the yes below waits until a course is listed
  // and its add form is closed, so a name typed but not added is never left behind by it (the user, 2026-12-19).
  const [adding, setAdding] = useLasting(`${KEPT}adding`, drafts.length === 0);
  const { saved, items } = useSavedPages(drafts.map((s) => s.code));
  // The goals each new subject can serve (RD-53): the user's goals, ticked by their ids, and goals made here that are saved only with the subject.
  const [goals, setGoals] = useState<GoalsPage | null>(null);
  const [ticked, setTicked] = useLasting<Record<string, string[]>>(`${KEPT}ticked`, {});
  const [newGoals, setNewGoals] = useLasting<Record<string, GoalFields[]>>(`${KEPT}new-goals`, {});
  const showTargets = useShowTargets();
  useEffect(() => {
    void window.otto.getGoalsPage().then(setGoals);
  }, []);
  const blankGoal = drafts.some((s) => (newGoals[s.code] ?? []).some((g) => g.name.trim() === ""));
  const gate = blankGoal ? "A new goal needs a name." : pagesGate(drafts, saved, items);
  const showYes = !adding && drafts.length > 0;
  const picker: GoalPicker | undefined =
    goals === null
      ? undefined
      : {
          choices: goals.goals.map((g) => ({ key: String(g.id), text: g.name })),
          ticked,
          onTick: (code, keys) => setTicked({ ...ticked, [code]: keys }),
          newGoals: { drafts: newGoals, onChange: (code, next) => setNewGoals({ ...newGoals, [code]: next }), today: goals.today, showTargets },
        };

  function close(): void {
    forgetLastingUnder(KEPT);
    onDone();
  }

  async function submit(): Promise<void> {
    setSaving(true);
    setProblem(null);
    for (const subject of drafts) {
      const serves: SubjectGoals = { goalIds: (ticked[subject.code] ?? []).map(Number), newGoals: newGoals[subject.code] ?? [] };
      const result = await window.otto.addSubject(subject, serves);
      if (!result.ok) {
        // Subjects already added stay; the rest wait on the form.
        setDrafts(drafts.slice(drafts.indexOf(subject)));
        setProblem(result.reason);
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    close();
  }

  return (
    <section className="add-course lib-page-column" aria-labelledby="add-course-title">
      <h1 id="add-course-title">Create new course</h1>
      <SubjectsEditor
        subjects={drafts}
        onChange={setDrafts}
        saved={saved}
        items={items}
        existing={existing}
        goals={picker}
        keep={KEPT}
        adding={adding}
        onAddingChange={setAdding}
        onCancel={close}
      />
      {problem !== null && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {showYes && (
        <div className="add-course-foot bottom-bar action-row">
          {gate !== null && (
            <p className="gate row-start" role="status">
              {gate}
            </p>
          )}
          <button type="button" className="quiet" disabled={saving} onClick={close}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={saving || gate !== null} onClick={() => void submit()}>
            {saving ? "Adding…" : drafts.length > 1 ? "Yes, plan these courses" : "Yes, plan this course"}
          </button>
        </div>
      )}
    </section>
  );
}

// "Create new course" (M28: a subject can be added "at the first run, or later"), a page across the Library with the same form as the
// first run's. A course with files of the user's own shows how they are used first (FilesStep.tsx); one without is planned at once,
// and its plan comes to its row in the Library for a yes. An imported course needs one taken page first, as at the first run. What the user has filled in is theirs until it is sent or thrown away, so the
// app keeps it (lasting.ts): leaving the page and coming back shows the form as it was.
import { useEffect, useState } from "react";
import { purposeProblem, type NewSubject } from "../../shared/first-run.ts";
import { forgetLastingUnder, useLasting } from "../lasting.ts";
import { sayStarted } from "../started.ts";
import { preparesFor, preparesGate, useCoursePrepares } from "../subjects/course-prepares.ts";
import { KEPT } from "../subjects/new-courses.ts";
import { SubjectsEditor } from "../subjects/SubjectsEditor.tsx";
import { pagesGate, useSavedPages } from "../subjects/useSubjectPages.ts";

interface Props {
  existing: readonly { code: string; name: string }[];
  /** The courses were added, or the form was thrown away: the page closes. `toLook` is the one course added, when its files are being sorted for the user to look at. */
  onDone: (toLook?: string) => void;
}

export function AddCourse({ existing, onDone }: Props) {
  const [drafts, setDrafts] = useLasting<NewSubject[]>(`${KEPT}drafts`, []);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // While a course is being added, the page shows only that form's own buttons: the yes below waits until a course is listed
  // and its add form is closed, so a name typed but not added is never left behind by it (the user, 2026-12-19).
  const [adding, setAdding] = useLasting(`${KEPT}adding`, drafts.length === 0);
  const { saved, items } = useSavedPages(drafts.map((s) => s.code));
  const [today, setToday] = useState("");
  const prepares = useCoursePrepares({ today, keep: KEPT });
  useEffect(() => {
    void window.otto.getAppInfo().then((i) => setToday(i.studyDay));
  }, []);
  // What is missing is said in the order the page asks for it.
  const gate = drafts.map(purposeProblem).find((p) => p !== null) ?? preparesGate(drafts, prepares) ?? pagesGate(drafts, saved, items);
  const showYes = !adding && drafts.length > 0;
  const hasFiles = (code: string): boolean => (saved[code] ?? []).length > 0;

  function close(toLook?: string): void {
    forgetLastingUnder(KEPT);
    onDone(toLook);
  }

  async function submit(): Promise<void> {
    setSaving(true);
    setProblem(null);
    for (const [i, subject] of drafts.entries()) {
      const result = await window.otto.addSubject(subject, preparesFor(prepares.written, subject.code));
      if (!result.ok) {
        // Courses already added stay; the rest wait on the form.
        for (const done of drafts.slice(0, i)) prepares.courseGone(done.code);
        setDrafts(drafts.slice(i));
        setProblem(result.reason);
        setSaving(false);
        return;
      }
    }
    setSaving(false);
    const only = drafts.length === 1 ? drafts[0]?.code : undefined;
    const toLook = only !== undefined && hasFiles(only) ? only : undefined;
    // A course whose page opens shows there that its files are being sorted.
    for (const d of drafts) if (d.code !== toLook) sayStarted(d.name.trim(), hasFiles(d.code) ? "sort" : "plan");
    close(toLook);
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
        prepares={prepares}
        keep={KEPT}
        adding={adding}
        onAddingChange={setAdding}
        onCancel={() => close()}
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
          <button type="button" className="quiet" disabled={saving} onClick={() => close()}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={saving || gate !== null} onClick={() => void submit()}>
            {saving ? "Adding…" : drafts.length > 1 ? "Yes, start these courses" : hasFiles(drafts[0]?.code ?? "") ? "Yes, sort its files" : "Yes, plan this course"}
          </button>
        </div>
      )}
    </section>
  );
}

// "Refine the plan" (M28.1, M27): where the user gives a plan more input after it is made, in
// their own words, in files of the course that no plan has read yet, or both, and asks the planner to work it in. The files are
// picked here with a tick box each; they are given to the course in its Materials. It is folded until the
// user opens it, so the yes page stays readable; while a refine runs, or after one failed, its
// header says so, so that is seen without opening it. Before the yes the planner may change anything in
// the plan; after the course's yes it can only add new concepts, which come back for a yes of their
// own. The same area serves the course's plan and the plan for later concepts (`part`), and, in words only, a subject's practice plan.
// On a page of its own (Refine the plan, from a course's three dots) it is what the user came for, so it is drawn open under a heading.
// On a plan's yes page it is one of the page's tabs, which names it, so it is drawn open with no heading.
import type { PlanPart, RefineFile, RefineView } from "../../shared/courses.ts";
import type { RefinePlanResult } from "../../shared/librarian-api.ts";
import { isUnfinished } from "../../shared/inbox.ts";
import { REFINE_MAX } from "../../shared/input-caps.ts";
import { Fold, setFolds } from "../Fold.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { useInbox } from "../inbox/useInbox.ts";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { useLibraryPage } from "../library/library-state.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";

interface Props {
  subject: string;
  part: PlanPart;
  refine: RefineView;
  /** The practice plan's refine: words only, no files, sent through this function. */
  practice?: { send: (text: string) => Promise<RefinePlanResult>; help: string; placeholder: string };
  /** The area is a page's own part: open, under a heading, with nothing to fold. */
  page?: boolean;
  /** The area is a tab of the plan's yes page: open, with no heading, since the tab names it. */
  tab?: boolean;
}

export function RefineArea({ subject, part, refine, practice, page = false, tab = false }: Props) {
  const foldId = practice === undefined ? `refine/${subject}/${part}` : `refine/${subject}/practice`;
  // What the user has written but not sent is theirs until it is sent, and the send goes on when they leave the page: the app keeps
  // both, by the plan they are for (lasting.ts).
  const [text, setText] = useLasting(`${foldId}/text`, "");
  const [problem, setProblem] = useUntilSeen<string | null>(`${foldId}/problem`, null);
  const [sending, setSending] = useLasting(`${foldId}/sending`, false);
  const retry = useWork(`refine-again/${subject}/${part}`);
  const { items } = useInbox();
  // A file still being read is not taken yet, so a refine started now would leave it out.
  const reading = practice === undefined && items.some((i) => i.subject === subject && isUnfinished(i.state));
  const nothing = text.trim() === "" && !refine.files.some((f) => f.picked);
  // Why the button is off, said only when the page does not show the reason: an empty box says so by itself.
  const why = refine.blocked ?? (reading ? "Your files are still being read." : null);
  // What a refine can do to this plan, for the "?" beside the box's label.
  const tip =
    practice !== undefined
      ? practice.help
      : refine.addsOnly
        ? "Notes already written stay as they are. A refine can only add new concepts, which come back for you to confirm."
        : "The app reworks the plan with your words and the files you tick, keeps the changes you made, and marks what it changed. Nothing is written until you confirm.";
  const refining = sending || refine.stage === "refining";

  async function send(): Promise<void> {
    setSending(true);
    setProblem(null);
    const result = practice === undefined ? await window.otto.refinePlan(subject, part, text) : await practice.send(text);
    setSending(false);
    if (result.ok) {
      setText("");
      setFolds([foldId], false);
    } else {
      setProblem(result.reason);
    }
  }

  const status =
    refine.stage === "refining" ? (
      <p className="refine-status" role="status">
        {refine.note !== null && `${refine.note} `}
        {page ? "The new concepts come back for you to confirm." : tab ? "The proposal stays as it was until the refine is done." : "The plan above is the one from before."}
      </p>
    ) : refine.stage === "failed" ? (
      <p className="refine-status refine-status-failed">
        <WorkError>{refine.note ?? "The refine did not work out."}</WorkError>
        <span className="refine-status-actions">
          <WorkButton className="quiet small" working={retry.working} workingLabel="Refining again…" tick={false} onClick={() => void retry.run(() => window.otto.retryRefine(subject, part))}>
            Try again
          </WorkButton>
          <button type="button" className="quiet small" onClick={() => void window.otto.dismissRefine(subject, part)}>
            Dismiss
          </button>
        </span>
      </p>
    ) : null;

  const body = (
    <div className="refine-body">
      <p className="refine-ask">
        <label className="field-label" htmlFor={`refine-text-${subject}-${part}`}>
          What should change?
        </label>
        <HelpTip label="About: Refine the plan" tip={tip} />
      </p>
      <textarea
        id={`refine-text-${subject}-${part}`}
        rows={3}
        maxLength={REFINE_MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={practice === undefined ? "For example: go deeper on consistency, or use these pages to fill gaps" : practice.placeholder}
      />
      {practice === undefined && <RefineFiles subject={subject} files={refine.files} />}
      <div className="refine-foot button-row">
        <WorkButton className="primary" working={refining} workingLabel="Refining the plan…" failed={problem !== null || refine.stage === "failed"} disabled={nothing || why !== null} onClick={() => void send()}>
          Refine
        </WorkButton>
        <p className="gate" role="status">
          {refining ? "" : (why ?? "")}
        </p>
      </div>
      {problem !== null && <WorkError onRetry={() => void send()}>{problem}</WorkError>}
    </div>
  );

  if (tab) {
    return (
      <section className="refine-area" aria-label="Refine the plan">
        {status}
        {body}
      </section>
    );
  }

  if (page) {
    return (
      <section className="refine-area">
        <h2 className="course-page-what">Refine the plan</h2>
        {status}
        {body}
      </section>
    );
  }

  return (
    <Fold
      id={foldId}
      className="refine-area"
      status={status}
      title={<span className="label">Refine the plan</span>}
      meta={
        refine.stage === "refining" ? (
          <span className="refine-hint refine-running">
            <span className="spinner" aria-hidden="true" />
            Refining…
          </span>
        ) : refine.stage === "failed" ? (
          <span className="refine-hint refine-failed-hint">Refine failed</span>
        ) : null
      }
    >
      {body}
    </Fold>
  );
}

/** The files of the course a refine could read, each with a tick box. A file is given to the course in its Materials, which the button opens. */
function RefineFiles({ subject, files }: { subject: string; files: readonly RefineFile[] }) {
  const [, setPage] = useLibraryPage();
  return (
    <div className="refine-files">
      <p className="refine-ask">
        <span className="field-label">Files to read</span>
        <HelpTip label="About: Files to read" tip="The files of this course that no plan has read yet. This refine reads the ones you tick. A file that only fills gaps never decides what the course contains." />
        <button type="button" className="quiet small" onClick={() => setPage({ kind: "course", code: subject, what: "materials" })}>
          Add files
        </button>
      </p>
      {files.length === 0 ? (
        <p className="muted">No file is waiting to be read.</p>
      ) : (
        <ul className="refine-file-list">
          {files.map((f) => (
            <li key={f.id}>
              <label className="addition-tick">
                <input type="checkbox" checked={f.picked} onChange={(e) => void window.otto.setRefinePick(subject, f.id, e.target.checked)} />
                <span className="refine-file-name" title={f.path ?? f.name}>
                  {f.name}
                </span>
              </label>
              {f.kind !== "" && <span className="muted">{f.kind}</span>}
              {f.forGaps && <span className="chip">Fills gaps</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// "Refine the plan" (M28.1, M27): where the user gives a plan more input after it is made, in
// their own words, in files of the course that no plan has read yet, or both, and asks the planner to work it in. The files are
// picked here with a tick box each; they are given to the course in its Materials. It is folded until the
// user opens it, so the yes page stays readable; while a refine runs, or after one failed, its
// header says so, so that is seen without opening it. Before the yes the planner may change anything in
// the plan; after the course's yes it can only add new concepts, which come back for a yes of their
// own. The same area serves the course's plan and the plan for later concepts (`part`), and, in words only, a subject's practice plan.
// On a page of its own (Refine the plan, from a course's three dots) it is what the user came for: the page's title names it, so it is drawn open with no heading.
// On a plan's yes page it is one of the page's tabs, which names it, so it is drawn open with no heading.
import type { PlanPart, RefineFile, RefineView } from "../../shared/courses.ts";
import type { RefinePlanResult } from "../../shared/librarian-api.ts";
import { isUnfinished } from "../../shared/inbox.ts";
import { REFINE_MAX } from "../../shared/input-caps.ts";
import { Fold, setFolds } from "../Fold.tsx";
import { FloatTip } from "../HoverNote.tsx";
import { useInbox } from "../inbox/useInbox.ts";
import { lasting, setLasting, useLasting } from "../lasting.ts";
import { useCourseLink } from "./course-links.ts";
import { FailedBox } from "./FailedBox.tsx";
import { useStart } from "../started.ts";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { useEffect } from "react";

interface Props {
  subject: string;
  part: PlanPart;
  refine: RefineView;
  /** The practice plan's refine: words only, no files, sent through this function. `failed`: the words of the refine that failed last. */
  practice?: { send: (text: string) => Promise<RefinePlanResult>; failed: string | null; help: string; placeholder: string };
  /** The area is the whole of a page: open, with no heading, since the page's title names it. */
  page?: boolean;
  /** The area is a tab of the plan's yes page: open, with no heading, since the tab names it. */
  tab?: boolean;
}

/**
 * Puts the words of a failed refine back into the box they were sent from, before anything written there since. Once for each failure: words
 * the user then changes or clears stay as they made them. A send that is taken makes the next failure a new one (`send`, below).
 */
export function giveBack(foldId: string, words: string): void {
  if (lasting<string | null>(`${foldId}/given-back`, null) === words) return;
  setLasting<string | null>(`${foldId}/given-back`, words, null);
  setLasting(`${foldId}/text`, (now) => (now.trim() === "" || now === words ? words : `${words}\n\n${now}`), "");
}

export function RefineArea({ subject, part, refine, practice, page = false, tab = false }: Props) {
  const foldId = practice === undefined ? `refine/${subject}/${part}` : `refine/${subject}/practice`;
  // What the user has written but not sent is theirs until it is sent, and the send goes on when they leave the page: the app keeps
  // both, by the plan they are for (lasting.ts).
  const [text, setText] = useLasting(`${foldId}/text`, "");
  const sending = useStart(`${foldId}/sending`);
  const problem = sending.error;
  const retry = useStart(`refine-again/${subject}/${part}`);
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
        ? "The course keeps its existing concepts and notes. You’ll see the new concepts for confirmation."
        : "The app reworks the plan with your words and the files you tick, keeps the changes you made, and marks what it changed. Nothing is written until you confirm.";
  const refining = sending.working || refine.stage === "refining";
  const failed = practice?.failed ?? null;
  // Not while a send is on its way: until the plan is read again, `failed` is of the refine before it.
  useEffect(() => {
    if (failed !== null && !refining) giveBack(foldId, failed);
  }, [failed, refining, foldId]);

  const send = (): void => {
    void sending.start(practice !== undefined ? "practiceRefine" : refine.addsOnly ? "more" : "refine", async () => {
      const result = practice === undefined ? await window.otto.refinePlan(subject, part, text) : await practice.send(text);
      if (result.ok) {
        setText((current) => current === text ? "" : current);
        setLasting<string | null>(`${foldId}/given-back`, null, null);
        setFolds([foldId], false);
      }
      return result;
    });
  };

  const status =
    refine.stage === "refining" ? (
      <p className="refine-status" role="status">
        {refine.note !== null && `${refine.note} `}
        {page ? "You’ll see the new concepts for confirmation." : "The current plan stays in place while the changes are prepared."}
      </p>
    ) : refine.stage === "failed" ? (
      <FailedBox target="refine" title="Refine failed" reason={refine.note}>
        <WorkButton className="quiet" working={retry.working} workingLabel="Refining again…" tick={false} onClick={() => void retry.start(refine.addsOnly ? "more" : "refine", () => window.otto.retryRefine(subject, part))}>
          Try again
        </WorkButton>
        <button type="button" className="quiet" disabled={retry.working} onClick={() => void window.otto.dismissRefine(subject, part)}>
          Dismiss
        </button>
        {retry.error !== null && <WorkError>{retry.error}</WorkError>}
      </FailedBox>
    ) : null;

  const body = (
    <div className="refine-body">
      <p className="refine-ask">
        <label className="field-label" htmlFor={`refine-text-${subject}-${part}`}>
          {refine.addsOnly ? "Which concepts should be added?" : "What should change?"}
        </label>
        <FloatTip label="About: Refine the plan" tip={tip} />
      </p>
      <textarea
        id={`refine-text-${subject}-${part}`}
        rows={3}
        maxLength={REFINE_MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={practice?.placeholder ?? (refine.addsOnly ? "For example: add a section on probability" : "For example: go deeper on consistency, or use these pages to fill gaps")}
      />
      {practice === undefined && <RefineFiles subject={subject} files={refine.files} />}
      <div className={page ? "refine-foot action-row" : "refine-foot button-row"}>
        {page && !refining && why && <p className="gate row-start" role="status">{why}</p>}
        <WorkButton className={tab ? "quiet" : "primary"} working={refining} workingLabel="Refining the plan…" failed={problem !== null || refine.stage === "failed" || failed !== null} disabled={nothing || why !== null} onClick={send}>
          Refine
        </WorkButton>
        {!page && !refining && why && <p className="gate" role="status">{why}</p>}
      </div>
      {problem !== null && <WorkError onRetry={send}>{problem}</WorkError>}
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
  const open = useCourseLink(subject);
  return (
    <div className="refine-files">
      <p className="refine-ask">
        <span className="field-label">Files to read</span>
        <FloatTip label="About: Files to read" tip="These files haven’t been used in a plan yet. Extra reading can fill gaps without changing which concepts the course covers." />
        <button type="button" className="quiet small" onClick={() => open("materials", "files")}>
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
              {f.forGaps && <span className="chip">Extra reading</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

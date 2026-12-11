// The results of a run of the tests (PD-26), on the code box after Run and on the result screen after Submit: how many tests passed, each
// example test with what was expected and what came, a failed hidden test by its kind of case (never its input), the user's own output
// apart from the tests' lines, and any error text. A line that says what else went wrong comes first, in plain words.
import type { ReactElement, Ref } from "react";
import type { TestsView } from "../../shared/practice-item.ts";
import { seconds } from "./run-summary.ts";

interface Props {
  run: TestsView;
  /** The heading, such as "Example tests" or "Tests". */
  title: string;
  /** The heading's element, for a page that moves the keyboard focus to it when the result arrives. It can take focus from code, not from Tab. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** False where the line above the result already says how many tests passed (the code box's summary under the editor). */
  countLine?: boolean;
}

export function TestResults({ run, title, headingRef, countLine = true }: Props): ReactElement {
  const total = run.tests.length;
  const shown = run.tests.filter((t) => !t.hidden || !t.passed);
  const hiddenPassed = run.tests.filter((t) => t.hidden && t.passed).length;
  return (
    <section className="codebox-results" aria-label={title}>
      <h3 ref={headingRef} tabIndex={-1}>
        {title}
      </h3>
      {countLine && (
        <p className={`codebox-summary ${run.allPassed ? "good" : "bad"}`} role="status">
          <strong>
            {run.passedCount} of {total} {total === 1 ? "test" : "tests"} passed
          </strong>
          <span className="muted"> in {seconds(run.durationMs)}</span>
        </p>
      )}
      {run.problem !== null && <p className="codebox-problem">{run.problem}</p>}
      <ul className="codebox-tests">
        {shown.map((t) => (
          <li key={t.id} className={!t.reported ? "none" : t.passed ? "hit" : "missed"}>
            <span className="item-mark" aria-label={!t.reported ? "No result" : t.passed ? "Passed" : "Failed"}>
              {!t.reported ? "–" : t.passed ? "✓" : "✗"}
            </span>
            <div>
              <p>
                {t.hidden && <span className="label">A hidden test: </span>}
                {t.name}
                {!t.reported && <span className="muted"> (no result)</span>}
              </p>
              {t.reported && !t.passed && !t.hidden && (
                <dl className="codebox-diff">
                  <div>
                    <dt>Expected</dt>
                    <dd>
                      <pre>{t.expected}</pre>
                    </dd>
                  </div>
                  <div>
                    <dt>Yours gave</dt>
                    <dd>
                      <pre>{t.got}</pre>
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          </li>
        ))}
      </ul>
      {hiddenPassed > 0 && (
        <p className="muted">
          {hiddenPassed} hidden {hiddenPassed === 1 ? "test" : "tests"} passed.
        </p>
      )}
      {run.userOutput.trim() !== "" && (
        <div className="codebox-output">
          <h4 className="label">What your code printed</h4>
          <pre>{run.userOutput}</pre>
        </div>
      )}
      {run.errorOutput.trim() !== "" && (
        <div className="codebox-output codebox-errors">
          <h4 className="label">Error text</h4>
          <pre>{run.errorOutput}</pre>
        </div>
      )}
    </section>
  );
}

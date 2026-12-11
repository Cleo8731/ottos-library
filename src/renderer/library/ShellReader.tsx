// The reader for a note that is not written yet (a shell): what the course plan says about the
// concept, its links, where its writing stands, and "Write now". Opening it writes nothing.
import type { ReactElement } from "react";
import type { NoteLensView, ShellView } from "../../shared/courses.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { NoteLenses } from "./NoteLenses.tsx";
import { incomingLinks, type NoteGraph } from "../../shared/notes.ts";

interface Props {
  shell: ShellView;
  lenses: readonly NoteLensView[];
  graph: NoteGraph;
  onOpenNote: (id: string) => void;
}

export function ShellReader({ shell, lenses, graph, onOpenNote }: Props) {
  const titles = new Map(graph.notes.map((n) => [n.id, n.title] as const));
  const link = (target: string): ReactElement =>
    titles.has(target) ? (
      <a
        className="note-link"
        href={`#${target}`}
        onClick={(e) => {
          e.preventDefault();
          onOpenNote(target);
        }}
      >
        {titles.get(target)}
      </a>
    ) : (
      <span className="note-link missing" title="This note is not in your library yet">
        {target}
      </span>
    );
  const list = (ids: readonly string[]): ReactElement => (
    <ul>
      {ids.map((target) => (
        <li key={target}>{link(target)}</li>
      ))}
    </ul>
  );
  const neededFor = incomingLinks(graph, shell.id).neededFor;
  const hasLinks = shell.prerequisites.length > 0 || shell.kindOf !== null || neededFor.length > 0;

  return (
    <article className="reader reader-shell">
      <header className="reader-head">
        <h1>{shell.title}</h1>
        <p className="reader-meta">
          <span className="label">{shell.subjectName}</span>
          <code>{shell.id}</code>
          <span className="chip not-written">Not written yet</span>
        </p>
        {shell.terms.length > 0 && (
          <p className="terms">
            <span className="muted">Terms: </span>
            <b>{shell.terms[0]}</b>
            {shell.terms.slice(1).map((t) => `, ${t}`)}
          </p>
        )}
      </header>

      <div className="reader-main">
        <WritingStatus shell={shell} />

        <section className="reader-section shell-plan label-block">
          <h2 className="label">What the plan says</h2>
          <p className="shell-idea">{shell.idea}</p>
          {shell.keyInsight !== null && (
            <p className="shell-insight">
              <b>Key insight.</b> {shell.keyInsight}
            </p>
          )}
          <p className="shell-depth">
            <b>Depth: {shell.depth}.</b> {shell.depthReason}
          </p>
          {shell.section !== null && <p className="muted shell-section">From the section "{shell.section}".</p>}
        </section>

        <NoteLenses lenses={lenses} />

        {hasLinks && (
          <section className="reader-section label-block">
            <h2 className="label">Connections</h2>
            <dl className="links">
              {shell.prerequisites.length > 0 && (
                <>
                  <dt>Study these first</dt>
                  <dd>{list(shell.prerequisites)}</dd>
                </>
              )}
              {shell.kindOf !== null && (
                <>
                  <dt>A kind of</dt>
                  <dd>{list([shell.kindOf])}</dd>
                </>
              )}
              {neededFor.length > 0 && (
                <>
                  <dt>Needed for</dt>
                  <dd>{list(neededFor)}</dd>
                </>
              )}
            </dl>
          </section>
        )}
      </div>
    </article>
  );
}

/** Where the note's writing stands, and the button that writes it now. */
function WritingStatus({ shell }: { shell: ShellView }) {
  const work = useWork(`write-now/${shell.id}`);
  const writeNow = (): void => void work.run(() => window.otto.writeNow(shell.subject, shell.key));
  const retry = (): void => void work.run(() => window.otto.retryNote(shell.subject, shell.key));
  const failure = work.error !== null ? <WorkError onRetry={shell.status === "failed" ? retry : writeNow}>{work.error}</WorkError> : null;
  if (shell.status === "writing") {
    return (
      <div className="shell-status writing" role="status">
        <p>
          <span className="spinner" aria-hidden="true" />
          <b>This note is being written now.</b> It takes about a minute. It appears here when it is done.
        </p>
        {shell.held !== null && <p className="muted">{shell.held}</p>}
      </div>
    );
  }
  if (shell.status === "failed") {
    return (
      <div className="shell-status failed" role="alert">
        <p>
          <b>This note could not be written.</b>
        </p>
        {shell.problem !== null && <p>{shell.problem}</p>}
        <div className="shell-actions button-row">
          <WorkButton className="primary" working={work.working} workingLabel="Writing this note again…" failed={work.error !== null} doneLabel="Started" onClick={retry}>
            Try again
          </WorkButton>
          <button type="button" className="quiet" disabled={work.working} onClick={() => void window.otto.dropNote(shell.subject, shell.key)}>
            Drop this concept
          </button>
        </div>
        <p className="muted">Notes that build on this one wait for it. Dropping the concept lets the notes after it go on without it.</p>
        {failure}
      </div>
    );
  }
  if (shell.status === "queued") {
    return (
      <div className="shell-status queued" role="status">
        <p>
          <b>This note is waiting its turn to be written.</b> It appears here when it is done.
        </p>
        {shell.waitingFor.length > 0 && <p className="muted">It waits for the notes it builds on: {shell.waitingFor.join(", ")}.</p>}
        {shell.held !== null && <p className="shell-held">{shell.held}</p>}
        <div className="shell-actions button-row">
          <WorkButton className="quiet" working={work.working} workingLabel="Writing this note now…" failed={work.error !== null} doneLabel="Started" onClick={writeNow}>
            Write now
          </WorkButton>
        </div>
        {failure}
      </div>
    );
  }
  return (
    <div className="shell-status" role="status">
      <p>
        <b>This note is not written yet.</b> It is written when you are close to it in Learn.
      </p>
      <div className="shell-actions button-row">
        <WorkButton className="primary" working={work.working} workingLabel="Writing this note now…" failed={work.error !== null} doneLabel="Started" onClick={writeNow}>
          Write now
        </WorkButton>
      </div>
      {failure}
    </div>
  );
}

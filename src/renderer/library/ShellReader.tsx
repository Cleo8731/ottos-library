// The reader for a note that is not written yet (a shell), laid out as a written note's page is: the same head, then what the
// course plan says about the concept where the note's text would be, "Write now", and its links. Opening it writes nothing.
import { TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";
import type { NoteLensView, ShellView } from "../../shared/courses.ts";
import { pointAt } from "../banner-target.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { useDropIdea } from "../courses/drop-idea.tsx";
import { NoteLenses } from "./NoteLenses.tsx";
import { MissingNote, PlaceLine, ReaderTitle, Terms } from "./NoteReader.tsx";
import { ReaderFrame } from "./ReaderFrame.tsx";
import { StudiedLine } from "./StudiedBefore.tsx";
import type { NoteRunView } from "./note-run.ts";
import { incomingLinks, type NoteGraph } from "../../shared/notes.ts";

interface Props {
  shell: ShellView;
  lenses: readonly NoteLensView[];
  graph: NoteGraph;
  run: NoteRunView | null;
  onOpenNote: (id: string) => void;
  onCourse?: ((code: string) => void) | undefined;
  onOpenWindow?: (() => void) | undefined;
}

export function ShellReader({ shell, lenses, graph, run, onOpenNote, onCourse, onOpenWindow }: Props) {
  const titles = new Map(graph.notes.map((n) => [n.id, n.title] as const));
  const link = (target: string, failed = false): ReactElement =>
    titles.has(target) ? (
      <a
        className="note-link"
        href={`#${target}`}
        onClick={(e) => {
          e.preventDefault();
          if (failed) pointAt(`shell/${target}`, "prerequisite");
          onOpenNote(target);
        }}
      >
        {titles.get(target)}
      </a>
    ) : (
      <MissingNote />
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
    <ReaderFrame place={`shell/${shell.id}`} outline={[]} className="reader-shell">
      {() => (
        <>
      <header className="reader-head">
        <ReaderTitle title={shell.title} onOpenWindow={onOpenWindow} />
        <PlaceLine run={run} unwritten onCourse={onCourse} />
        {run !== null && <StudiedLine run={run} />}
        <Terms terms={shell.terms} title={shell.title} />
      </header>

      <div className="reader-main">
        {/* The plan's idea stands where the note's text will: it is what the user reads to tell whether they know the concept. Its
            depth and section are said once, in "In your courses" and under the title. */}
        <section className="shell-plan">
          <h2 className="label">What the plan says</h2>
          <p className="shell-idea">{shell.idea}</p>
          {shell.keyInsight !== null && (
            <p className="shell-insight">
              <b>Key insight.</b> {shell.keyInsight}
            </p>
          )}
        </section>

        <WritingStatus shell={shell} link={link} run={run} />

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
        </>
      )}
    </ReaderFrame>
  );
}

/**
 * Where the note's writing stands, and the button that writes it now. A note that builds on one that could not be written is not
 * written until that one is, so the page says so and links to it, where Try again and Drop are, instead of offering Write now.
 */
function WritingStatus({ shell, link, run }: { shell: ShellView; link: (id: string, failed: boolean) => ReactElement; run: NoteRunView | null }) {
  const work = useWork(`write-now/${shell.id}`);
  const drop = useDropIdea({
    course: run?.course.code ?? shell.subject,
    key: run?.place.note.key ?? shell.key,
    noteId: shell.id,
    title: shell.title,
    courseName: run?.course.name ?? shell.subjectName,
  });
  const writeNow = (): void => void work.run(() => window.otto.writeNow(shell.subject, shell.key));
  const retry = (): void => void work.run(() => window.otto.retryNote(shell.subject, shell.key));
  if (shell.status === "writing") {
    return (
      <div className="shell-status writing" role="status">
        <p>
          <span className="spinner" aria-hidden="true" />
          Writing this note. This usually takes about a minute.
        </p>
        {shell.held !== null && <p className="shell-held">{shell.held}</p>}
      </div>
    );
  }
  if (shell.status === "failed") {
    return (
      <div className="shell-status failed" role="alert" data-destination="prerequisite">
        <p className="goal-banner-question">
          <TriangleAlert className="banner-mark" size={15} aria-hidden="true" />
          <b>This note could not be written.</b>
        </p>
        {shell.problem !== null && <p>{shell.problem}</p>}
        {run && run.courses.length > 1 && <p className="muted">Your other courses keep this note.</p>}
        {drop.question ?? (
          <div className="shell-actions button-row">
            <WorkButton className="primary" working={work.working} workingLabel="Writing this note again…" failed={work.error !== null} doneLabel="Started" onClick={retry}>
              Try again
            </WorkButton>
            <button type="button" className="quiet" ref={drop.opener} disabled={work.working} onClick={drop.ask}>
              Drop from {run?.course.name ?? shell.subjectName}
            </button>
          </div>
        )}
        {work.error !== null && drop.question === null && <WorkError>{work.error}</WorkError>}
      </div>
    );
  }
  if (shell.failedFirst.length > 0) {
    const first = shell.failedFirst;
    return (
      <div className="shell-status">
        <p className="shell-held">
          This note builds on{" "}
          {first.map((n, i) => (
            <span key={n.id}>
              {i > 0 && (i === first.length - 1 ? " and " : ", ")}
              {link(n.id, true)}
            </span>
          ))}
          , which could not be written.
        </p>
        <div className="shell-actions button-row">
          <WorkButton className="quiet" working={work.working} workingLabel="Starting…" tick={false}
            onClick={() => void work.run(() => window.otto.retryPrerequisites(shell.subject, shell.key))}>
            {first.length === 1 ? "Try again" : "Try all again"}
          </WorkButton>
        </div>
        {work.error !== null && <WorkError>{work.error}</WorkError>}
      </div>
    );
  }
  // Waiting its turn or not yet released for writing, the page offers to write it now; it is written in time either way.
  return (
    <div className="shell-status">
      {shell.held !== null && <p className="shell-held">{shell.held}</p>}
      <div className="shell-actions button-row">
        <WorkButton className="quiet" working={work.working} workingLabel="Writing this note now…" failed={work.error !== null} doneLabel="Started" onClick={writeNow}>
          Write now
        </WorkButton>
      </div>
      {work.error !== null && <WorkError onRetry={writeNow}>{work.error}</WorkError>}
    </div>
  );
}

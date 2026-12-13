// The note reader (M30, M36): a note's text, its terms and its links, its sources, and a
// small "why" detail that names who wrote it.
import { useEffect, useMemo, useState, type ReactElement } from "react";
import type { ClaimDetail, NoteClaimsView, NoteLensView, ShellView } from "../../shared/courses.ts";
import type { FigureView } from "../../shared/figures.ts";
import { modelName, noteByline } from "../../shared/byline.ts";
import { incomingLinks, type GraphArgument, type Note, type NoteAuthor, type NoteGraph } from "../../shared/notes.ts";
import { Byline } from "../Byline.tsx";
import { FoldSummary } from "../Fold.tsx";
import { SkipLine } from "../goals/SkipLine.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { ClaimPanel } from "./ClaimPanel.tsx";
import { NoteLenses } from "./NoteLenses.tsx";
import { NoteMarkdown } from "./NoteMarkdown.tsx";
import { ShellReader } from "./ShellReader.tsx";

interface Props {
  id: string;
  graph: NoteGraph;
  onOpenNote: (id: string) => void;
  /**
   * Opens a saved source's row in the Materials of a course that has it. Given only where the Library can show that page; without it
   * a source's line is plain words.
   */
  onOpenSource?: (noteId: string, sourceId: string, courses: readonly string[]) => void;
}

/** A written note with its claims, or a shell (a note not written yet), or neither when no note has this id. */
type Loaded = { id: string; note: Note | null; claims: NoteClaimsView | null; shell: ShellView | null; lenses: NoteLensView[]; figures: FigureView[] };

export function NoteReader({ id, graph, onOpenNote, onOpenSource }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [claim, setClaim] = useState<ClaimDetail | null>(null);
  /** Counts the reloads of a shell: its writing moves on (queued, writing, written) while it is open. */
  const [reloads, setReloads] = useState(0);
  const isShell = loaded?.id === id && loaded.shell !== null;
  useEffect(() => {
    let current = true;
    setClaim(null);
    void Promise.all([window.otto.getNote(id), window.otto.getNoteClaims(id), window.otto.getNoteLenses(id), window.otto.getNoteFigures(id)]).then(async ([note, claims, lenses, figures]) => {
      const shell = note === null ? await window.otto.getShell(id) : null;
      if (current) setLoaded({ id, note, claims, shell, lenses, figures });
    });
    return () => {
      current = false;
    };
  }, [id, reloads]);
  // A shell being written changes under the reader: it follows the writing, and shows the note once it exists.
  useEffect(() => {
    if (!isShell) return;
    const reload = (): void => setReloads((n) => n + 1);
    const stopCourses = window.otto.onCoursesChanged(reload);
    const stopNotes = window.otto.onNotesChanged(reload);
    return () => {
      stopCourses();
      stopNotes();
    };
  }, [isShell]);

  // A figure is drawn after its note is saved, so its place in an open note fills in: each change to the figures is read again.
  useEffect(() => {
    let current = true;
    const stop = window.otto.onFiguresChanged(() => {
      void window.otto.getNoteFigures(id).then((figures) => {
        if (current) setLoaded((was) => (was === null || was.id !== id ? was : { ...was, figures }));
      });
    });
    return () => {
      current = false;
      stop();
    };
  }, [id]);

  const known = useMemo(() => new Set(graph.notes.map((n) => n.id)), [graph]);
  const titles = useMemo(() => new Map(graph.notes.map((n) => [n.id, n.title] as const)), [graph]);

  if (loaded === null || loaded.id !== id) return <p className="reader-status">Opening…</p>;
  if (loaded.shell !== null) return <ShellReader shell={loaded.shell} lenses={loaded.lenses} graph={graph} onOpenNote={onOpenNote} />;
  const note = loaded.note;
  if (note === null) return <p className="reader-status">This note could not be found.</p>;

  const incoming = incomingLinks(graph, note.id);
  const link = (target: string): ReactElement =>
    known.has(target) ? (
      <a
        className="note-link"
        href={`#${target}`}
        onClick={(e) => {
          e.preventDefault();
          onOpenNote(target);
        }}
      >
        {titles.get(target) ?? target}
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
  const premises = (a: { premises: readonly string[] }): ReactElement => (
    <>
      {a.premises.map((p, i) => (
        <span key={p}>
          {i > 0 && " + "}
          {link(p)}
        </span>
      ))}
    </>
  );
  const usedIn: GraphArgument[] = incoming.usedIn;
  const hasLinks =
    note.prerequisites.length > 0 ||
    note.followsFrom.length > 0 ||
    note.kindOf !== null ||
    incoming.neededFor.length > 0 ||
    usedIn.length > 0 ||
    incoming.kinds.length > 0;

  // The saved sources are numbered in the note's own order; a claim's superscript carries its source's number.
  const sourceNumbers = new Map(note.sources.map((s, i) => [s.id, i + 1] as const));
  const sourceNames = new Map((loaded.claims?.sources ?? []).map((s) => [s.id, s] as const));
  const hasClaims = (loaded.claims?.marks.length ?? 0) > 0;

  return (
    <article className="reader">
      <header className="reader-head">
        <h1>{note.title}</h1>
        <Byline byline={noteByline(note.author)} />
        <p className="reader-meta">
          <span className="label">{note.subject}</span>
          <code>{note.id}</code>
        </p>
        {note.terms.length > 0 && (
          <p className="terms">
            <span className="muted">Terms: </span>
            <b>{note.terms[0]}</b>
            {note.terms.slice(1).map((t) => `, ${t}`)}
          </p>
        )}
      </header>

      <div className="reader-main">
        <SkipLine noteId={note.id} />
        <NoteMarkdown
          body={note.body}
          known={known}
          onOpenNote={onOpenNote}
          marks={loaded.claims?.marks ?? []}
          sourceNumbers={sourceNumbers}
          activeClaim={claim?.id ?? null}
          figures={loaded.figures}
          onDrawFigureAgain={(figureId) => void window.otto.drawFigureAgain(note.id, figureId)}
          onClaim={(claimId) => {
            if (claim?.id === claimId) setClaim(null);
            else void window.otto.getClaimDetail(note.id, claimId).then(setClaim);
          }}
        />
        {claim !== null && <ClaimPanel detail={claim} onClose={() => setClaim(null)} known={known} onOpenNote={onOpenNote} />}

        <NoteLenses lenses={loaded.lenses} />

        {hasLinks && (
          <section className="reader-section label-block">
            <h2 className="label">Connections</h2>
            <dl className="links">
              {note.prerequisites.length > 0 && (
                <>
                  <dt>Study these first</dt>
                  <dd>{list(note.prerequisites)}</dd>
                </>
              )}
              {note.followsFrom.length > 0 && (
                <>
                  <dt>Follows from</dt>
                  <dd>
                    <ul>
                      {note.followsFrom.map((a, i) => (
                        <li key={i}>
                          {premises(a)}
                          {a.basis !== "" && <span className="muted"> — {a.basis}</span>}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              )}
              {note.kindOf !== null && (
                <>
                  <dt>A kind of</dt>
                  <dd>{list([note.kindOf])}</dd>
                </>
              )}
              {incoming.neededFor.length > 0 && (
                <>
                  <dt>Needed for</dt>
                  <dd>{list(incoming.neededFor)}</dd>
                </>
              )}
              {usedIn.length > 0 && (
                <>
                  <dt>Used to show</dt>
                  <dd>
                    <ul>
                      {usedIn.map((a) => (
                        <li key={a.id}>
                          {link(a.conclusion)}
                          {a.premises.length > 1 && (
                            <span className="muted">
                              {" "}
                              (together with {premises({ premises: a.premises.filter((p) => p !== note.id) })})
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              )}
              {incoming.kinds.length > 0 && (
                <>
                  <dt>Kinds of this</dt>
                  <dd>{list(incoming.kinds)}</dd>
                </>
              )}
            </dl>
          </section>
        )}

        <details className="why">
          <FoldSummary>Why this note is here</FoldSummary>
          <p>{whoWrote(note.author)}</p>
          {note.revised.length > 0 && (
            <ul>
              {note.revised.map((r, i) => (
                <li key={i}>
                  {whoChanged(r)} {r.meaningChanged ? "The meaning changed." : "The meaning did not change."}
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>

      {note.sources.length > 0 && (
        <aside className="sources-card label-block" aria-label="Sources">
          <h2 className="label with-tip">
            Sources
            {hasClaims && <HelpTip place="below-end" label="About: the numbers in the note" tip="A number after a sentence names the saved source that backs it. A sentence with no number is the note writer's own words." />}
          </h2>
          <ol>
            {note.sources.map((s, i) => {
              const info = sourceNames.get(s.id);
              const name = info?.name ?? `${SOURCE_KIND_LABEL[s.kind]} ${s.id}`;
              // A file or a saved page has a row in a course's Materials, which its line opens.
              const opens = onOpenSource !== undefined && info !== undefined && (info.kind === "yours" || info.kind === "web") && info.courses.length > 0;
              return (
                <li key={s.id} title={info?.title === "" ? undefined : info?.title}>
                  <span className="source-number">{i + 1}</span>
                  {opens ? (
                    <button type="button" className="source-open" onClick={() => onOpenSource(id, s.id, info.courses)}>
                      {name}
                    </button>
                  ) : (
                    name
                  )}
                </li>
              );
            })}
          </ol>
        </aside>
      )}
    </article>
  );
}

const SOURCE_KIND_LABEL = { yours: "Your file", web: "Web page", extract: "Extract" } as const;

function day(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The first writer, in a sentence. The job's name appears only here (PRODUCT.md). */
function whoWrote(author: NoteAuthor): string {
  return author.by === "the user"
    ? `You wrote this note on ${day(author.at)}.`
    : `The Librarian wrote this note on ${day(author.at)}, using ${modelName(author.by)}${author.effort === undefined ? "" : ` at ${author.effort} effort`}.`;
}

function whoChanged(entry: NoteAuthor): string {
  return entry.by === "the user"
    ? `You changed it on ${day(entry.at)}.`
    : `Changed on ${day(entry.at)} by ${modelName(entry.by)}${entry.effort === undefined ? "" : ` at ${entry.effort} effort`}.`;
}

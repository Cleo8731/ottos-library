// The note reader (M30, M36): a note's text, its terms and its links, its sources, and a
// small "why" detail that names who wrote it.
import { readForWork, WorkView } from "../lasting.ts";
import { SquareArrowOutUpRight } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { ClaimDetail, ClaimMark, NoteClaimsView, NoteLensView, ShellView } from "../../shared/courses.ts";
import type { FigureView } from "../../shared/figures.ts";
import { modelName, noteByline } from "../../shared/byline.ts";
import { EFFORT_LABEL, type EffortLevel } from "../../shared/settings.ts";
import { incomingLinks, textWriter, type GraphArgument, type Note, type NoteAuthor, type NoteGraph } from "../../shared/notes.ts";
import { Byline } from "../Byline.tsx";
import { SkipLine } from "../goals/SkipLine.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { useActivity } from "../lifetime/time-count.ts";
import { askSourceFacts } from "../evidence/source-facts.ts";
import { ClaimPanel } from "./ClaimPanel.tsx";
import { NOTE_COURSES_ANCHOR, NoteLenses } from "./NoteLenses.tsx";
import { NoteMarkdown } from "./NoteMarkdown.tsx";
import { noteParts } from "./note-parts.ts";
import { otherTerms, takeHeadingFocus, type NoteRunView } from "./note-run.ts";
import { ReaderFrame } from "./ReaderFrame.tsx";
import type { OutlineEntry } from "../page-outline.tsx";
import { ShellReader } from "./ShellReader.tsx";
import { StudiedEnd, StudiedLine } from "./StudiedBefore.tsx";

interface Props {
  id: string;
  graph: NoteGraph;
  /** The note's way through the course its page follows (note-run.ts); null in a window of its own and for a note no course holds. */
  run?: NoteRunView | null;
  onOpenNote: (id: string) => void;
  /**
   * Opens a saved source's row in the Materials of a course that has it. Given only where the Library can show that page; without it
   * a source's line is plain words.
   */
  onOpenSource?: (noteId: string, sourceId: string, courses: readonly string[]) => void;
  /** Follows another course that holds the note; given where the page follows a course. */
  onCourse?: (code: string) => void;
  /** Opens the note in a window of its own; given only in the Library, not in such a window. */
  onOpenWindow?: () => void;
}

/** A written note with its claims, or a shell (a note not written yet), or neither when no note has this id. */
type Loaded = { id: string; note: Note | null; claims: NoteClaimsView | null; shell: ShellView | null; lenses: NoteLensView[]; figures: FigureView[] };

/** The id of the Connections section, for the note's outline. */
const CONNECTIONS_ANCHOR = "note-section-connections";

export function NoteReader({ id, graph, run = null, onOpenNote, onOpenSource, onCourse, onOpenWindow }: Props) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const mark = useRef<HTMLButtonElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const returnTo = useRef<string | null>(null);
  const [claim, setClaim] = useState<{ id: string; detail?: ClaimDetail | null } | null>(null);
  // Changing the highlight redraws the Markdown, including the button that opened the panel.
  useLayoutEffect(() => {
    if (returnTo.current === null) return;
    text.current?.querySelector<HTMLButtonElement>(`[data-claim-id="${CSS.escape(returnTo.current)}"]`)?.focus({ preventScroll: true });
    returnTo.current = null;
  }, [claim]);
  function closeClaim(restoreFocus: boolean): void {
    if (restoreFocus && claim) returnTo.current = claim.id;
    setClaim(null);
  }
  function openClaim(claimId: string): void {
    if (claim?.id === claimId) return closeClaim(true);
    const request = { id: claimId };
    setClaim(request);
    // A lookup can finish after Escape or after another mark has taken its place.
    const show = (detail: ClaimDetail | null) => setClaim((current) => current === request ? { ...request, detail } : current);
    void window.otto.getClaimDetail(id, claimId).then(show, () => show(null));
  }
  /** Counts the reloads of a shell: its writing moves on (queued, writing, written) while it is open. */
  const [reloads, setReloads] = useState(0);
  const isShell = loaded?.id === id && loaded.shell !== null;
  useEffect(() => {
    let current = true;
    setClaim(null);
    const read = () => Promise.all([window.otto.getNote(id), window.otto.getNoteClaims(id), window.otto.getNoteLenses(id), window.otto.getFiguresOf(id)]);
    void read().then(async (first) => {
      let [note, claims, lenses, figures] = first;
      const shell = note === null ? await readForWork(window.otto.getShell(id)) : null;
      // A note written between the two reads is neither a note at the first nor a shell at the second: it is read again, once.
      if (note === null && shell === null) [note, claims, lenses, figures] = await read();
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

  // After a step that took away the link the keyboard was on (NoteRunBar), the keyboard goes to the note's title once it is shown,
  // unless the user has put it somewhere else meanwhile.
  useEffect(() => {
    if (loaded?.id !== id || !takeHeadingFocus(id)) return;
    if (document.activeElement !== null && document.activeElement !== document.body) return;
    document.querySelector<HTMLElement>(".library-body.reading .reader h1")?.focus({ preventScroll: true });
  }, [loaded, id]);

  // A figure is drawn after its note is saved, so its place in an open note fills in: each change to the figures is read again.
  useEffect(() => {
    let current = true;
    const stop = window.otto.onFiguresChanged(() => {
      void window.otto.getFiguresOf(id).then((figures) => {
        if (current) setLoaded((was) => (was === null || was.id !== id ? was : { ...was, figures }));
      });
    });
    return () => {
      current = false;
      stop();
    };
  }, [id]);

  // Each source's reference is asked for now, so it is there when a number's panel opens, as in a lesson (Cites.tsx).
  const noteSources = loaded?.note?.sources;
  useEffect(() => noteSources?.forEach((s) => askSourceFacts(s.id)), [noteSources]);

  const known = useMemo(() => new Set(graph.notes.map((n) => n.id)), [graph]);
  const titles = useMemo(() => new Map(graph.notes.map((n) => [n.id, n.title] as const)), [graph]);
  // A written note on show is being read, which Stats counts as study time; a note not written yet is not.
  useActivity(loaded !== null && loaded.id === id && loaded.note !== null ? "reading" : null);

  if (loaded === null || loaded.id !== id) return <p className="reader-status">Opening…</p>;
  if (loaded.shell !== null) {
    return (
      <WorkView value={loaded.shell}>
        <ShellReader shell={loaded.shell} lenses={loaded.lenses} graph={graph} run={run} onOpenNote={onOpenNote} onCourse={onCourse} onOpenWindow={onOpenWindow} />
      </WorkView>
    );
  }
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
      <MissingNote />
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
  const tones = new Set((loaded.claims?.marks ?? []).map((m) => m.tone));
  /** Opens a source's row in Materials; undefined for a source with no row there and in a window that cannot show that page. */
  const openerOf = (sourceId: string): (() => void) | undefined => {
    const info = sourceNames.get(sourceId);
    if (onOpenSource === undefined || info === undefined || (info.kind !== "yours" && info.kind !== "web") || info.courses.length === 0) return undefined;
    return () => onOpenSource(id, sourceId, info.courses);
  };
  const parts = noteParts(note.body);
  // The outline names the text's parts, then the sections under the text (the user, 2026-12-16). A text that does not split into
  // parts has no outline: the sections alone are short enough to find.
  const outline: OutlineEntry[] =
    parts.length < 2
      ? []
      : [
          ...parts.map((p) => ({ label: p.name, anchor: p.anchor })),
          ...(loaded.lenses.length > 0 ? [{ label: "In your courses", anchor: NOTE_COURSES_ANCHOR }] : []),
          ...(hasLinks ? [{ label: "Connections", anchor: CONNECTIONS_ANCHOR }] : []),
        ];

  // The note and the version of its text: a note written again since opens at its title.
  const place = `note/${note.id}/${note.revised.at(-1)?.at ?? note.author.at}`;
  return (
    <ReaderFrame place={place} destination={`note/${note.id}`} outline={outline}>
      {(fold) => (
        <>
      <header className="reader-head">
        <ReaderTitle title={note.title} onOpenWindow={onOpenWindow} />
        <PlaceLine run={run} onCourse={onCourse} />
        {run !== null && <StudiedLine run={run} />}
        <Byline byline={noteByline(textWriter(note))} />
        <Terms terms={note.terms} title={note.title} />
      </header>

      <div className="reader-main" ref={text} data-evidence-column>
        {fold}
        <SkipLine noteId={note.id} />
        <NoteMarkdown
          body={note.body}
          parts={parts}
          known={known}
          onOpenNote={onOpenNote}
          marks={loaded.claims?.marks ?? []}
          sourceNumbers={sourceNumbers}
          activeClaim={claim?.id ?? null}
          activeMark={mark}
          figures={loaded.figures}
          noteId={note.id}
          onClaim={openClaim}
        />
        {/* Choose the side of the mark again when the full passage replaces the short waiting line. */}
        {claim !== null && (
          <ClaimPanel
            key={claim.detail === undefined ? "pending" : claim.id}
            mark={mark}
            detail={claim.detail}
            onClose={closeClaim}
            numberOf={(sourceId) => sourceNumbers.get(sourceId)}
            openerOf={openerOf}
            known={known}
            onOpenNote={onOpenNote}
          />
        )}

        {run !== null && <StudiedEnd run={run} />}

        <NoteLenses lenses={loaded.lenses} />

        {hasLinks && (
          <section id={CONNECTIONS_ANCHOR} className="reader-section label-block">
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
      </div>

      <div className="reader-side">
        {note.sources.length > 0 && (
        <aside className="sources-card label-block" aria-label="Sources">
          <h2 className="label with-tip">
            Sources
            {tones.size > 0 && <HelpTip place="below-end" label="About: the marks in the note" tip={marksTip(tones)} />}
          </h2>
          <ol>
            {note.sources.map((s, i) => {
              const info = sourceNames.get(s.id);
              const name = info?.name ?? `${SOURCE_KIND_LABEL[s.kind]} ${s.id}`;
              // A file or a saved page has a row in a course's Materials, which its line opens.
              const open = openerOf(s.id);
              return (
                <li key={s.id} title={info?.title === "" ? undefined : info?.title}>
                  <span className="source-number">{i + 1}</span>
                  {open !== undefined ? (
                    <button type="button" className="source-open" onClick={open}>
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
        <NoteFacts author={textWriter(note)} />
      </div>
        </>
      )}
    </ReaderFrame>
  );
}

/** What the marks after a note's sentences mean, a line each: the number always, and each other mark only in a note that has it. */
function marksTip(tones: ReadonlySet<ClaimMark["tone"]>): string {
  return [
    "A number after a sentence names the saved source that backs it.",
    ...(tones.has("computed") ? ["= marks a result worked out in the note."] : []),
    ...(tones.has("reasoned") ? ["∴ marks a statement that follows from others in the note."] : []),
    ...(tones.has("doubt") ? ["? marks a statement that trustworthy sources disagree about."] : []),
    "A sentence with no mark is the note writer's own words.",
  ].join("\n");
}

const SOURCE_KIND_LABEL = { yours: "Your file", web: "Web page", extract: "Extract" } as const;

function day(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The hour and minute a note was written, in the user's own clock ("8:11 PM"). */
function time(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/**
 * "Metadata" under the Sources (the user, 2026-12-16): when the note's text was written, and by which model at which effort, one fact
 * a line. The time is left out where the note's file has a day and no time. In one column it stands at the page's end.
 */
function NoteFacts({ author }: { author: NoteAuthor }): ReactElement {
  const known = !Number.isNaN(new Date(author.at).getTime());
  const facts: [string, string][] = [["Date", day(author.at)]];
  if (known && author.at.includes("T")) facts.push(["Time", time(author.at)]);
  if (author.by === "the user") facts.push(["Written by", "You"]);
  else {
    facts.push(["Model", modelName(author.by)]);
    if (author.effort !== undefined) facts.push(["Effort", EFFORT_LABEL[author.effort as EffortLevel] ?? author.effort]);
  }
  return (
    <section className="note-facts label-block" aria-label="Metadata">
      <h2 className="label">Metadata</h2>
      <dl>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}:</dt> <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Where the note stands: the course the page follows, its section, and its place among the section's notes, written or not
 * ("Coding · Trees · Note 2 of 5"). On a note several courses hold, the course is a choice, which changes the run the bar's links
 * follow and the course its tick is for. A note not written yet carries the tag that says so here. A note no course holds has no
 * place, and the line is left out.
 */
export function PlaceLine({ run, unwritten = false, onCourse }: { run: NoteRunView | null; unwritten?: boolean; onCourse?: ((code: string) => void) | undefined }) {
  if (run === null && !unwritten) return null;
  return (
    <p className="reader-meta reader-place">
      {run !== null && (
        <span>
          {run.courses.length > 1 && onCourse !== undefined ? (
            // The chosen course's full name shows at the pointer, since a long one is cut to the column's width.
            <select className="reader-course-choice" aria-label="Course this page follows" title={run.course.name} value={run.course.code} onChange={(e) => onCourse(e.target.value)}>
              {run.courses.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="reader-course">{run.course.name}</span>
          )}{" "}
          · <span className="reader-section-name">{run.place.note.section}</span> · <span className="reader-position">Note {run.place.inSection} of {run.place.ofSection}</span>
        </span>
      )}
      {unwritten && <span className="tag">Not written yet</span>}
    </p>
  );
}

/**
 * The note's title, with the button that opens the note in a window of its own right after its last word (the user, 2026-12-16): a
 * borderless icon, its words at the pointer. It is joined to the last word, so a long title never leaves it alone on a line. The
 * heading's name is the title alone; the button is reached and named on its own. A note already in its own window has no button.
 */
export function ReaderTitle({ title, onOpenWindow }: { title: string; onOpenWindow?: (() => void) | undefined }): ReactElement {
  if (onOpenWindow === undefined) return <h1 tabIndex={-1}>{title}</h1>;
  const cut = title.trimEnd().lastIndexOf(" ") + 1;
  // Even if the word is longer than a full line, its ending stays beside the button.
  const word = Array.from(title.slice(cut).trimEnd());
  return (
    <h1 tabIndex={-1} aria-label={title}>
      {title.slice(0, cut)}
      <span className="reader-title-end">
        {word.slice(0, -4).join("")}
        <span className="reader-title-tail">
          {word.slice(-4).join("")}
          <button type="button" className="reader-open" title="Open in its own window" aria-label="Open in its own window" onClick={onOpenWindow}>
            <SquareArrowOutUpRight {...ICON} size={20} />
          </button>
        </span>
      </span>
    </h1>
  );
}

/** Stands where a link would lead to a note the library does not hold. All the app has of such a note is its id, which says nothing to a reader. */
export function MissingNote() {
  return <span className="muted">(not in your library)</span>;
}

/** The note's other names: its terms, less the ones that only repeat its title, all in one style, since the title above already names the note. */
export function Terms({ terms, title }: { terms: readonly string[]; title: string }) {
  const shown = otherTerms(terms, title);
  if (shown.length === 0) return null;
  return (
    <p className="terms">
      <span className="muted">Terms: </span>
      {shown.join(", ")}
    </p>
  );
}

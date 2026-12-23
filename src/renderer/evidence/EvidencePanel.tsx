// What a citation mark opens: the evidence for a line (docs/reviews/citation-consult/). The source's name heads it, as a link to
// where the source opens, with the page and, under it, the source's reference (reference.ts); then the source's own words with the
// quoted ones marked, under the section they stand in, and the note's sentence behind a fold. A claim reasoned from others shows what it follows from; a note's own words show those words; a working shows the working.
//
// The panel floats over the page in the browser's top layer (a popover), so it never adds to the page's height or moves its scroll
// bar. It stands against its mark, above it when it fits, else below, else on the side with more room; inside the reading column;
// and no taller than 24rem or half the visible page, whichever is less. Past that its body scrolls in a lane of its own, opened on
// the quoted words. Placing it, keeping it, and closing it on Escape, a press outside or a scroll of the page are here; when it
// opens is the mark's (evidence-mark.ts).
import { Fragment, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { plainClaimSentence } from "../../shared/claim-sentence.ts";
import type { Citation } from "../../shared/lesson.ts";
import { mathForScreens } from "../../shared/markdown-dollars.ts";
import { useHostWindow } from "../host-window.ts";
import { FoldSummary } from "../Fold.tsx";
import { pointAt } from "../banner-target.ts";
import { showLibraryPage } from "../library/library-state.ts";
import { openView } from "../nav.ts";
import type { Cite, CitePart, NumberedSource, SourceLink } from "../learn/citations.ts";
import type { EvidenceAnchor } from "./evidence-mark.ts";
import { EvidenceMarkdown } from "./EvidenceMarkdown.tsx";
import { mergePassages, passageViews, withEllipses, type Passage } from "./passage.ts";
import { referenceParts } from "./reference.ts";
import { ReadingCourse, sourceCourse, useQuoteSection, useSourceFacts } from "./source-facts.ts";
import "./evidence.css";

// ---- Where a name leads ---------------------------------------------------------------------------------------------------------

/** Opens a note in the Library. */
export function openNote(id: string): void {
  showLibraryPage({ kind: "note", id });
  openView("library", "target");
}

/** Opens a saved source's row in a course's Materials. */
function openMaterials(code: string, sourceId: string): void {
  pointAt(`materials/${code}`, "source", sourceId);
  showLibraryPage({ kind: "course", code, what: "materials" });
  openView("library", "target");
}

/**
 * A source's name as a link: a web page opens in the user's browser, a saved file opens its row in Materials (in the reader's
 * course when that course holds it), and a note opens in the Library. Plain words when it leads nowhere.
 */
export function SourceName({ link, children }: { link: SourceLink; children: ReactNode }): ReactElement {
  const web = link.kind === "source" && link.url?.startsWith("https://") === true;
  const followed = useContext(ReadingCourse);
  const facts = useSourceFacts(link.kind === "source" && !web ? link.sourceId : null);
  if (link.kind === "note") {
    return (
      <button type="button" className="link-button" onClick={() => openNote(link.noteId)}>
        {children}
      </button>
    );
  }
  const url = link.url ?? (facts?.url === undefined || facts.url === "" ? undefined : facts.url);
  if (url?.startsWith("https://") === true) {
    return (
      <a className="link-button" href={url} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  }
  const code = sourceCourse(facts?.courses ?? [], link.noteId, followed);
  if (code === null) return <>{children}</>;
  return (
    <button type="button" className="link-button" onClick={() => openMaterials(code, link.sourceId)}>
      {children}
    </button>
  );
}

// ---- The source's words ---------------------------------------------------------------------------------------------------------

/** The nearest box around `el` whose content scrolls up and down, up to and not past `stop`. */
function scrollerAround(el: HTMLElement, stop: HTMLElement | null): HTMLElement | null {
  for (let at: HTMLElement | null = el; at !== null && at !== stop; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if ((y === "auto" || y === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

/** Scrolls the box that holds the quoted words, and only that box, so the words stand in its middle; a quote taller than the box opens at its start. */
export function showQuote(within: HTMLElement, stop: HTMLElement | null = null): void {
  const marks = within.querySelectorAll<HTMLElement>("mark, .marked");
  const first = marks[0];
  const last = marks[marks.length - 1];
  if (first === undefined || last === undefined) return;
  const box = scrollerAround(first, stop);
  if (box === null) return;
  const top = box.getBoundingClientRect().top;
  const start = first.getBoundingClientRect().top - top + box.scrollTop;
  const end = last.getBoundingClientRect().bottom - top + box.scrollTop;
  box.scrollTop = end - start <= box.clientHeight ? start - (box.clientHeight - (end - start)) / 2 : start - 24;
}

/** A source's passage: the short view, and the whole kept text behind "More context", the quote kept in view when either shows. */
export function SourcePassage({ passage, className = "passage" }: { passage: Passage; className?: string }): ReactElement {
  const views = useMemo(() => passageViews(passage), [passage]);
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const text = more && views.full !== null ? views.full : views.short;
  useLayoutEffect(() => {
    if (box.current !== null) showQuote(box.current, box.current.closest<HTMLElement>(".evidence-panel"));
  }, [more, passage]);
  return (
    <div className="source-passage" ref={box}>
      <EvidenceMarkdown className={className} markdown={withEllipses(text)} />
      {views.full !== null && (
        <button type="button" className="link-button passage-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? "Less context" : "More context"}
        </button>
      )}
    </div>
  );
}

/** A note's sentence, drawn as a note's text is: maths between dollars, a $ that is money left as money. */
const NoteText = ({ text }: { text: string }): ReactElement => <EvidenceMarkdown className="evidence-note-text" markdown={mathForScreens(plainClaimSentence(text))} />;

/** Under a passage: the notes whose claims quote it, each name a link, each claim's sentence behind a fold. */
function NoteSentences({ citations }: { citations: readonly Citation[] }): ReactElement {
  const notes: { id: string; title: string; sentences: string[] }[] = [];
  for (const c of citations) {
    const note = notes.find((n) => n.id === c.ref.note) ?? notes[notes.push({ id: c.ref.note, title: c.noteTitle, sentences: [] }) - 1];
    if (note !== undefined && c.claimText.trim() !== "" && !note.sentences.includes(c.claimText)) note.sentences.push(c.claimText);
  }
  return (
    <>
      {notes.map((n) => {
        const name = <SourceName link={{ kind: "note", noteId: n.id }}>{n.title}</SourceName>;
        if (n.sentences.length === 0) {
          return (
            <p key={n.id} className="evidence-from-note">
              In your note: {name}
            </p>
          );
        }
        return (
          <details key={n.id} className="evidence-from-note">
            <FoldSummary>In your note: {name}</FoldSummary>
            {n.sentences.map((s) => (
              <NoteText key={s} text={s} />
            ))}
          </details>
        );
      })}
    </>
  );
}

/** Every evidence of one kind but quotes. */
function PartView({ part }: { part: Exclude<CitePart, { kind: "quote" }> }): ReactElement {
  switch (part.kind) {
    case "reasoned":
      return (
        <section className="evidence-part">
          <NoteText text={part.citation.claimText} />
          {part.premises === null ? (
            <p className="evidence-caption">This follows from other statements in the note.</p>
          ) : (
            <>
              <p className="evidence-label">This follows from</p>
              <ul className="evidence-premises">
                {part.premises.map((s) => (
                  <li key={s}>
                    <NoteText text={s} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      );
    case "note-text":
      return (
        <section className="evidence-part">
          {part.words !== null && <EvidenceMarkdown className="evidence-note-text" markdown={mathForScreens(part.words)} />}
          <p className="evidence-caption">The note's own words, with no source behind them.</p>
        </section>
      );
    case "calc":
      return (
        <section className="evidence-part">
          <EvidenceMarkdown className="evidence-working" markdown={mathForScreens(part.how)} />
          {part.checked && <p className="evidence-status">Checked by running code</p>}
          {part.note !== undefined && (
            <p className="evidence-from-note">
              In your note: <SourceName link={{ kind: "note", noteId: part.note.id }}>{part.note.title}</SourceName>
            </p>
          )}
        </section>
      );
    case "beyond":
      return <p className="evidence-plain">From the lesson writer's own knowledge.</p>;
    case "lost":
      return <p className="evidence-plain">This lesson did not keep where this line comes from.</p>;
  }
}

/** "page 4", "pages 3–5, 9". */
export function pagesText(pages: readonly number[]): string {
  const runs: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === (pages[j] as number) + 1) j += 1;
    runs.push(i === j ? String(pages[i]) : `${pages[i]}–${pages[j]}`);
    i = j + 1;
  }
  return `${pages.length === 1 ? "page" : "pages"} ${runs.join(", ")}`;
}

/** A numbered source's title, a link where it leads: for a note, "Your note: " and the note's title as the link. */
export function SourceTitle({ source }: { source: NumberedSource }): ReactElement {
  const NOTE = "Your note: ";
  if (source.link.kind === "note" && source.title.startsWith(NOTE)) {
    return (
      <>
        {NOTE}
        <SourceName link={source.link}>{source.title.slice(NOTE.length)}</SourceName>
      </>
    );
  }
  return <SourceName link={source.link}>{source.title}</SourceName>;
}

/**
 * A saved source's reference line (reference.ts): what kind of source it is, where it was published, who wrote it, when, and when it
 * was saved; `pages` adds the pages the lesson cites. Nothing until the source's facts are known; `fallback` stands in until then
 * and for a source the store no longer has.
 */
export function SourceReference({ link, pages = [], className, fallback = null }: { link: SourceLink; pages?: readonly number[]; className: string; fallback?: ReactNode }): ReactElement | null {
  const facts = useSourceFacts(link.kind === "source" ? link.sourceId : null);
  if (facts === undefined || facts === null) return fallback === null ? null : <span className={className}>{fallback}</span>;
  const parts = [...referenceParts(facts), ...(pages.length > 0 ? [pagesText(pages)] : [])];
  // A long line wraps between two facts, never inside one, and each dot stays at the end of its line.
  return (
    <span className={className}>
      {parts.map((part, i) => (
        <Fragment key={part}>
          <span className="reference-part">
            {part}
            {i < parts.length - 1 && "\u00a0·"}
          </span>
          {i < parts.length - 1 && " "}
        </Fragment>
      ))}
    </span>
  );
}

interface HeadProps {
  headId: string;
  /** The number as the mark prints it ("[2]" in a lesson, "2" in a note); left out for a mark that is no number. */
  number?: string | undefined;
  /** What the mark names: the source's name, a link where it opens, or in words what the line rests on. */
  name: ReactNode;
  /** The pages of the source its quotes are on. */
  pages?: readonly number[];
  /** The saved source whose reference stands under the name. */
  source?: SourceLink | undefined;
  /** What the reader must know before the evidence, over the name: it stays in view while the body scrolls. */
  notice?: ReactNode;
  onClose: () => void;
}

/** The head of what a citation opens, the same in a lesson and in a note: the number and the name, the pages, and the source's reference. */
export function EvidenceHead({ headId, number, name, pages = [], source, notice, onClose }: HeadProps): ReactElement {
  return (
    <header className="evidence-head">
      <div className="evidence-heading">
        {notice !== undefined && <p className="evidence-notice">{notice}</p>}
        <p className="evidence-title" id={headId}>
          {number !== undefined && <span className="evidence-number">{number} </span>}
          {name}
          {pages.length > 0 && <span className="evidence-where"> · {pagesText(pages)}</span>}
        </p>
        {source !== undefined && <SourceReference link={source} className="evidence-reference" />}
      </div>
      <button type="button" className="quiet small" onClick={onClose}>
        Close
      </button>
    </header>
  );
}

/** A lesson's mark's head. */
function PanelHead({ cite, headId, onClose }: { cite: Cite; headId: string; onClose: () => void }): ReactElement {
  const pages = [...new Set(cite.parts.flatMap((p) => (p.kind === "quote" && p.citation.quote?.page !== undefined ? [p.citation.quote.page] : [])))].sort((a, b) => a - b);
  return (
    <EvidenceHead
      headId={headId}
      number={/^\d+$/.test(cite.label) ? `[${cite.label}]` : undefined}
      name={cite.source === undefined ? cite.title : <SourceTitle source={cite.source} />}
      pages={pages}
      source={cite.source?.link.kind === "source" ? cite.source.link : undefined}
      onClose={onClose}
    />
  );
}

/**
 * The section of its source a passage stands in, above it: for a web page, what a page number is for a book. Nothing when the text
 * has no headings above it.
 */
export function QuoteSection({ sourceId, quote }: { sourceId: string; quote: { text: string; page?: number } }): ReactElement | null {
  const section = useQuoteSection(sourceId, quote.text, quote.page);
  if (section === undefined || section === null || section.length === 0) return null;
  return <EvidenceMarkdown className="evidence-section" markdown={`From the section “${section.join(" › ")}”`} />;
}

/** What the panel's body shows for a mark: its quotes as few passages as their text allows, then its other evidence. */
export function EvidenceContent({ cite }: { cite: Cite }): ReactElement {
  const groups = useMemo(() => {
    const quotes = cite.parts.flatMap((p) => (p.kind === "quote" && p.citation.quote !== undefined ? [{ key: p.citation, quote: p.citation.quote }] : []));
    return mergePassages(quotes);
  }, [cite]);
  return (
    <div className="evidence-body">
      {groups.map((g) => (
        <section key={g.keys.map((c) => `${c.ref.note}#${c.ref.claim}`).join(" ")} className="evidence-part">
          {g.keys[0]?.quote !== undefined && <QuoteSection sourceId={g.keys[0].quote.sourceId} quote={g.keys[0].quote} />}
          <SourcePassage passage={g.passage} />
          {!g.passage.found && <p className="evidence-caption">The saved copy of the source does not hold these words.</p>}
          <NoteSentences citations={g.keys} />
        </section>
      ))}
      {cite.parts.map((part, i) => (part.kind === "quote" ? null : <PartView key={i} part={part} />))}
    </div>
  );
}

// ---- The floating panel ---------------------------------------------------------------------------------------------------------

/** Space between the panel and its line, and between the panel and the edges of the visible page. */
const GAP = 8;
const EDGE = 12;

/** The box that scrolls the mark's page: the nearest ancestor whose content scrolls up and down. */
function scrollBoxOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at !== null; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if (y === "auto" || y === "scroll") return at;
  }
  return null;
}

/** Which side of its mark the panel took when it opened; it keeps that side while its content grows (a fold, More context). */
type Side = "above" | "below" | null;

/**
 * Sets the panel's width, place and greatest height against its mark, keeping where its body is scrolled to. While the panel is
 * still `filling` (the source's reference and section come a moment after it opens), a side that has become too low is chosen again.
 */
function place(panel: HTMLElement, body: HTMLElement, mark: HTMLElement, side: { current: Side }, filling: boolean): void {
  const scrolled = body.scrollTop;
  const document = mark.ownerDocument;
  const window = document.defaultView;
  if (!window) return;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const scroller = scrollBoxOf(mark);
  const area = (scroller ?? document.documentElement).getBoundingClientRect();
  // The text's own edges: the column's box less its padding.
  const holder = mark.closest<HTMLElement>("[data-evidence-column]") ?? scroller ?? document.body;
  const edges = holder.getBoundingClientRect();
  const pad = getComputedStyle(holder);
  const column = { left: edges.left + Number.parseFloat(pad.paddingLeft), right: edges.right - Number.parseFloat(pad.paddingRight) };
  const width = Math.min(34 * rem, column.right - column.left, window.innerWidth - 2 * EDGE);
  const at = mark.getBoundingClientRect();
  const left = Math.max(EDGE, Math.min(Math.max(at.left - 2 * rem, column.left), column.right - width, window.innerWidth - EDGE - width));
  panel.style.width = `${width}px`;
  panel.style.left = `${left}px`;
  // Its height when nothing holds it in.
  panel.style.maxHeight = "none";
  const natural = panel.getBoundingClientRect().height;
  const top = Math.max(area.top, 0);
  const bottom = Math.min(area.bottom, window.innerHeight);
  const cap = Math.min(24 * rem, (bottom - top) * 0.5);
  const above = at.top - top - GAP - EDGE;
  const below = bottom - at.bottom - GAP - EDGE;
  const want = Math.min(natural, cap);
  if (filling && want > (side.current === "above" ? above : below)) side.current = null;
  side.current ??= want <= above ? "above" : want <= below ? "below" : above >= below ? "above" : "below";
  const height = Math.max(0, Math.min(want, side.current === "above" ? above : below));
  panel.style.maxHeight = `${height}px`;
  const shown = panel.getBoundingClientRect().height;
  panel.style.top = `${side.current === "above" ? at.top - GAP - shown : at.bottom + GAP}px`;
  body.scrollTop = scrolled;
}

/**
 * How long after opening the panel is still settling: the scroll that brings a mark the keyboard reached into view only moves it, and
 * it may change sides as its last lines come in.
 */
const SETTLE_MS = 250;

/** Shows the panel in the top layer against its mark, including in a separate reading window, and closes it. */
function useEvidencePopover(mark: EvidenceAnchor["mark"], takeFocus: boolean, onClose: EvidenceAnchor["onClose"]) {
  const host = useHostWindow();
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const latest = useRef(onClose);
  latest.current = onClose;

  useLayoutEffect(() => {
    const el = panel.current;
    const scroller = body.current;
    const anchor = mark.current;
    if (el === null || scroller === null || anchor === null) return undefined;
    el.showPopover();
    const side = { current: null as Side };
    const opened = performance.now();
    const filling = (): boolean => performance.now() - opened < SETTLE_MS;
    place(el, scroller, anchor, side, true);
    showQuote(scroller, el);
    const reposition = (): void => {
      if (mark.current) place(el, scroller, mark.current, side, filling());
    };
    const content = new host.ResizeObserver(reposition);
    if (scroller.firstElementChild !== null) content.observe(scroller.firstElementChild);
    const inside = (target: EventTarget | null): boolean => target instanceof host.Node && (el.contains(target) || mark.current?.contains(target) === true);
    const onScroll = (e: Event): void => {
      if (e.target instanceof host.Node && el.contains(e.target)) return;
      if (filling()) reposition();
      else latest.current(false);
    };
    const onPress = (e: PointerEvent): void => {
      if (!inside(e.target)) latest.current(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      latest.current(inside(document.activeElement));
    };
    const document = el.ownerDocument;
    host.addEventListener("scroll", onScroll, true);
    host.addEventListener("resize", reposition);
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("keydown", onKey);
    return () => {
      content.disconnect();
      host.removeEventListener("scroll", onScroll, true);
      host.removeEventListener("resize", reposition);
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [host, mark]);

  // Opened with Enter or Space, or pressed so while the pointer or the focus already showed it: the keyboard goes into the panel.
  // This comes after the effect above, which shows the panel: a panel not yet shown cannot take the focus.
  useLayoutEffect(() => {
    if (takeFocus) panel.current?.focus({ preventScroll: true });
  }, [takeFocus]);

  return { panel, body };
}

interface WindowProps {
  anchor: EvidenceAnchor;
  /** Draws the head; the id is for the words that name the panel. */
  head: (headId: string) => ReactNode;
  children: ReactNode;
}

/** The panel's frame, the same for a lesson's mark and a note's: its head, and its body in a lane that scrolls. */
export function EvidenceWindow({ anchor, head, children }: WindowProps): ReactElement {
  const { panelId, mark, takeFocus, onClose, onPointerEnter, onPointerLeave } = anchor;
  const headId = useId();
  const { panel, body } = useEvidencePopover(mark, takeFocus, onClose);
  return (
    <div
      ref={panel}
      id={panelId}
      popover="manual"
      role="dialog"
      aria-labelledby={headId}
      tabIndex={-1}
      className="evidence-panel"
      data-design-rules
      onMouseEnter={onPointerEnter}
      onMouseLeave={onPointerLeave}
    >
      {head(headId)}
      <div ref={body} className="evidence-scroll">
        {children}
      </div>
    </div>
  );
}

/** What a lesson's mark opens. */
export function EvidencePanel({ cite, anchor }: { cite: Cite; anchor: EvidenceAnchor }): ReactElement {
  return (
    <EvidenceWindow anchor={anchor} head={(headId) => <PanelHead cite={cite} headId={headId} onClose={() => anchor.onClose(true)} />}>
      <EvidenceContent cite={cite} />
    </EvidenceWindow>
  );
}

/** The panel's head and body as they are drawn inside it, for a test that reads what a mark opens. */
export function EvidenceView({ cite }: { cite: Cite }): ReactElement {
  return (
    <div className="evidence-panel">
      <PanelHead cite={cite} headId="evidence-head" onClose={() => undefined} />
      <div className="evidence-scroll">
        <EvidenceContent cite={cite} />
      </div>
    </div>
  );
}

// The citation numbers of a lesson and its Sources list. A number such as [2] follows the
// text it backs; hovering it, or moving the keyboard focus to it, shows a pop-up with the
// source's title and the passage the claim rests on. [calc] and [?] have a pop-up too. The
// numbering is in citations.ts; the look the numbers share with the Library's note reader
// (blue, small, raised) is the `cite-ref` class in styles.css.
import { useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import type { Citation } from "../../shared/lesson.ts";
import type { Cite, CiteIndex, CitePart } from "./citations.ts";

/** A note's sentence as plain words for the pop-up: a link keeps its text, and emphasis and code marks are dropped. */
export function plainSentence(markdown: string): string {
  return markdown.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");
}

/**
 * A source passage with the words around it; the quoted words are marked. It sits inside a
 * pop-up that is inside a sentence, so it is made of spans only (the stylesheet makes them blocks).
 */
export function PassageView({ citation }: { citation: Citation }): ReactElement {
  const quote = citation.quote;
  return (
    <span className="passage">
      {citation.basis === "quote" && quote !== undefined && (
        <span className="passage-quote">
          {quote.before !== "" && <span className="passage-around">…{quote.before}</span>}
          <mark>{quote.text}</mark>
          {quote.after !== "" && <span className="passage-around">{quote.after}…</span>}
        </span>
      )}
      {citation.basis === "computed" && <span className="passage-detail">Worked out by code: {citation.detail}</span>}
      {citation.basis === "reasoned" && <span className="passage-detail">Follows from claims {citation.from?.join(", ")} of this note.</span>}
      <span className="passage-meta">
        {citation.basis === "quote" && quote !== undefined ? `${quote.sourceId}${quote.page === undefined ? "" : `, page ${quote.page}`}. ` : ""}
        Claim {citation.ref.claim} of the note "{citation.noteTitle}"{citation.claimText === "" ? "." : `: ${plainSentence(citation.claimText)}`}
      </span>
    </span>
  );
}

function PartView({ part }: { part: CitePart }): ReactElement {
  return part.kind === "passage" ? <PassageView citation={part.citation} /> : <span className="cite-pop-text">{part.text}</span>;
}

interface MarkProps {
  cite: Cite;
  /** Printed in the line, not raised ("Answer from [2]"). */
  line: boolean;
  /** Shows the pop-up at the start (tests render the open state with it). */
  startOpen: boolean;
}

/** One number. The pop-up shows while the pointer is over it or it has the focus, and Escape puts it away. */
function CiteMark({ cite, line, startOpen }: MarkProps): ReactElement {
  const [hover, setHover] = useState(startOpen);
  const [focus, setFocus] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  /** Where the pop-up sits so it stays inside the lesson page: a sideways shift, and below the number when there is no room above. */
  const [place, setPlace] = useState({ dx: 0, below: false });
  const wrap = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const popId = useId();
  const open = (hover || focus) && !dismissed;

  useLayoutEffect(() => {
    if (!open) {
      setPlace({ dx: 0, below: false });
      return;
    }
    const box = pop.current?.getBoundingClientRect();
    const bounds = (wrap.current?.closest(".lesson-page") ?? document.documentElement).getBoundingClientRect();
    if (box === undefined) return;
    const dx = box.left < bounds.left + 8 ? bounds.left + 8 - box.left : box.right > bounds.right - 8 ? bounds.right - 8 - box.right : 0;
    const below = box.top < bounds.top + 8;
    if (dx !== 0 || below) setPlace({ dx, below });
  }, [open]);

  const Tag = line ? "span" : "sup";
  return (
    <Tag
      ref={wrap}
      className={line ? "cite-ref in-line" : "cite-ref"}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false);
        setDismissed(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setDismissed(true);
      }}
    >
      <button
        type="button"
        className="cite-button"
        aria-label={cite.heading}
        aria-describedby={open ? popId : undefined}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          setDismissed(false);
        }}
      >
        [{cite.label}]
      </button>
      {open && (
        <span ref={pop} id={popId} role="tooltip" className={place.below ? "cite-pop below" : "cite-pop"} style={place.dx === 0 ? undefined : { transform: `translateX(calc(-50% + ${place.dx}px))` }}>
          <span className="cite-pop-box">
            <b className="cite-pop-title">{cite.heading}</b>
            {cite.parts.map((part, i) => (
              <PartView key={i} part={part} />
            ))}
          </span>
        </span>
      )}
    </Tag>
  );
}

interface MarksProps {
  cites: readonly Cite[];
  /** Printed in the line rather than raised, for a question's "Answer from [2]". */
  line?: boolean;
  /** Opens the first pop-up at the start (tests render the open state with it). */
  startOpen?: boolean;
}

/** The numbers after one line. */
export function CiteMarks({ cites, line = false, startOpen = false }: MarksProps): ReactElement {
  return (
    <span className="cites">
      {cites.map((cite, i) => (
        <CiteMark key={cite.key} cite={cite} line={line} startOpen={startOpen && i === 0} />
      ))}
    </span>
  );
}

/** "Answer from [2]": what a question's answer key rests on, shown once the question is answered. */
export function AnswerFrom({ cites }: { cites: readonly Cite[] }): ReactElement | null {
  if (cites.length === 0) return null;
  return (
    <p className="answer-from">
      Answer from <CiteMarks cites={cites} line />
    </p>
  );
}

/** The numbered Sources list that ends the lesson. A source that is a note says how the lesson used it. */
export function LessonSources({ index }: { index: CiteIndex }): ReactElement | null {
  if (index.sources.length === 0) return null;
  return (
    <section className="lesson-sources" aria-label="Sources">
      <h2 className="lesson-sources-title">Sources</h2>
      <ol>
        {index.sources.map((source) => (
          <li key={source.n}>
            {source.title}
            {source.detail === undefined ? "" : `, ${source.detail}`}
          </li>
        ))}
      </ol>
    </section>
  );
}

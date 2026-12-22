// What a click on a sentence's mark in a note shows (M33, M36): the window a lesson's citation opens (EvidencePanel.tsx), with the same
// head and the same body, so a number leads to the same thing wherever it is pressed. The sentence itself is marked in the text beside
// the window, so it is not said again here.
//
// The head names what the sentence rests on: its source by number and name, with the page and the source's reference under it, or in
// words that it was worked out in the note or follows from its other statements. The body is the evidence: the source's own words, the
// working, or those statements. A sentence in doubt says so first.
import { useId, useMemo, type ReactElement, type ReactNode, type RefObject } from "react";
import type { ClaimDetail } from "../../shared/courses.ts";
import { mathForScreens } from "../../shared/markdown-dollars.ts";
import { EvidenceHead, QuoteSection, SourcePassage, useEvidencePopover } from "../evidence/EvidencePanel.tsx";
import { EvidenceMarkdown } from "../evidence/EvidenceMarkdown.tsx";
import { passageFrom } from "../evidence/passage.ts";
import { MARK_WORDS, NoteMarkdown } from "./NoteMarkdown.tsx";

interface Props {
  /** Undefined while it is read, null when the note does not hold it. */
  detail: ClaimDetail | null | undefined;
  mark: RefObject<HTMLButtonElement | null>;
  onClose: (restoreFocus: boolean) => void;
  /** The number the note gives a saved source. */
  numberOf: (sourceId: string) => number | undefined;
  /** What opens a saved file's row in Materials; undefined where that page cannot be shown. */
  openerOf: (sourceId: string) => (() => void) | undefined;
  /** The ids of the notes that exist and how to open one, for a link inside a sentence. */
  known: ReadonlySet<string>;
  onOpenNote: (id: string) => void;
}

type Quote = Extract<ClaimDetail["basis"], { kind: "quote" }>;

/** The source's name: a link to its web page or to the file's row in Materials, else plain words. */
function QuoteName({ basis, open }: { basis: Quote; open: (() => void) | undefined }): ReactElement {
  const name = basis.title === "" ? basis.sourceName : basis.title;
  if (basis.url !== "")
    return (
      <a className="link-button" href={basis.url} target="_blank" rel="noreferrer">
        {name}
      </a>
    );
  if (open === undefined) return <>{name}</>;
  return (
    <button type="button" className="link-button" onClick={open}>
      {name}
    </button>
  );
}

export function ClaimPanel({ detail, mark, onClose, numberOf, openerOf, known, onOpenNote }: Props): ReactElement {
  const headId = useId();
  const { panel, body } = useEvidencePopover(mark, true, onClose);
  const basis = detail?.basis;
  const number = basis?.kind === "quote" ? numberOf(basis.sourceId) : undefined;
  let name: ReactNode = "Source";
  if (basis?.kind === "quote") name = <QuoteName basis={basis} open={openerOf(basis.sourceId)} />;
  else if (basis !== undefined) name = MARK_WORDS[basis.kind];
  return (
    <div ref={panel} popover="manual" tabIndex={-1} role="dialog" className="evidence-panel" aria-labelledby={headId} data-design-rules>
      <EvidenceHead
        headId={headId}
        number={number === undefined ? undefined : String(number)}
        name={name}
        pages={basis?.kind === "quote" && basis.page !== null ? [basis.page] : []}
        source={basis?.kind === "quote" ? { kind: "source", sourceId: basis.sourceId, noteId: "" } : undefined}
        onClose={() => onClose(true)}
      />
      <div className="evidence-scroll" ref={body}>
        <div className="evidence-body">
          {detail ? (
            <section className="evidence-part">
              {detail.mark !== detail.basisMark && (
                <p className="evidence-plain">
                  <b>Disputed.</b> {detail.disputed ? "Trustworthy sources disagree about this" : "This rests on a statement that trustworthy sources disagree about"}, so the
                  app does not teach or test it.
                </p>
              )}
              <Basis detail={detail} known={known} onOpenNote={onOpenNote} />
            </section>
          ) : (
            <p className="evidence-plain" role="status">
              {detail === undefined ? "Opening…" : "This source could not be opened."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** The evidence itself. */
function Basis({ detail, known, onOpenNote }: Pick<Props, "known" | "onOpenNote"> & { detail: ClaimDetail }): ReactElement {
  const { basis } = detail;
  const passage = useMemo(
    () =>
      basis.kind === "quote"
        ? passageFrom({ before: basis.before, text: basis.quote, after: basis.after, cutStart: basis.cutBefore, cutEnd: basis.cutAfter, found: basis.found })
        : null,
    [basis],
  );
  if (basis.kind === "computed") return <EvidenceMarkdown className="evidence-working" markdown={mathForScreens(basis.detail)} />;
  if (basis.kind === "reasoned" || passage === null) {
    const from = basis.kind === "reasoned" ? basis.from.filter((f) => f.sentence !== "") : [];
    return (
      <ul className="evidence-premises">
        {from.map((f) => (
          <li key={f.id} className="evidence-note-text">
            <NoteMarkdown body={f.sentence} known={known} onOpenNote={onOpenNote} inline />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <QuoteSection sourceId={basis.sourceId} quote={{ text: basis.quote, ...(basis.page === null ? {} : { page: basis.page }) }} />
      <SourcePassage key={detail.id} passage={passage} />
      {!passage.found && <p className="evidence-caption">The saved copy of the source does not hold these words.</p>}
    </>
  );
}

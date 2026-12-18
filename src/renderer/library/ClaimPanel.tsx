// What a click on a claim's mark shows (M33, M36): the claim, its mark, and the quoted
// passage with some text around it from the saved source. The claim's sentence is a piece of the
// note's Markdown, so it is drawn as the note draws it (maths, money, bold, links); the quoted
// passage is the source's own words, cleaned and drawn as a lesson's evidence panel draws them (SourcePassage).
//
// The mark says what the claim rests on, once: nothing under it says it again. What belongs to the mark stands on its line:
// a sum the app worked out, or the link to a source's page. A claim in doubt has "(disputed)" for its mark in the note, so the
// panel says that first and what the claim rests on after it.
import { useMemo } from "react";
import type { ClaimDetail } from "../../shared/courses.ts";
import { QuoteSection, SourcePassage, SourceReference } from "../evidence/EvidencePanel.tsx";
import { passageFrom } from "../evidence/passage.ts";
import { NoteMarkdown } from "./NoteMarkdown.tsx";

interface Props {
  detail: ClaimDetail;
  onClose: () => void;
  /** The ids of the notes that exist and how to open one, for a link inside the sentence. */
  known: ReadonlySet<string>;
  onOpenNote: (id: string) => void;
}

export function ClaimPanel({ detail, onClose, known, onOpenNote }: Props) {
  const { basis } = detail;
  const passage = useMemo(
    () =>
      basis.kind === "quote"
        ? passageFrom({ before: basis.before, text: basis.quote, after: basis.after, cutStart: basis.cutBefore, cutEnd: basis.cutAfter, found: basis.found })
        : null,
    [basis],
  );
  return (
    <aside className="claim-panel" aria-label="The source of this claim">
      <header>
        <div className="claim-sentence">
          <NoteMarkdown body={detail.sentence} known={known} onOpenNote={onOpenNote} inline />
        </div>
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
      </header>
      {detail.mark !== detail.basisMark && (
        <p className="claim-status">
          <b>{detail.mark}</b>
          {detail.disputed && <span className="muted"> Trustworthy sources disagree about this, so the app does not teach or test it.</span>}
        </p>
      )}
      <p className="claim-status">
        <b>{detail.basisMark}</b>
        {basis.kind === "computed" && (
          <>
            {" "}
            <code>{basis.detail}</code>
          </>
        )}
        {basis.kind === "quote" && basis.url !== "" && (
          <>
            {" "}
            <a href={basis.url} target="_blank" rel="noreferrer">
              {basis.title !== "" ? basis.title : "Open the page"}
            </a>
          </>
        )}
        {basis.kind === "quote" && basis.url === "" && basis.title !== "" && <span className="muted"> {basis.title}</span>}
        {basis.kind === "quote" && <SourceReference link={{ kind: "source", sourceId: basis.sourceId, noteId: "" }} className="claim-reference" />}
      </p>
      {passage !== null && basis.kind === "quote" && (
        <>
          <QuoteSection sourceId={basis.sourceId} quote={{ text: basis.quote, ...(basis.page === null ? {} : { page: basis.page }) }} />
          <SourcePassage key={detail.id} passage={passage} className="passage claim-passage" />
          {!passage.found && <p className="evidence-caption">The saved copy of the source does not hold these words.</p>}
        </>
      )}
      {basis.kind === "reasoned" && (
        <div className="claim-quote">
          <ul>
            {basis.from.map((f) => (
              <li key={f.id}>
                <code>{f.id}</code> <NoteMarkdown body={f.sentence} known={known} onOpenNote={onOpenNote} inline />
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}

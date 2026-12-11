// What a click on a claim's mark shows (M33, M36): the claim, its mark, and the quoted
// passage with some text around it from the saved source. The claim's sentence is a piece of the
// note's Markdown, so it is drawn as the note draws it (maths, money, bold, links); the quoted
// passage is the source's own words and stays plain text.
import type { ClaimDetail } from "../../shared/courses.ts";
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
      <p className="claim-status">
        <b>{detail.mark}</b>
        {detail.disputed && <span className="muted"> Trustworthy sources disagree about this, so the app does not teach or test it.</span>}
      </p>
      {basis.kind === "quote" && (
        <>
          <blockquote className="claim-quote">
            <span className="muted">…{basis.before}</span>
            <mark>{basis.quote}</mark>
            <span className="muted">{basis.after}…</span>
          </blockquote>
          <p className="claim-source muted">
            From {basis.sourceName}
            {basis.page !== null && `, page ${basis.page}`}
            {basis.title !== "" && `: ${basis.title}`}{" "}
            {basis.url !== "" && (
              <a href={basis.url} target="_blank" rel="noreferrer">
                Open the page
              </a>
            )}
          </p>
        </>
      )}
      {basis.kind === "computed" && <p className="claim-quote">Worked out by the app: <code>{basis.detail}</code></p>}
      {basis.kind === "reasoned" && (
        <div className="claim-quote">
          <p>Follows from these claims of this note:</p>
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

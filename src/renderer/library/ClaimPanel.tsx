// What a click on a claim's mark shows (M33, M36): the claim, its mark, and the quoted
// passage with some text around it from the saved source. The claim's sentence is a piece of the
// note's Markdown, so it is drawn as the note draws it (maths, money, bold, links); the quoted
// passage is the source's own words and stays plain text.
//
// The mark says what the claim rests on, once: nothing under it says it again. What belongs to the mark stands on its line:
// a sum the app worked out, or the link to a source's page. A claim in doubt has "(disputed)" for its mark in the note, so the
// panel says that first and what the claim rests on after it.
import { useLayoutEffect, useRef } from "react";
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
  const box = useRef<HTMLQuoteElement>(null);
  const quoted = useRef<HTMLElement>(null);
  // The quoted words are what the panel is opened for, so the box opens on them, not on the text before them: in its middle,
  // or under one line of that text when the quote is as tall as the box.
  useLayoutEffect(() => {
    const b = box.current;
    const q = quoted.current;
    if (b === null || q === null) return;
    b.scrollTop += q.getBoundingClientRect().top - b.getBoundingClientRect().top - Math.max(24, (b.clientHeight - q.offsetHeight) / 2);
  }, [detail]);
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
      </p>
      {basis.kind === "quote" && (
        <blockquote className="claim-quote" ref={box}>
          <span className="muted">…{basis.before}</span>
          <mark ref={quoted}>{basis.quote}</mark>
          <span className="muted">{basis.after}…</span>
        </blockquote>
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

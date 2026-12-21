// A note's text, drawn from Markdown: maths through KaTeX, code blocks with coloured
// words, tables. Note ids in the text become links to those notes (M30.3): the id stays
// in the file as `[osmosis](ab-08)` (a term link) or a bare `ab-08` (an id link). A figure's
// line, `![what it shows](figure:f1)`, is drawn as the figure (NoteFigure.tsx).
import type { ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { Parent, Root, RootContent } from "mdast";
import { withClaimRuns } from "../../shared/claim-marks.ts";
import type { ClaimMark } from "../../shared/courses.ts";
import { FIGURE_ADDRESS, type FigureView } from "../../shared/figures.ts";
import { isNoteId } from "../../shared/notes.ts";
import { escapeMoneyDollars } from "../../shared/markdown-dollars.ts";
import { mathTails, mathTies } from "../math-ties.ts";
import { claimRuns } from "./claim-runs.ts";
import { onlyFigure } from "../figures/FiguresOf.tsx";
import { NoteFigure } from "./NoteFigure.tsx";
import type { NotePart } from "./note-parts.ts";
import "katex/dist/katex.min.css";

/** Where an id is found inside plain text. */
const ID_IN_TEXT = /\b[a-z]{2,4}-\d{2,}\b/g;

/** The kinds of text where an id is left alone: code is code, and a link is already a link. */
const LEAVE_ALONE = new Set(["link", "linkReference", "inlineCode", "code", "math", "inlineMath", "definition", "html"]);

/** Turns each known note id in the text into a link whose address is the id. */
export function linkNoteIds(known: ReadonlySet<string>): () => (tree: Root) => void {
  const visit = (parent: Parent): void => {
    const next: RootContent[] = [];
    for (const child of parent.children as RootContent[]) {
      if (LEAVE_ALONE.has(child.type)) {
        next.push(child);
        continue;
      }
      if (child.type !== "text") {
        if ("children" in child) visit(child as Parent);
        next.push(child);
        continue;
      }
      let last = 0;
      for (const match of child.value.matchAll(ID_IN_TEXT)) {
        if (!known.has(match[0])) continue;
        const start = match.index ?? 0;
        if (start > last) next.push({ type: "text", value: child.value.slice(last, start) });
        next.push({ type: "link", url: match[0], children: [{ type: "text", value: match[0] }] });
        last = start + match[0].length;
      }
      if (last === 0) next.push(child);
      else if (last < child.value.length) next.push({ type: "text", value: child.value.slice(last) });
    }
    parent.children = next as Parent["children"];
  };
  return () => (tree) => visit(tree);
}

interface Props {
  body: string;
  /** The ids of the notes that exist; only these become links. */
  known: ReadonlySet<string>;
  onOpenNote: (id: string) => void;
  /** The marks that replace the claim anchors in the text (M33); none for a note without claims. */
  marks?: readonly ClaimMark[];
  /** The number the reader gives each saved source (its place in the Sources card); a claim's superscript shows it. */
  sourceNumbers?: ReadonlyMap<string, number>;
  /** Called with the claim's id when its mark is clicked. */
  onClaim?: (id: string) => void;
  activeClaim?: string | null;
  /**
   * A piece of a note drawn inside other text, such as a claim's sentence in the claim panel: it takes the font and size of what
   * holds it, with no reading column around it and no paragraph margins. Maths, money and links are drawn as in the note.
   */
  inline?: boolean;
  /** The note's figures as they stand. Without them (a piece of a note drawn elsewhere) a figure's line shows nothing. */
  figures?: readonly FigureView[];
  /** The note the figures are of; a figure is drawn only when both are given. */
  noteId?: string;
  /**
   * The note's parts (note-parts.ts). With two or more, each part is drawn in a section of its own, with the id the page's outline
   * scrolls to, and a break of three dots stands between two parts (library.css).
   */
  parts?: readonly NotePart[];
}

/** The small superscript for a claim: its source's number, "=" for a computed one, "∴" for one reasoned from others, "?" for a disputed one. */
function refLabel(mark: ClaimMark, sourceNumbers: ReadonlyMap<string, number>): string {
  switch (mark.tone) {
    case "source":
      return String((mark.source === null ? undefined : sourceNumbers.get(mark.source)) ?? "•");
    case "computed":
      return "=";
    case "reasoned":
      return "∴";
    case "doubt":
      return "?";
  }
}

export function NoteMarkdown({ body, known, onOpenNote, marks = [], sourceNumbers = new Map(), onClaim, activeClaim = null, inline = false, figures, noteId, parts }: Props) {
  const byId = new Map(marks.map((m) => [m.id, m]));
  /** A figure's line as the figure; nothing where the note's figures were not given or the note's file does not list it. */
  const figureOf = (figureId: string): ReactNode => {
    const figure = figures?.find((f) => f.id === figureId);
    return figure === undefined || noteId === undefined ? null : <NoteFigure owner={noteId} figure={figure} figures={figures} />;
  };
  // Claim runs (a sentence a source backs, told apart by its number; both kinds are in ink) exist only in a note that has claims.
  const runs = marks.length === 0 ? [] : [claimRuns({ tones: new Map(marks.map((m) => [m.id, m.tone])), active: activeClaim })];
  // The claim fences go in first, since they are placed by positions in the text's own words; then each $ that is money gets its
  // backslash. A part's text holds its own claims' anchors, so a part is fenced on its own.
  const draw = (markdown: string): ReactNode => (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath, linkNoteIds(known), ...runs, mathTies]}
      rehypePlugins={[[rehypeKatex, { throwOnError: false }], mathTails, [rehypeHighlight, { detect: false }]]}
      // A figure's address is the app's own; every other address is checked as usual.
      urlTransform={(url) => (FIGURE_ADDRESS.test(url) ? url : defaultUrlTransform(url))}
      components={{
        // A paragraph that is one figure's line is the figure, with no paragraph around it. Inline, a paragraph is only its
        // words, so the sentence runs on in the text that holds it.
        p: ({ node, children }): ReactNode => {
          const figureId = onlyFigure(node);
          if (figureId !== null) return figureOf(figureId);
          return inline ? <>{children}</> : <p>{children}</p>;
        },
        img: ({ src, alt }): ReactNode => {
          const figureId = typeof src === "string" ? FIGURE_ADDRESS.exec(src)?.[1] : undefined;
          // A figure's line that shares its paragraph with words (the note writer's check refuses it) shows nothing.
          return figureId !== undefined ? null : <img src={src} alt={alt ?? ""} />;
        },
        a: ({ href, children }): ReactNode => {
          // A claim's anchor, drawn as a small superscript; a click shows the quoted passage.
          if (href !== undefined && href.startsWith("#claim-")) {
            const id = href.slice("#claim-".length);
            const mark = byId.get(id);
            if (mark === undefined) return null;
            const label = refLabel(mark, sourceNumbers);
            return (
              <sup className={`claim-ref tone-${mark.tone}`}>
                <button
                  type="button"
                  aria-pressed={activeClaim === id}
                  aria-label={`${mark.tone === "source" ? `Source ${label}` : "Claim"} ${mark.text}`}
                  title={mark.text}
                  onClick={() => onClaim?.(id)}
                >
                  {label}
                </button>
              </sup>
            );
          }
          if (href !== undefined && isNoteId(href)) {
            if (!known.has(href)) {
              return (
                <span className="note-link missing" title="This note is not in your library yet">
                  {children}
                </span>
              );
            }
            return (
              <a
                className="note-link"
                href={`#${href}`}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenNote(href);
                }}
              >
                {children}
              </a>
            );
          }
          // A web link opens in the user's browser (the main process allows only https).
          return (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          );
        },
      }}
    >
      {escapeMoneyDollars(withClaimRuns(markdown, marks))}
    </ReactMarkdown>
  );
  if (inline) return <span className="note-inline">{draw(body)}</span>;
  // The text's paragraphs are named in its group when a place in the page is kept (scroll-place.ts), so the outline folded above
  // the text in a narrow window does not change their names.
  if (parts === undefined || parts.length < 2)
    return (
      <div className="prose" data-scroll-group="text">
        {draw(body)}
      </div>
    );
  return (
    <div className="prose">
      {parts.map((part) => (
        <section key={part.anchor} id={part.anchor} className="note-part" aria-label={part.name}>
          {draw(part.text)}
        </section>
      ))}
    </div>
  );
}

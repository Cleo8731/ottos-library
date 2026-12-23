// A note's text, drawn from Markdown: maths through KaTeX, code blocks with coloured
// words, tables. Note ids in the text become links to those notes (M30.3): the id stays
// in the file as `[osmosis](ab-08)` (a term link) or a bare `ab-08` (an id link). A figure's
// line, `![what it shows](figure:f1)`, is drawn as the figure (NoteFigure.tsx).
import { createContext, Fragment, memo, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { Parent, Root, RootContent } from "mdast";
import { withClaimRuns } from "../../shared/claim-marks.ts";
import type { ClaimDetail, ClaimMark } from "../../shared/courses.ts";
import { FIGURE_ADDRESS, type FigureView } from "../../shared/figures.ts";
import { isNoteId } from "../../shared/notes.ts";
import { mathForScreens } from "../../shared/markdown-dollars.ts";
import { useEvidenceMark, type EvidenceAnchor } from "../evidence/evidence-mark.ts";
import { useHostWindow } from "../host-window.ts";
import { mathTails, mathTies } from "../math-ties.ts";
import { CLAIM_RUN, claimRuns } from "./claim-runs.ts";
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

/** What stands behind a note's marked sentences: how one sentence's evidence is read, and the panel that shows it. */
export interface ClaimEvidence {
  read: (claimId: string) => Promise<ClaimDetail | null>;
  /** `detail` is undefined while it is read, null when the note does not hold it. */
  panel: (detail: ClaimDetail | null | undefined, anchor: EvidenceAnchor) => ReactNode;
}

interface Props {
  body: string;
  /** The ids of the notes that exist; only these become links. */
  known: ReadonlySet<string>;
  onOpenNote: (id: string) => void;
  /** The marks that replace the claim anchors in the text (M33); none for a note without claims. */
  marks?: readonly ClaimMark[] | undefined;
  /** The number the reader gives each saved source (its place in the Sources card); a claim's superscript shows it. */
  sourceNumbers?: ReadonlyMap<string, number>;
  /** What a mark opens; given with the marks. */
  evidence?: ClaimEvidence;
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

/** What a mark that is no source's number says of its sentence: its name, and the head of what it opens (ClaimPanel.tsx). */
export const MARK_WORDS = { computed: "Worked out in this note", reasoned: "Follows from other statements in this note" } as const;

/** The mark in the reader's words, for a screen reader: the source's name and page, or what the sentence rests on. */
function markWords(mark: ClaimMark): string {
  switch (mark.tone) {
    case "source":
      return mark.text.replace(/^\((?:web: )?/, "").replace(/\)$/, "");
    case "computed":
    case "reasoned":
      return MARK_WORDS[mark.tone];
    case "doubt":
      return "Disputed";
  }
}

/** What the text's own parts are drawn from. */
interface Drawing extends Pick<Props, "known" | "onOpenNote"> {
  marks: ReadonlyMap<string, ClaimMark>;
  sourceNumbers: ReadonlyMap<string, number>;
  evidence?: ClaimEvidence | undefined;
  /** The claim whose evidence is open: its sentence is marked in the text. */
  active: string | null;
  setActive: (next: (was: string | null) => string | null) => void;
  inline?: boolean;
  figures?: Props["figures"] | undefined;
  noteId?: string | undefined;
}

const DrawingContext = createContext<Drawing>({ known: new Set(), onOpenNote: () => {}, marks: new Map(), sourceNumbers: new Map(), active: null, setActive: () => {} });

/**
 * A claim's anchor, drawn as a small superscript that opens what backs the sentence, as a lesson's citation does (evidence-mark.ts).
 * The evidence is read once, when the pointer or the keyboard comes to the mark, so it is there when the panel opens.
 */
function ClaimRef({ id }: { id: string }): ReactNode {
  const { marks, sourceNumbers, evidence, setActive } = useContext(DrawingContext);
  const host = useHostWindow();
  const [detail, setDetail] = useState<ClaimDetail | null | undefined>(undefined);
  const asked = useRef(false);
  const { open, around, button, anchor } = useEvidenceMark(() => {
    if (asked.current || evidence === undefined) return;
    asked.current = true;
    // What could not be read is asked for again the next time.
    const show = (found: ClaimDetail | null): void => {
      asked.current = found !== null;
      setDetail(found);
    };
    void evidence.read(id).then(show, () => show(null));
  });
  useLayoutEffect(() => {
    if (!open) return undefined;
    setActive(() => id);
    return () => setActive((was) => (was === id ? null : was));
  }, [open, id, setActive]);
  const mark = marks.get(id);
  if (mark === undefined) return null;
  const label = refLabel(mark, sourceNumbers);
  return (
    <sup className={`claim-ref tone-${mark.tone}`} {...around}>
      <button type="button" aria-label={mark.tone === "source" ? `Source ${label}: ${markWords(mark)}` : markWords(mark)} {...button}>
        {label}
      </button>
      {/* The panel chooses its side of the mark again when the evidence takes the place of the short waiting line. */}
      {open && evidence !== undefined && createPortal(<Fragment key={detail === undefined ? "waiting" : "read"}>{evidence.panel(detail, anchor)}</Fragment>, host.document.body)}
    </sup>
  );
}

/** A claim's sentence, or a stretch of one (claim-runs.ts). */
function ClaimRun({ claim, doubt, children }: { claim: string; doubt?: boolean; children?: ReactNode }): ReactNode {
  const { active } = useContext(DrawingContext);
  return (
    <span className={`claim${doubt === true ? " doubt" : ""}${active === claim ? " active" : ""}`} data-claim={claim}>
      {children}
    </span>
  );
}

// The parts are made once, here, and read what they draw from the context, as a lesson's are (LessonMarkdown.tsx). Parts made afresh
// inside the component would be a new kind of element at each redraw, so React would rebuild every link, number and figure of the note
// each time the scroll reached another of its parts: the keyboard would lose its place and selected text would be let go.
const COMPONENTS = {
  [CLAIM_RUN]: ClaimRun,
  // A paragraph that is one figure's line is the figure, with no paragraph around it. Inline, a paragraph is only its
  // words, so the sentence runs on in the text that holds it.
  p: function Paragraph({ node, children }) {
    const { figures, noteId, inline } = useContext(DrawingContext);
    const figureId = onlyFigure(node);
    if (figureId === null) return inline === true ? <>{children}</> : <p>{children}</p>;
    // Nothing where the note's figures were not given or the note's file does not list it.
    const figure = figures?.find((f) => f.id === figureId);
    return figure === undefined || noteId === undefined ? null : <NoteFigure owner={noteId} figure={figure} figures={figures} />;
  },
  img: ({ src, alt }) => {
    const figureId = typeof src === "string" ? FIGURE_ADDRESS.exec(src)?.[1] : undefined;
    // A figure's line that shares its paragraph with words (the note writer's check refuses it) shows nothing.
    return figureId !== undefined ? null : <img src={src} alt={alt ?? ""} />;
  },
  a: function Link({ href, children }) {
    const { known, onOpenNote } = useContext(DrawingContext);
    if (href !== undefined && href.startsWith("#claim-")) return <ClaimRef id={href.slice("#claim-".length)} />;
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
} as Components;

/**
 * One stretch of Markdown, read again only when its words, its marks or the notes it may link to change: opening a sentence's evidence
 * redraws that sentence and its mark, not the note.
 */
const Drawn = memo(function Drawn({ markdown, marks, known }: { markdown: string; marks: readonly ClaimMark[]; known: ReadonlySet<string> }): ReactNode {
  // Claim runs (a sentence a source backs, told apart by its number; both kinds are in ink) exist only in a note that has claims.
  const runs = marks.length === 0 ? [] : [claimRuns({ tones: new Map(marks.map((m) => [m.id, m.tone])) })];
  // The claim fences go in first, since they are placed by positions in the text's own words; then each $ that is money gets its
  // backslash. A part's text holds its own claims' anchors, so a part is fenced on its own.
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath, linkNoteIds(known), ...runs, mathTies]}
      rehypePlugins={[[rehypeKatex, { throwOnError: false }], mathTails, [rehypeHighlight, { detect: false }]]}
      // A figure's address is the app's own; every other address is checked as usual.
      urlTransform={(url) => (FIGURE_ADDRESS.test(url) ? url : defaultUrlTransform(url))}
      components={COMPONENTS}
    >
      {mathForScreens(withClaimRuns(markdown, marks))}
    </ReactMarkdown>
  );
});

const NO_MARKS: readonly ClaimMark[] = [];

export function NoteMarkdown({ body, known, onOpenNote, marks = NO_MARKS, sourceNumbers = new Map(), evidence, inline = false, figures, noteId, parts }: Props) {
  const [active, setActive] = useState<string | null>(null);
  const draw = (markdown: string): ReactNode => <Drawn markdown={markdown} marks={marks} known={known} />;
  const drawing: Drawing = { known, onOpenNote, marks: new Map(marks.map((m) => [m.id, m])), sourceNumbers, evidence, active, setActive, inline, figures, noteId };
  const text = (content: ReactNode): ReactNode => <DrawingContext.Provider value={drawing}>{content}</DrawingContext.Provider>;
  if (inline) return text(<span className="note-inline">{draw(body)}</span>);
  // The text's paragraphs are named in its group when a place in the page is kept (scroll-place.ts), so the outline folded above
  // the text in a narrow window does not change their names.
  if (parts === undefined || parts.length < 2)
    return text(
      <div className="prose" data-scroll-group="text">
        {draw(body)}
      </div>,
    );
  return text(
    <div className="prose">
      {parts.map((part) => (
        <section key={part.anchor} id={part.anchor} className="note-part" aria-label={part.name}>
          {draw(part.text)}
        </section>
      ))}
    </div>,
  );
}

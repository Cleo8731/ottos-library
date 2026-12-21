// A lesson line's text, drawn from Markdown: maths through KaTeX (a $ that is money stays a $), code with coloured words.
// The same engines as a note's text in the Library, kept apart so the Library and Learn
// can change their looks independently. Two lesson-only additions: ==term== marks a defined
// term, and `after` (the citation numbers) is drawn at the very end of the last sentence.
// A figure's line, `![what it shows](figure:f1)`, is drawn as the figure where the page gave the text's figures
// (FiguresOf.tsx); anywhere else it shows nothing.
import { createContext, useContext, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { FIGURE_ADDRESS } from "../../shared/figures.ts";
import { escapeMoneyDollars } from "../../shared/markdown-dollars.ts";
import { onlyFigure, useFigures } from "../figures/FiguresOf.tsx";
import { NoteFigure } from "../library/NoteFigure.tsx";
import { mathTails, mathTies } from "../math-ties.ts";
import { citeSlot, curlyQuotes, keepLines, termMarks } from "./lesson-markdown-plugins.ts";
import "katex/dist/katex.min.css";

interface Props {
  text: string;
  /** A short phrase inside a sentence or a list item: no paragraph margins. */
  inline?: boolean;
  /** Drawn after the last word of the text, inside its last paragraph (the citation numbers). */
  after?: ReactNode;
  /**
   * Draws a citation mark inside the text: a link written as `[1](#cite-1)` is drawn by this function with its number
   * (the conversation's explanations, whose marks stand mid-sentence). Without it a link shows as plain text.
   */
  mark?: (n: number) => ReactNode;
  /** Each line break inside a paragraph is kept, as a learner's typed work and a reading of handwritten pages have them. */
  lines?: boolean;
}

/** The number in a citation link's address ("#cite-3" is 3), or null for any other address. */
function markNumber(href: string | undefined): number | null {
  const found = /^#cite-(\d+)$/.exec(href ?? "");
  return found === null ? null : Number(found[1]);
}

/** What one text's parts draw with: its figures, its citation numbers and its marks. */
interface Drawing {
  held: ReturnType<typeof useFigures>;
  after: ReactNode;
  mark: ((n: number) => ReactNode) | undefined;
}

const DrawingContext = createContext<Drawing>({ held: null, after: undefined, mark: undefined });

// The parts are made once, here, and read what they draw from the context. Parts made afresh inside the component would be a new
// kind of element at each redraw, so React would rebuild everything they hold, citation numbers and their open panels included, each
// time the text redrew (as a Review reply arrives, or as a lesson's page settles).
const COMPONENTS = {
  // A paragraph that is one figure's line is the figure, with no paragraph around it.
  p: function Paragraph({ node, children }) {
    const { held } = useContext(DrawingContext);
    const figureId = onlyFigure(node);
    if (figureId === null) return <p>{children}</p>;
    const figure = held?.figures.find((f) => f.id === figureId);
    return held === null || figure === undefined ? null : <NoteFigure owner={held.owner} figure={figure} figures={held.figures} />;
  },
  // A figure's line that shares its paragraph with words (the writers' checks refuse it) shows nothing.
  img: ({ src, alt }) => (typeof src === "string" && FIGURE_ADDRESS.test(src) ? null : <img src={src} alt={alt ?? ""} />),
  // A lesson has no links to follow; a link the Teacher wrote shows as plain text.
  a: function Link({ children, href }) {
    const { mark } = useContext(DrawingContext);
    const n = mark === undefined ? null : markNumber(href);
    return n === null || mark === undefined ? <span>{children}</span> : <>{mark(n)}</>;
  },
  "cite-slot": function CiteSlot() {
    return <>{useContext(DrawingContext).after}</>;
  },
} as Components;

export function LessonMarkdown({ text, inline = false, after, mark, lines = false }: Props) {
  const held = useFigures();
  return (
    <div className={inline ? "lesson-prose inline" : "lesson-prose"}>
      <DrawingContext.Provider value={{ held, after, mark }}>
        <ReactMarkdown
          // A learner's typed work (lines) keeps its quotes as typed.
          remarkPlugins={[remarkGfm, remarkMath, termMarks, mathTies, ...(lines ? [keepLines] : [curlyQuotes]), ...(after === undefined ? [] : [citeSlot])]}
          rehypePlugins={[[rehypeKatex, { throwOnError: false }], mathTails, [rehypeHighlight, { detect: false }]]}
          // A figure's address is the app's own; every other address is checked as usual.
          urlTransform={(url) => (FIGURE_ADDRESS.test(url) ? url : defaultUrlTransform(url))}
          components={COMPONENTS}
        >
          {escapeMoneyDollars(text)}
        </ReactMarkdown>
      </DrawingContext.Provider>
    </div>
  );
}

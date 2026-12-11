// A lesson line's text, drawn from Markdown: maths through KaTeX (a $ that is money stays a $), code with coloured words.
// The same engines as a note's text in the Library, kept apart so the Library and Learn
// can change their looks independently. Two lesson-only additions: ==term== marks a defined
// term, and `after` (the citation numbers) is drawn at the very end of the last sentence.
import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { escapeMoneyDollars } from "../../shared/markdown-dollars.ts";
import { mathTails, mathTies } from "../math-ties.ts";
import { citeSlot, termMarks } from "./lesson-markdown-plugins.ts";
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
}

/** The number in a citation link's address ("#cite-3" is 3), or null for any other address. */
function markNumber(href: string | undefined): number | null {
  const found = /^#cite-(\d+)$/.exec(href ?? "");
  return found === null ? null : Number(found[1]);
}

export function LessonMarkdown({ text, inline = false, after, mark }: Props) {
  const components = {
    // A lesson has no links to follow; a link the Teacher wrote shows as plain text.
    a: ({ children, href }) => {
      const n = mark === undefined ? null : markNumber(href);
      return n === null || mark === undefined ? <span>{children}</span> : <>{mark(n)}</>;
    },
    "cite-slot": () => <>{after}</>,
  } as Components;
  return (
    <div className={inline ? "lesson-prose inline" : "lesson-prose"}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, termMarks, mathTies, ...(after === undefined ? [] : [citeSlot])]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false }], mathTails, [rehypeHighlight, { detect: false }]]}
        components={components}
      >
        {escapeMoneyDollars(text)}
      </ReactMarkdown>
    </div>
  );
}

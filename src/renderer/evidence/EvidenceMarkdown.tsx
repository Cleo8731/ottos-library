// Text inside a citation: a source's passage (passage.ts), a note's sentence, or a worked step. Drawn with the same engines as a
// lesson (remark-math, KaTeX) and the quoted words marked (passage-marks.ts). Nothing in it loads or links anywhere: a source's
// own link is drawn as its words, a picture is left out, and raw HTML is dropped.
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { mathTails, mathTies } from "../math-ties.ts";
import { quoteMarks } from "./passage-marks.ts";
import "katex/dist/katex.min.css";

const COMPONENTS: Components = {
  a: ({ children }) => <span>{children}</span>,
  img: () => null,
};

/** A formula KaTeX cannot draw shows as it was typed, in the colour of the text around it. */
const KATEX = { throwOnError: false, errorColor: "currentColor" };

export function EvidenceMarkdown({ markdown, className }: { markdown: string; className: string }) {
  return (
    <div className={className}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath, mathTies]} rehypePlugins={[[rehypeKatex, KATEX], mathTails, quoteMarks]} components={COMPONENTS} skipHtml>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

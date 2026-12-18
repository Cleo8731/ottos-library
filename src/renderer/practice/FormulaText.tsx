// A learner's typed text with its formulas drawn and everything else exactly as typed: every character, line break and space, a money
// $ and Markdown's marks included (learnerPieces, markdown-dollars.ts, says which $ signs hold a formula). A formula KaTeX cannot draw,
// such as one still being typed, shows its own LaTeX in the error colour, so the learner sees where it breaks.
import katex from "katex";
import { useMemo, type ReactElement } from "react";
import { learnerPieces, type Piece } from "../../shared/markdown-dollars.ts";
import "katex/dist/katex.min.css";

/** A formula drawn by KaTeX, which escapes the formula's text and makes no link or script of it. */
function drawn(p: Extract<Piece, { kind: "formula" }>): string {
  return katex.renderToString(p.tex, { displayMode: p.display, throwOnError: false, output: "html" });
}

/** `inline` draws it inside a line of other words (a final answer in a sentence), as a span rather than a block. */
export function FormulaText({ text, inline = false }: { text: string; inline?: boolean }): ReactElement {
  const pieces = useMemo(() => learnerPieces(text), [text]);
  const Box = inline ? "span" : "div";
  return (
    <Box className="typed-work">
      {pieces.map((p, i) => {
        if (p.kind === "formula") {
          return p.display ? <div key={i} className="formula-display" dangerouslySetInnerHTML={{ __html: drawn(p) }} /> : <span key={i} dangerouslySetInnerHTML={{ __html: drawn(p) }} />;
        }
        // A formula on its own lines stands as a block, so the line breaks around it are its own edges, not blank lines.
        let words = p.text;
        if (pieces[i + 1]?.kind === "formula" && (pieces[i + 1] as { display: boolean }).display) words = words.replace(/\n$/, "");
        if (pieces[i - 1]?.kind === "formula" && (pieces[i - 1] as { display: boolean }).display) words = words.replace(/^\n/, "");
        return <span key={i}>{words}</span>;
      })}
    </Box>
  );
}

// A learner's typed text with its formulas and tables drawn and everything else exactly as typed: every character, line break and space,
// a money $ and Markdown's marks included (learnerPieces, markdown-dollars.ts, says which $ signs hold a formula and which block is a
// table). A formula KaTeX cannot draw, such as one still being typed, shows its own LaTeX in the error colour, so the learner sees where
// it breaks. A table's cells are drawn the same way, each on its own.
import katex from "katex";
// KaTeX's chemistry extension draws \ce{...} (a formula, a reaction) here, in a final answer and in the problem's own text, which shares
// this copy of KaTeX (Astra's answer-tools consult, 2026-12-18).
import "katex/contrib/mhchem";
import { useMemo, type ReactElement } from "react";
import type { AnswerTable } from "../../shared/answer-table.ts";
import { learnerPieces, type Piece } from "../../shared/markdown-dollars.ts";
import "katex/dist/katex.min.css";

/** A formula drawn by KaTeX, which escapes the formula's text and makes no link or script of it. */
function drawn(p: Extract<Piece, { kind: "formula" }>): string {
  return katex.renderToString(p.tex, { displayMode: p.display, throwOnError: false, output: "html" });
}

/** A table, in a lane of its own that scrolls sideways when it is wider than the work. */
function TypedTable({ table }: { table: AnswerTable }): ReactElement {
  const heads = table.headings ? (table.rows[0] ?? []) : null;
  const body = table.headings ? table.rows.slice(1) : table.rows;
  const align = (i: number) => ({ textAlign: table.align[i] ?? "left" }) as const;
  return (
    <div className="typed-table-lane">
      <table className="typed-table">
        {heads !== null && (
          <thead>
            <tr>
              {heads.map((h, i) => (
                <th key={i} scope="col" style={align(i)}>
                  <FormulaText text={h} inline />
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((row, r) => (
            <tr key={r}>
              {row.map((c, i) => (
                <td key={i} style={align(i)}>
                  <FormulaText text={c} inline />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** True for a piece drawn as a block of its own: a display formula or a table. */
const standsAlone = (p: Piece | undefined): boolean => p !== undefined && (p.kind === "table" || (p.kind === "formula" && p.display));

/** `inline` draws it inside a line of other words (a final answer in a sentence), as a span rather than a block. */
export function FormulaText({ text, inline = false }: { text: string; inline?: boolean }): ReactElement {
  const pieces = useMemo(() => learnerPieces(text), [text]);
  const Box = inline ? "span" : "div";
  return (
    <Box className="typed-work">
      {pieces.map((p, i) => {
        if (p.kind === "table") return <TypedTable key={i} table={p.table} />;
        if (p.kind === "formula") {
          return p.display ? <div key={i} className="formula-display" dangerouslySetInnerHTML={{ __html: drawn(p) }} /> : <span key={i} dangerouslySetInnerHTML={{ __html: drawn(p) }} />;
        }
        // A display formula or a table stands as a block, so the line breaks around it are its own edges, not blank lines.
        let words = p.text;
        if (standsAlone(pieces[i + 1])) words = words.replace(/\n$/, "");
        if (standsAlone(pieces[i - 1])) words = words.replace(/^\n/, "");
        return <span key={i}>{words}</span>;
      })}
    </Box>
  );
}

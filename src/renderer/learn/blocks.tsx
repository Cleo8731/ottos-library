// The lesson's blocks (M22.1), each a component with one look: a heading (a part's, or a
// sub-heading), text with maths (plain, or in a role's box such as a key idea or a common
// mistake), a worked example, a reveal (predict, then see), and a source excerpt. The inline
// question has its own file. Every line that rests on a source ends with its citation
// numbers (Cites.tsx), which the page numbers across the whole lesson (citations.ts).
// Figures wait for a later milestone.
import { Bookmark, CircleHelp, Eye, Lightbulb, ListOrdered, Tag, ThumbsUp, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import { TEXT_ROLE_LABELS, citationKey, stepNumbers, type ClaimRef, type ExampleBlock, type Line, type LessonBlock } from "../../shared/lesson.ts";
import { CiteMarks } from "./Cites.tsx";
import { EvidenceMarkdown } from "../evidence/EvidenceMarkdown.tsx";
import { quoteMarkdown } from "../evidence/passage.ts";
import { citesOf, type CiteIndex } from "./citations.ts";
import { LessonMarkdown } from "./LessonMarkdown.tsx";

/** The citation numbers for a line's source, or nothing when it has none to show. */
function marksFor(source: Parameters<typeof citesOf>[0], index: CiteIndex): ReactNode {
  const cites = citesOf(source, index);
  return cites.length === 0 ? undefined : <CiteMarks cites={cites} />;
}

/**
 * A heading. Level 1 (and every heading of a lesson saved before levels existed) opens a part;
 * level 2 is a sub-heading inside a part. Neither carries a source.
 */
export function HeadingBlockView({ block }: { block: Extract<LessonBlock, { kind: "heading" }> }) {
  return block.level === 2 ? <h3 className="lesson-subheading">{block.text}</h3> : <h2 className="lesson-heading">{block.text}</h2>;
}

/** The small icon each kind of box wears beside its label, so colour is never the only clue to what a box is. */
const BOX_ICON: Record<string, LucideIcon> = {
  "Key idea": Lightbulb,
  Recap: Bookmark,
  Definition: Tag,
  Tip: ThumbsUp,
  "Common mistake": TriangleAlert,
  Example: ListOrdered,
  "Predict first": Eye,
};

/** A box's small label, with its title after it when it has one: "Common mistake · Sorting after searching". */
export function BoxLabel({ label, title }: { label: string; title?: string | undefined }) {
  const Icon = BOX_ICON[label] ?? (label.startsWith("Question") ? CircleHelp : undefined);
  return (
    <p className="role-label">
      {Icon !== undefined && <Icon className="role-icon" size={16} strokeWidth={1.7} aria-hidden="true" />}
      <span className="role-name">{label}</span>
      {title !== undefined && title !== "" && (
        <>
          <span className="role-sep" aria-hidden="true">
            ·
          </span>
          <span className="role-title">{title}</span>
        </>
      )}
    </p>
  );
}

/**
 * A text block. With no role it is plain explanation and draws as bare text. A role gives it
 * its box (a tinted fill, a bar down the left, a small label), the same in every lesson, so the
 * reader learns each look once.
 */
export function TextBlockView({ block, index }: { block: Extract<LessonBlock, { kind: "text" }>; index: CiteIndex }) {
  const role = block.role;
  return (
    <section className={role === undefined ? "lesson-block text-block" : `lesson-block text-block role-block role-${role}`}>
      {role !== undefined && <BoxLabel label={TEXT_ROLE_LABELS[role]} title={block.title} />}
      <LessonMarkdown text={block.text} after={marksFor(block.source, index)} />
    </section>
  );
}

function LineView({ line, index, inline = true }: { line: Line; index: CiteIndex; inline?: boolean }): ReactElement {
  return <LessonMarkdown text={line.text} inline={inline} after={marksFor(line.source, index)} />;
}

/**
 * A step's label run into the start of its line ("**Step 1: Look at the middle.** The middle item…"), for steps inside a case: the
 * case's name is the only heading there, since two headings of one size never stand one under the other (docs/design-rules.md). A
 * line that opens with a block (a formula, code, a list, a table, a figure) keeps the label on a line of its own above it. A title
 * is plain text (checkLesson), so it can be set in bold as it is.
 */
export function withRunInLabel(label: string, text: string): string {
  const opensWithBlock = /^\s*(\$\$|```|~~~|\||#|>|[-*+]\s|\d+[.)]\s|!\[|<)/.test(text);
  if (opensWithBlock) return `**${label}**\n\n${text}`;
  return `**${/[.?!:]$/.test(label) ? label : `${label}.`}** ${text.trimStart()}`;
}

function ExampleLines({ lines, index, inCase = false }: { lines: Line[]; index: CiteIndex; inCase?: boolean }) {
  if (lines.every((s) => s.title === undefined)) {
    if (inCase && lines.length === 1) return <LineView line={lines[0]!} index={index} inline={false} />;
    return (
      <ol>
        {lines.map((line, i) => (
          <li key={i}>
            <LineView line={line} index={index} />
          </li>
        ))}
      </ol>
    );
  }
  // An untitled lead-in (such as the code to trace) leaves the first title at Step 1.
  const numbers = stepNumbers(lines);
  if (inCase) {
    return (
      <div className="case-lines">
        {lines.map((line, i) => (
          <LineView key={i} line={line.title === undefined ? line : { ...line, text: withRunInLabel(`Step ${numbers[i]}: ${line.title}`, line.text) }} index={index} inline={false} />
        ))}
      </div>
    );
  }
  return (
    <div className="example-steps">
      {lines.map((line, i) => (
        <div key={i} className="example-step">
          {line.title !== undefined && (
            <h3 className="step-title">
              Step {numbers[i]}: {line.title}
            </h3>
          )}
          <LineView line={line} index={index} inline={false} />
        </div>
      ))}
    </div>
  );
}

export function ExampleBlockView({ block, index }: { block: ExampleBlock; index: CiteIndex }) {
  return (
    <section className="lesson-block example-block role-block role-example">
      <BoxLabel label="Example" title={block.title} />
      {block.text !== undefined ? (
        <LessonMarkdown text={block.text} after={marksFor(block.source, index)} />
      ) : block.steps !== undefined ? (
        <ExampleLines lines={block.steps} index={index} />
      ) : (
        <div className="example-steps">
          {block.cases.map((c, i) => (
            <section key={i} className="example-step">
              <h3 className="step-title">{c.name}</h3>
              <ExampleLines lines={c.lines} index={index} inCase />
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

interface RevealProps {
  block: Extract<LessonBlock, { kind: "reveal" }>;
  index: CiteIndex;
  /** Start with the answer showing (tests render that state with it). */
  startRevealed?: boolean;
}

/** Predict, then see the answer. Not graded, and the page does not stop at it (M22.2). */
export function RevealBlockView({ block, index, startRevealed = false }: RevealProps) {
  const [revealed, setRevealed] = useState(startRevealed);
  return (
    <section className="lesson-block reveal-block role-block role-predict">
      <BoxLabel label="Predict first" />
      <LessonMarkdown text={block.prompt} />
      {revealed ? (
        <div className="reveal-answer">
          <LineView line={block.answer} index={index} inline={false} />
        </div>
      ) : (
        <button type="button" className="lesson-button" onClick={() => setRevealed(true)}>
          Show the answer
        </button>
      )}
    </section>
  );
}

/** A source's quoted words, in ink and italic with a hairline rule down the left, and the number of the source in the label. */
export function ExcerptBlockView({ claim, index }: { claim: ClaimRef; index: CiteIndex }) {
  const citation = index.citations[citationKey(claim)];
  if (citation === undefined) return null;
  const cites = citesOf(claim, index);
  return (
    <section className="lesson-block excerpt-block">
      <p className="quote-label">
        From the source{cites.length === 0 ? "" : " "}
        {cites.length > 0 && <CiteMarks cites={cites} />}
      </p>
      {citation.quote === undefined ? (
        <p className="lesson-quote">{citation.claimText}</p>
      ) : (
        <EvidenceMarkdown className="lesson-quote" markdown={quoteMarkdown(citation.quote.text)} />
      )}
    </section>
  );
}

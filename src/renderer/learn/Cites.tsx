// The citation marks of a lesson, of a question's "Answer from" and of the Review conversation, and a lesson's Sources list. A mark
// such as [2] follows the text it backs. It opens its evidence panel (src/renderer/evidence/EvidencePanel.tsx) at a rest of the pointer,
// at the keyboard and at a press, as a note's mark does (evidence-mark.ts). The numbering is in citations.ts; the look the marks share
// with the Library's note reader (blue, small, raised) is the `cite-ref` class in styles.css.
import { useEffect, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { HelpTip } from "../HelpTip.tsx";
import { useEvidenceMark } from "../evidence/evidence-mark.ts";
import { EvidencePanel, SourceReference, SourceTitle, pagesText } from "../evidence/EvidencePanel.tsx";
import { askSourceFacts } from "../evidence/source-facts.ts";
import { useHostWindow } from "../host-window.ts";
import type { Cite, CiteIndex } from "./citations.ts";

/** What kind of mark it is, for a look that sets a source's number apart from [calc] and [writer] (theme-reading-room.css). */
const basisOf = (cite: Cite): string => (cite.label === "writer" ? "beyond" : cite.label === "calc" ? "calc" : "source");

/** One mark and, while it is open, its panel. */
function CiteMark({ cite, line }: { cite: Cite; line: boolean }): ReactElement {
  const host = useHostWindow();
  const { open, around, button, anchor } = useEvidenceMark();
  // The source's reference is asked for now, so it is there when the panel opens.
  const sourceId = cite.source?.link.kind === "source" ? cite.source.link.sourceId : null;
  useEffect(() => {
    if (sourceId !== null) askSourceFacts(sourceId);
  }, [sourceId]);

  const Tag = line ? "span" : "sup";
  const numbered = /^\d+$/.test(cite.label);
  return (
    <Tag className={line ? "cite-ref in-line" : "cite-ref"} {...around}>
      <button type="button" className="cite-button" data-basis={basisOf(cite)} aria-label={numbered ? `[${cite.label}] ${cite.title}` : cite.title} {...button}>
        [{cite.label}]
      </button>
      {open && createPortal(<EvidencePanel cite={cite} anchor={anchor} />, host.document.body)}
    </Tag>
  );
}

interface MarksProps {
  cites: readonly Cite[];
  /** Printed in the line rather than raised, for a question's "Answer from [2]". */
  line?: boolean;
}

/** The marks after one line. */
export function CiteMarks({ cites, line = false }: MarksProps): ReactElement {
  return (
    <span className="cites">
      {cites.map((cite) => (
        <CiteMark key={cite.key} cite={cite} line={line} />
      ))}
    </span>
  );
}

/** "Answer from [2]": what a question's answer key rests on, shown once the question is answered. */
export function AnswerFrom({ cites }: { cites: readonly Cite[] }): ReactElement | null {
  if (cites.length === 0) return null;
  return (
    <p className="answer-from">
      Answer from <CiteMarks cites={cites} line />
    </p>
  );
}

/** What the marks mean, behind the "?" beside the Sources heading. */
const SOURCES_TIP = "Numbers name sources in the order they first appear. [calc] marks a line worked out in the lesson. [writer] marks the lesson writer's own knowledge.";

/** The numbered Sources list that ends the lesson: each source's name, a link where it opens, its site and the pages cited. */
export function LessonSources({ index }: { index: CiteIndex }): ReactElement | null {
  if (index.sources.length === 0) return null;
  return (
    <section className="lesson-sources" aria-label="Sources">
      <h2 className="lesson-sources-title with-tip">
        Sources
        <HelpTip place="above-start" label="About: the marks in the lesson" tip={SOURCES_TIP} />
      </h2>
      <ol>
        {index.sources.map((source) => (
          <li key={source.n}>
            <SourceTitle source={source} />
            {source.link.kind === "source" ? (
              <SourceReference link={source.link} pages={source.pages} className="lesson-source-detail" fallback={[source.site, source.pages.length > 0 ? pagesText(source.pages) : undefined].filter((s) => s !== undefined).join(" · ") || null} />
            ) : (
              source.pages.length > 0 && <span className="lesson-source-detail">{pagesText(source.pages)}</span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

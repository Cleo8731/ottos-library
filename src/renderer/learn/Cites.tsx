// The citation marks of a lesson, of a question's "Answer from" and of the Review conversation, and a lesson's Sources list. A mark
// such as [2] follows the text it backs. It opens its evidence panel (src/renderer/evidence/EvidencePanel.tsx) when the pointer rests
// on it a moment or the keyboard reaches it; a press keeps the panel open until Close, Escape, a press elsewhere or a scroll of the
// page; a second press closes it. One panel is open at a time. The numbering is in citations.ts; the look the marks share with the
// Library's note reader (blue, small, raised) is the `cite-ref` class in styles.css.
import { useEffect, useId, useRef, useState, type FocusEvent, type MouseEvent, type ReactElement } from "react";
import { HelpTip } from "../HelpTip.tsx";
import { EvidencePanel, SourceReference, SourceTitle, pagesText } from "../evidence/EvidencePanel.tsx";
import { closePanel, openPanel, useOpenPanel } from "../evidence/panel-store.ts";
import { askSourceFacts } from "../evidence/source-facts.ts";
import type { Cite, CiteIndex } from "./citations.ts";

/** How long the pointer rests on a mark before its panel opens: the app's delay for words shown on hover (HoverNote.tsx). */
const REST_MS = 250;
/** How long a panel the pointer has left stays open, so the pointer can cross the gap between mark and panel. */
const GRACE_MS = 150;

/** What kind of mark it is, for a look that sets a source's number apart from [calc] and [?] (theme-reading-room.css). */
const basisOf = (cite: Cite): string => (cite.label === "?" ? "beyond" : cite.label === "calc" ? "calc" : "source");

/** One mark and, while it is open, its panel. */
function CiteMark({ cite, line }: { cite: Cite; line: boolean }): ReactElement {
  const id = useId();
  const panelId = `${id}panel`;
  const open = useOpenPanel() === id;
  /** Kept open by a press, rather than shown while the pointer or the keyboard is on the mark. */
  const [pinned, setPinned] = useState(false);
  const [takeFocus, setTakeFocus] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  /** Set while closing puts the keyboard back on the mark, so that focus does not open the panel again. */
  const returning = useRef(false);

  const wait = (then: () => void, ms: number): void => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(then, ms);
  };
  const show = (keep: boolean, focus = false): void => {
    window.clearTimeout(timer.current);
    setPinned(keep);
    setTakeFocus(focus);
    openPanel(id);
  };
  const hide = (back = false): void => {
    window.clearTimeout(timer.current);
    closePanel(id);
    setPinned(false);
    setTakeFocus(false);
    if (back) {
      returning.current = true;
      button.current?.focus({ preventScroll: true });
      returning.current = false;
    }
  };
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      closePanel(id);
    },
    [id],
  );
  // The source's reference is asked for now, so it is there when the panel opens.
  const sourceId = cite.source?.link.kind === "source" ? cite.source.link.sourceId : null;
  useEffect(() => {
    if (sourceId !== null) askSourceFacts(sourceId);
  }, [sourceId]);

  const onFocus = (e: FocusEvent<HTMLButtonElement>): void => {
    if (!returning.current && !open && e.currentTarget.matches(":focus-visible")) show(false);
  };
  const onBlur = (e: FocusEvent<HTMLButtonElement>): void => {
    const next = e.relatedTarget;
    if (open && !pinned && !(next instanceof Node && document.getElementById(panelId)?.contains(next) === true)) hide();
  };
  // A press with the mouse keeps the panel; Enter or Space (a click with no pointer) also puts the keyboard in it.
  const onClick = (e: MouseEvent<HTMLButtonElement>): void => {
    if (open && pinned) hide();
    else show(true, e.detail === 0);
  };

  const Tag = line ? "span" : "sup";
  const numbered = /^\d+$/.test(cite.label);
  return (
    <Tag
      className={line ? "cite-ref in-line" : "cite-ref"}
      onMouseEnter={() => (open ? window.clearTimeout(timer.current) : wait(() => show(false), REST_MS))}
      onMouseLeave={() => (!open ? window.clearTimeout(timer.current) : pinned ? undefined : wait(() => hide(), GRACE_MS))}
    >
      <button
        ref={button}
        type="button"
        className="cite-button"
        data-basis={basisOf(cite)}
        aria-label={numbered ? `[${cite.label}] ${cite.title}` : cite.title}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onFocus={onFocus}
        onBlur={onBlur}
        onClick={onClick}
      >
        [{cite.label}]
      </button>
      {open && (
        <EvidencePanel
          cite={cite}
          panelId={panelId}
          mark={button}
          takeFocus={takeFocus}
          onClose={hide}
          onPointerEnter={() => window.clearTimeout(timer.current)}
          onPointerLeave={() => (pinned ? undefined : wait(() => hide(), GRACE_MS))}
        />
      )}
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
const SOURCES_TIP = "Numbers name sources in the order they first appear. [calc] marks a line worked out in the lesson. [?] marks the lesson writer's own knowledge.";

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

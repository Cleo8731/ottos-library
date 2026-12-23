// The skills of one course as tick boxes: what a practice schedule covers in it. A section is a box that is full when every skill is ticked
// and a dash when some are; it opens to its skills. A chapter stands over its sections with a box of its own, which ticks each of them. A
// section ticked whole stays whole, so a skill the course gains there later joins the schedule by itself.
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { chapterRuns } from "../../shared/courses.ts";
import { ALL_OF_IT, NOTHING_TICKED, chapterState, coveredKeysOf, isCovered, sectionState, tickChapter, tickConcept, tickSection, type ScopeSection, type SubjectScope } from "../../shared/goal-scope.ts";
import { ICON } from "../icons.tsx";
import { useLasting } from "../lasting.ts";

interface Props {
  /** Makes this list's ids unique on the page, and keeps which sections stand open. */
  idBase: string;
  /** The course's name: the head of the list. */
  name: string;
  sections: readonly ScopeSection[];
  scope: SubjectScope;
  onChange: (scope: SubjectScope) => void;
}

export function SkillTicks({ idBase, name, sections, scope: saved, onChange }: Props): ReactElement {
  // A tick shows at once; what the app then saved takes its place.
  const [scope, setScope] = useState(saved);
  const key = JSON.stringify(saved);
  useEffect(() => setScope(JSON.parse(key) as SubjectScope), [key]);
  const change = (next: SubjectScope): void => {
    setScope(next);
    onChange(next);
  };
  // A section with only some of its skills ticked starts open, so the ticks can be seen; the user opens and closes the others.
  const [open, setOpen] = useLasting<ReadonlySet<string>>(`${idBase}/expanded`, new Set(sections.filter((s) => sectionState(saved, s) === "some").map((s) => s.title)));
  const toggle = (title: string): void => setOpen((o) => new Set(o.has(title) ? [...o].filter((t) => t !== title) : [...o, title]));
  const total = sections.reduce((n, s) => n + s.concepts.length, 0);
  const ticked = coveredKeysOf(sections, scope).size;
  const row = (s: ScopeSection): ReactElement => (
    <SectionRows key={s.title} idBase={`${idBase}-s${sections.indexOf(s)}`} sections={sections} section={s} scope={scope} open={open.has(s.title)} onOpen={() => toggle(s.title)} onChange={change} />
  );
  return (
    <section className="skill-ticks" aria-label={`Skills of ${name}`}>
      <div className="skill-ticks-head">
        <TickBox id={`${idBase}-all`} state={ticked === 0 ? "none" : ticked === total ? "all" : "some"} onChange={(on) => change(on ? ALL_OF_IT : NOTHING_TICKED)}>
          {name}
        </TickBox>
        <Count of={total} n={ticked} />
      </div>
      <ul>
        {chapterRuns(sections.map((s) => ({ ...s, chapter: s.chapter ?? null, of: s }))).map((run) => {
          const inRun = run.sections.map((s) => s.of);
          if (run.chapter === null) return inRun.map(row);
          return (
            <li key={`chapter/${run.key}`} className="skill-chapter">
              <div className="skill-chapter-head">
                <TickBox id={`${idBase}-ch-${run.key}`} state={chapterState(scope, inRun)} onChange={(on) => change(tickChapter(sections, scope, inRun, on))}>
                  {run.again ? `${run.chapter} (continued)` : run.chapter}
                </TickBox>
                <Count n={inRun.reduce((sum, s) => sum + covered(scope, s), 0)} of={inRun.reduce((sum, s) => sum + s.concepts.length, 0)} />
              </div>
              <ul>{inRun.map(row)}</ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const covered = (scope: SubjectScope, s: ScopeSection): number => s.concepts.filter((c) => isCovered(scope, s.title, c.key)).length;

const Count = ({ n, of }: { n: number; of: number }): ReactElement => <span className="skill-count">{`${n} of ${of}`}</span>;

/** One section's row, and its skills when it is open. */
function SectionRows({ idBase, sections, section: s, scope, open, onOpen, onChange }: { idBase: string; sections: readonly ScopeSection[]; section: ScopeSection; scope: SubjectScope; open: boolean; onOpen: () => void; onChange: (scope: SubjectScope) => void }) {
  return (
    <li className="skill-section">
      <div className="skill-section-head">
        <button type="button" className="skill-open" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${s.title}`} title={open ? "Collapse" : "Expand"} onClick={onOpen}>
          {open ? <ChevronDown {...ICON} size={16} /> : <ChevronRight {...ICON} size={16} />}
        </button>
        <TickBox id={idBase} state={sectionState(scope, s)} onChange={(on) => onChange(tickSection(sections, scope, s.title, on))}>
          {s.title}
        </TickBox>
        <Count n={covered(scope, s)} of={s.concepts.length} />
      </div>
      {open && (
        <ul className="skill-rows">
          {s.concepts.map((c, i) => (
            <li key={c.key}>
              <TickBox id={`${idBase}-c${i}`} state={isCovered(scope, s.title, c.key) ? "all" : "none"} onChange={(on) => onChange(tickConcept(sections, scope, s.title, c.key, on))}>
                {c.title}
              </TickBox>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** A tick box with its name: full, empty, or a dash when only some of what is under it is ticked. */
function TickBox({ id, state, onChange, children }: { id: string; state: "all" | "some" | "none"; onChange: (on: boolean) => void; children: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current !== null) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <label className="tick-row">
      <input ref={ref} type="checkbox" id={id} checked={state === "all"} aria-checked={state === "some" ? "mixed" : state === "all"} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

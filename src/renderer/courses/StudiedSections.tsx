// "Concepts" in a course's settings after its yes (M27): the plan's yes page's table (PlanYes.tsx, plan-yes.css) with each concept's
// depth in this course, shown and not changed here (the user, 2026-12-17), and one column of "Studied before" ticks (the user,
// 2026-12-15). A chapter is a heading row over its sections, a section a sub-heading row, and its concepts rows set inside it, each
// with a tick of its own. A section's box shows a dash when only some of its concepts are ticked; ticking it
// ticks them all and clears their own ticks. A chapter's box ticks every section of the chapter (the user, 2026-12-12), and the last
// row's box every section of the course. The course planner ticks the sections the user's own words show they have studied (an exam on
// only the last part of a course means the earlier parts were studied).
//
// A ticked concept counts as known, with no quiz: no lesson, Review asks about it later, and Practice starts its skill partway up. Its
// note is still written, ahead of the rest. Unticked, the start a tick made is taken back unless the user has worked on the concept.
//
// Chapters start open and sections closed, so the table first shows the rows the course is laid out in, one line each, and a section
// opens to its concepts. What is open is kept by stable keys (a chapter's key, a section's title), so a refresh never moves it.
//
// The ticks wait for Apply in the settings window (applying.tsx): the change is kept as the ticks each concept should end with, and
// Apply saves each section the fewest ways that give them: a section all ticked or all unticked as a section, a mixed one by its
// concepts' own ticks.
import { useRef } from "react";
import { ChevronRight } from "lucide-react";
import { FoldBody, setFolds, useFold, useOpenFolds } from "../Fold.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { ColumnName, RowButton } from "../TableParts.tsx";
import { TickBox } from "../TickBox.tsx";
import { useDraft } from "../applying.tsx";
import { saveConceptStudied } from "../library/note-tick.ts";
import { studiedTip } from "./studied-tip.tsx";
import { DEPTH_TIP } from "./depth-tip.tsx";
import { ICON } from "../icons.tsx";
import { chapterRuns, type ChapterRun, type StudiedSectionView, type SubjectCourse } from "../../shared/courses.ts";
import { useWholeRows } from "../whole-rows.ts";
import "./plan-yes.css";

/** The keys of the folds: a chapter's records that it is collapsed (chapters start open), a section's that it is open (sections start closed). */
const chapterFold = (subject: string, key: string): string => `studied-before/${subject}/collapsed-chapter/${key}`;
const sectionFold = (subject: string, title: string): string => `studied-before/${subject}/open-section/${title}`;

/** The ticks the user set and has not applied: each changed concept's key, with whether it should count as studied before. */
type Wanted = Readonly<Record<string, boolean>>;

/** What a tick does: sets these concepts to `checked`. */
type Tick = (keys: readonly string[], checked: boolean) => void;

/** The sections with the waiting ticks in place, so every row, count and dash shows what Apply would leave. */
export function withWanted(sections: readonly StudiedSectionView[], wanted: Wanted): StudiedSectionView[] {
  return sections.map((s) => {
    const items = s.items.map((c) => ({ ...c, studied: wanted[c.key] ?? c.studied }));
    const ticked = items.filter((c) => c.studied).length;
    return { ...s, items, studied: ticked === items.length, some: ticked > 0 && ticked < items.length };
  });
}

/** Saves the waiting ticks, section by section, against the course as it is now. */
export async function saveWanted(subject: string, sections: readonly StudiedSectionView[], wanted: Wanted): Promise<void> {
  for (const s of sections) {
    const changed = s.items.filter((c) => c.key in wanted && wanted[c.key] !== c.studied);
    if (changed.length === 0) continue;
    const after = s.items.map((c) => wanted[c.key] ?? c.studied);
    if (after.every(Boolean)) await window.otto.setStudiedBefore(subject, s.title, true);
    else if (!after.some(Boolean)) await window.otto.setStudiedBefore(subject, s.title, false);
    else for (const c of changed) await saveConceptStudied(subject, c.key, wanted[c.key] ?? c.studied);
  }
}

export function StudiedSections({ course, reload }: { course: SubjectCourse; reload?: () => Promise<void> }) {
  const subject = course.code;
  // The course as last read, for Apply, which may come after the tab has closed.
  const latest = useRef(course.studiedSections);
  const box = useRef<HTMLDivElement>(null);
  useWholeRows(box);
  latest.current = course.studiedSections;
  const [wanted, setWanted, problem] = useDraft<Wanted>(`course/${subject}/studied`, {}, {
    name: `Studied before (${course.name})`,
    same: (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]),
    save: async (next) => {
      await saveWanted(subject, latest.current, next);
      await reload?.();
    },
  });
  const sections = withWanted(course.studiedSections, wanted);
  const runs = chapterRuns(sections);
  const chapters = runs.filter((r) => r.chapter !== null);
  const chapterIds = chapters.map((r) => chapterFold(subject, r.key));
  const sectionIds = sections.map((s) => sectionFold(subject, s.title));
  const folds = useOpenFolds();
  if (sections.length === 0) return null;
  // A tick that puts a concept back as it is saved takes it out of the change, so ticking and unticking leaves nothing to apply.
  const tick: Tick = (keys, checked) => {
    const saved = new Map(course.studiedSections.flatMap((s) => s.items.map((c) => [c.key, c.studied] as const)));
    const next: Record<string, boolean> = { ...wanted };
    for (const key of keys) {
      if (saved.get(key) === checked) delete next[key];
      else next[key] = checked;
    }
    setWanted(next);
  };
  // Expanded once any section shows its concepts. Expand all opens every chapter and section; Collapse all closes them all.
  const expanded = runs.some((run) =>
    (run.chapter === null || !folds.has(chapterFold(subject, run.key))) && run.sections.some((s) => folds.has(sectionFold(subject, s.title))),
  );
  const toggleAll = (): void => {
    setFolds(chapterIds, expanded);
    setFolds(sectionIds, !expanded);
  };
  const groups = chapters.length > 0 ? "chapters and sections" : "sections";
  const all = sections.flatMap((s) => s.items);
  const studied = all.filter((c) => c.studied).length;
  return (
    <section className="settings-window-section" aria-labelledby="concepts-title">
      <header className="settings-window-section-head">
        <h3 id="concepts-title">Concepts</h3>
      </header>
      <div className="studied-box" ref={box}>
        <table className="plan-table grouped">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                <button type="button" className="plan-all-chev" aria-expanded={expanded} aria-label={expanded ? `Collapse all ${groups}` : `Expand all ${groups}`} title={expanded ? "Collapse all" : "Expand all"} onClick={toggleAll}>
                  <ChevronRight {...ICON} size={16} className="chev" />
                </button>
                {chapters.length > 0 ? "Chapter / Section / Concept" : "Section / Concept"}
              </th>
              <th scope="col" className="plan-col-depth">
                <ColumnName name="Depth" tip={DEPTH_TIP} />
              </th>
              <th scope="col" className="plan-col-tick">
                <ColumnName name="Studied before?" about="About: Studied before" tip={studiedTip()} />
              </th>
            </tr>
          </thead>
          {runs.map((run) =>
            run.chapter === null ? (
              run.sections.map((s) => <SectionRows key={s.title} subject={subject} section={s} tick={tick} />)
            ) : (
              <ChapterRows key={`chapter/${run.key}`} subject={subject} run={run} tick={tick} />
            ),
          )}
          <tfoot>
            <tr className="plan-all-row">
              <th scope="row" className="plan-name">
                All sections<span className="plan-count">({all.length})</span>
              </th>
              <td className="plan-depth" />
              <td className="plan-tick">
                <TickBox checked={studied === all.length} some={studied > 0} label="Studied before: every concept" onChange={(checked) => tick(all.map((c) => c.key), checked)} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {problem !== null && <p className="settings-problem">{problem}</p>}
    </section>
  );
}

interface RowsProps {
  subject: string;
  tick: Tick;
}

/** A chapter: a heading row with the number of its concepts, then its sections, set inside it. Its box sets the boxes of all its sections. */
function ChapterRows({ subject, run, tick }: RowsProps & { run: ChapterRun<StudiedSectionView> }) {
  const fold = chapterFold(subject, run.key);
  const [open, toggle] = useFold(fold, true);
  const name = run.again ? `${run.chapter} (continued)` : (run.chapter ?? "");
  const items = run.sections.flatMap((s) => s.items);
  const studied = items.filter((c) => c.studied).length;
  return (
    <>
      <tbody>
        <tr className="plan-chapter-row">
          <th scope="rowgroup" className="plan-name">
            <RowButton open={open} onToggle={toggle}>
              <span className="name">{name}</span>
              <span className="plan-count">({items.length})</span>
            </RowButton>
          </th>
          <td className="plan-depth" />
          <td className="plan-tick">
            <TickBox checked={studied === items.length} some={studied > 0} label={`Studied before: all of the chapter ${name}`} onChange={(checked) => tick(items.map((c) => c.key), checked)} />
          </td>
        </tr>
      </tbody>
      {open && (
        <FoldBody id={fold}>
          {run.sections.map((s) => (
            <SectionRows key={s.title} subject={subject} section={s} tick={tick} inChapter />
          ))}
        </FoldBody>
      )}
    </>
  );
}

/** A section: a sub-heading row with the number of its concepts, then, once opened, a row for each concept with its own box. */
function SectionRows({ subject, section: s, tick, inChapter = false }: RowsProps & { section: StudiedSectionView; inChapter?: boolean }) {
  const fold = sectionFold(subject, s.title);
  const [open, toggle] = useFold(fold);
  return (
    <tbody className={inChapter ? "in-chapter" : undefined}>
      <tr className="plan-section-row">
        <th scope="rowgroup" className="plan-name">
          <RowButton open={open} onToggle={toggle}>
            <span className="name">{s.title}</span>
            <span className="plan-count">({s.concepts})</span>
          </RowButton>
        </th>
        <td className="plan-depth" />
        <td className="plan-tick">
          <TickBox checked={s.studied} some={s.some} label={`Studied before: all of ${s.title}`} onChange={(checked) => tick(s.items.map((c) => c.key), checked)} />
        </td>
      </tr>
      {open && (
        <FoldBody id={fold}>
          {s.items.map((c) => (
            <tr key={c.key} className="plan-item-row">
              <th scope="row" className="plan-name">
                {c.idea === "" ? (
                  <span className="name">{c.title}</span>
                ) : (
                  <HoverNote note={c.idea} className="name">
                    {c.title}
                  </HoverNote>
                )}
              </th>
              <td className="plan-depth">{c.depth}</td>
              <td className="plan-tick">
                <TickBox checked={c.studied} label={`Studied before: ${c.title}`} onChange={(checked) => tick([c.key], checked)} />
              </td>
            </tr>
          ))}
        </FoldBody>
      )}
    </tbody>
  );
}

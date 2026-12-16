// "Studied before" in a course's settings after its yes (M27): the plan's yes page's table (PlanYes.tsx, plan-yes.css) with its one
// column of ticks (the user, 2026-12-15). A chapter is a heading row over its sections, a section a sub-heading row, and its concepts
// rows set inside it, each with a tick of its own. A section's box shows a dash when only some of its concepts are ticked; ticking it
// ticks them all and clears their own ticks. A chapter's box ticks every section of the chapter (the user, 2026-12-12), and the last
// row's box every section of the course. The course planner ticks the sections the user's own words show they have studied (an exam on
// only the last part of a course means the earlier parts were studied).
//
// A ticked concept counts as known, with no quiz: no lesson, Review asks about it later, and Practice starts its skill partway up. Its
// note is still written, ahead of the rest. Unticked, the start a tick made is taken back unless the user has worked on the concept.
//
// Chapters start open and sections closed, so the table first shows the rows the course is laid out in, one line each, and a section
// opens to its concepts. What is open is kept by stable keys (a chapter's key, a section's title), so a refresh never moves it.
import { ChevronRight } from "lucide-react";
import { setFolds, useFold, useOpenCount } from "../Fold.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { ColumnName, RowButton } from "../TableParts.tsx";
import { TickBox } from "../TickBox.tsx";
import { useWork, WorkError } from "../WorkButton.tsx";
import { ICON } from "../icons.tsx";
import { chapterRuns, type ChapterRun, type StudiedSectionView, type SubjectCourse } from "../../shared/courses.ts";
import "./plan-yes.css";

const STUDIED_TIP = "A ticked concept counts as known: no lesson, Review asks about it later, and Practice starts it partway up. Its note is still written.";

/** The keys of the folds: a chapter's records that it is collapsed (chapters start open), a section's that it is open (sections start closed). */
const chapterFold = (subject: string, key: string): string => `studied-before/${subject}/collapsed-chapter/${key}`;
const sectionFold = (subject: string, title: string): string => `studied-before/${subject}/open-section/${title}`;

/** What a tick does: runs one change at a time, so each is saved before the next is asked for, and keeps a failure to show under the table. */
type Tick = (change: () => Promise<void>) => void;

export function StudiedSections({ course }: { course: SubjectCourse }) {
  const sections = course.studiedSections;
  const subject = course.code;
  const work = useWork(`studied-before/${subject}`);
  const runs = chapterRuns(sections);
  const chapters = runs.filter((r) => r.chapter !== null);
  const chapterIds = chapters.map((r) => chapterFold(subject, r.key));
  const sectionIds = sections.map((s) => sectionFold(subject, s.title));
  const collapsedChapters = useOpenCount(chapterIds);
  const openSections = useOpenCount(sectionIds);
  if (sections.length === 0) return null;
  const tick: Tick = (change) => void work.run(change);
  // Expanded once any section shows its concepts. Expand all opens every chapter and section; Collapse all closes them all.
  const expanded = openSections > 0 && collapsedChapters < chapterIds.length;
  const toggleAll = (): void => {
    setFolds(chapterIds, expanded);
    setFolds(sectionIds, !expanded);
  };
  const groups = chapters.length > 0 ? "chapters and sections" : "sections";
  const all = sections.flatMap((s) => s.items);
  const studied = all.filter((c) => c.studied).length;
  const tickAll = async (checked: boolean): Promise<void> => {
    for (const s of sections) await window.otto.setStudiedBefore(subject, s.title, checked);
  };
  return (
    <section className="settings-window-section" aria-labelledby="studied-title">
      <header className="settings-window-section-head">
        <h3 id="studied-title">Studied before</h3>
      </header>
      <div className="studied-box">
        <table className="plan-table grouped">
          <thead>
            <tr>
              <th scope="col" className="plan-col-name">
                <button type="button" className="plan-all-chev" aria-expanded={expanded} aria-label={expanded ? `Collapse all ${groups}` : `Expand all ${groups}`} title={expanded ? "Collapse all" : "Expand all"} onClick={toggleAll}>
                  <ChevronRight {...ICON} size={16} className="chev" />
                </button>
                {chapters.length > 0 ? "Chapter / Section / Concept" : "Section / Concept"}
              </th>
              <th scope="col" className="plan-col-tick">
                <ColumnName name="Studied before?" about="About: Studied before" tip={STUDIED_TIP} />
              </th>
            </tr>
          </thead>
          {runs.map((run) =>
            run.chapter === null ? (
              run.sections.map((s) => <SectionRows key={s.title} subject={subject} section={s} busy={work.working} tick={tick} />)
            ) : (
              <ChapterRows key={`chapter/${run.key}`} subject={subject} run={run} busy={work.working} tick={tick} />
            ),
          )}
          <tfoot>
            <tr className="plan-all-row">
              <th scope="row" className="plan-name">
                All sections<span className="plan-count">({all.length})</span>
              </th>
              <td className="plan-tick">
                <TickBox checked={studied === all.length} some={studied > 0} disabled={work.working} label="Studied before: every concept" onChange={(checked) => tick(() => tickAll(checked))} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {work.error !== null && <WorkError>{work.error}</WorkError>}
    </section>
  );
}

interface RowsProps {
  subject: string;
  busy: boolean;
  tick: Tick;
}

/** A chapter: a heading row with the number of its concepts, then its sections, set inside it. Its box sets the boxes of all its sections. */
function ChapterRows({ subject, run, busy, tick }: RowsProps & { run: ChapterRun<StudiedSectionView> }) {
  const [collapsed, toggle] = useFold(chapterFold(subject, run.key));
  const name = run.again ? `${run.chapter} (continued)` : (run.chapter ?? "");
  const items = run.sections.flatMap((s) => s.items);
  const studied = items.filter((c) => c.studied).length;
  const tickAll = async (checked: boolean): Promise<void> => {
    for (const s of run.sections) await window.otto.setStudiedBefore(subject, s.title, checked);
  };
  return (
    <>
      <tbody>
        <tr className="plan-chapter-row">
          <th scope="rowgroup" className="plan-name">
            <RowButton open={!collapsed} onToggle={toggle}>
              <span className="name">{name}</span>
              <span className="plan-count">({items.length})</span>
            </RowButton>
          </th>
          <td className="plan-tick">
            <TickBox checked={studied === items.length} some={studied > 0} disabled={busy} label={`Studied before: all of the chapter ${name}`} onChange={(checked) => tick(() => tickAll(checked))} />
          </td>
        </tr>
      </tbody>
      {!collapsed && run.sections.map((s) => <SectionRows key={s.title} subject={subject} section={s} busy={busy} tick={tick} inChapter />)}
    </>
  );
}

/** A section: a sub-heading row with the number of its concepts, then, once opened, a row for each concept with its own box. */
function SectionRows({ subject, section: s, busy, tick, inChapter = false }: RowsProps & { section: StudiedSectionView; inChapter?: boolean }) {
  const [open, toggle] = useFold(sectionFold(subject, s.title));
  return (
    <tbody className={inChapter ? "in-chapter" : undefined}>
      <tr className="plan-section-row">
        <th scope="rowgroup" className="plan-name">
          <RowButton open={open} onToggle={toggle}>
            <span className="name">{s.title}</span>
            <span className="plan-count">({s.concepts})</span>
          </RowButton>
        </th>
        <td className="plan-tick">
          <TickBox checked={s.studied} some={s.some} disabled={busy} label={`Studied before: all of ${s.title}`} onChange={(checked) => tick(() => window.otto.setStudiedBefore(subject, s.title, checked))} />
        </td>
      </tr>
      {open &&
        s.items.map((c) => (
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
            <td className="plan-tick">
              <TickBox checked={c.studied} disabled={busy} label={`Studied before: ${c.title}`} onChange={(checked) => tick(() => window.otto.setConceptStudiedBefore(subject, c.key, checked))} />
            </td>
          </tr>
        ))}
    </tbody>
  );
}

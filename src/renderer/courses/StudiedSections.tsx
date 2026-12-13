// "Studied before" in a course's settings after its yes (M27): one tick per section. The course planner ticks the sections the
// user's own words show they have studied (an exam on only the last part of a course means the earlier parts were studied), the
// user may tick single concepts on the plan's yes page, and they change a whole section here. A section's box shows a dash when
// only some of its concepts are ticked; ticking it ticks them all. A ticked concept counts as known, with no quiz: no lesson,
// Review asks about it later, and Practice starts its skill on its middle rung. Its note is still written, ahead of the rest.
// A chapter stands over its sections with a box of its own, which ticks every section of the chapter (the user, 2026-12-12).
import { chapterRuns, type ChapterRun, type StudiedSectionView, type SubjectCourse } from "../../shared/courses.ts";
import { HelpTip } from "../HelpTip.tsx";
import { TickBox } from "../TickBox.tsx";
import { useWork, WorkError } from "../WorkButton.tsx";

export function StudiedSections({ course }: { course: SubjectCourse }) {
  const sections = course.studiedSections;
  if (sections.length === 0) return null;
  return (
    <section className="settings-window-section" aria-labelledby="studied-title">
      <header className="settings-window-section-head studied-head">
        <h3 id="studied-title">Studied before</h3>
        <HelpTip label="About: Studied before" tip="A ticked section counts as known: no lessons, Review asks about it later, and Practice starts it partway up." />
      </header>
      <ul className="studied-list">
        {chapterRuns(sections).map((run) =>
          run.chapter === null ? run.sections.map((s) => <StudiedRow key={`section/${s.title}`} subject={course.code} section={s} />) : <StudiedChapter key={`chapter/${run.key}`} subject={course.code} run={run} />,
        )}
      </ul>
    </section>
  );
}

/** A chapter's row and, one step inside it, its sections. Its box is ticked when every section is, and shows a dash when some are. */
function StudiedChapter({ subject, run }: { subject: string; run: ChapterRun<StudiedSectionView> }) {
  const work = useWork(`studied-before-chapter/${subject}/${run.key}`);
  const name = run.again ? `${run.chapter} (continued)` : (run.chapter ?? "");
  const all = run.sections.every((s) => s.studied);
  const some = !all && run.sections.some((s) => s.studied || s.some);
  const concepts = run.sections.reduce((sum, s) => sum + s.concepts, 0);
  // One section after another, so each tick is saved before the next is asked for.
  const tickAll = async (checked: boolean): Promise<void> => {
    for (const s of run.sections) await window.otto.setStudiedBefore(subject, s.title, checked);
  };
  return (
    <li className="studied-chapter">
      <div className="studied-row studied-chapter-row">
        <label className="addition-tick">
          <TickBox checked={all} some={some} disabled={work.working} label={`Studied before: all of the chapter ${name}`} onChange={(checked) => void work.run(() => tickAll(checked))} />
          <span className="studied-chapter-name">{name}</span>
          <span className="studied-count">({concepts})</span>
        </label>
        {work.error !== null && <WorkError>{work.error}</WorkError>}
      </div>
      <ul className="studied-list studied-inside">
        {run.sections.map((s) => (
          <StudiedRow key={s.title} subject={subject} section={s} />
        ))}
      </ul>
    </li>
  );
}

function StudiedRow({ subject, section: s }: { subject: string; section: StudiedSectionView }) {
  const work = useWork(`studied-before/${subject}/${s.title}`);
  return (
    <li className="studied-row">
      <label className="addition-tick">
        <TickBox checked={s.studied} some={s.some} disabled={work.working} label={`Studied before: ${s.title}`} onChange={(checked) => void work.run(() => window.otto.setStudiedBefore(subject, s.title, checked))} />
        <span className="studied-title">{s.title}</span>
        <span className="studied-count">({s.concepts})</span>
      </label>
      {work.error !== null && <WorkError>{work.error}</WorkError>}
    </li>
  );
}

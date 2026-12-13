// What a goal covers in one subject it serves (PD-41): "All of it" (the default), or "Only part of it" with the course plan's sections and
// concepts as tick boxes. A section ticked whole stays whole, so a concept a later refine adds to it joins the goal; a concept unticked
// inside it stays unticked. "Describe it" fills the ticks from the user's words or a topic sheet: the answer is held as a proposal, and
// nothing is saved until the user has checked the ticks, changed what is wrong and pressed "Use these ticks".
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { chapterRuns } from "../../shared/courses.ts";
import { ALL_OF_IT, NOTHING_TICKED, chapterState, coveredKeysOf, isCovered, sectionState, tickChapter, tickConcept, tickSection, type ScopeCourse, type ScopeSection, type SubjectScope } from "../../shared/goal-scope.ts";
import type { DescribeScopeRequest, DescribeScopeResult, SubjectView } from "../../shared/goals.ts";
import type { MaterialFile } from "../../shared/materials.ts";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import "./goals.css";

export type DescribeScope = (request: DescribeScopeRequest) => Promise<DescribeScopeResult>;

interface Props {
  /** Makes this group's ids unique on the page. */
  idBase: string;
  subject: SubjectView;
  /** The subject's course plan; undefined while it has no approved plan, and then the goal can only cover all of the subject. */
  course: ScopeCourse | undefined;
  value: SubjectScope;
  /** An Exam asks "All of it, or only part?" up front (PD-40); the other kinds say it more quietly. */
  asked: boolean;
  onChange: (scope: SubjectScope) => void;
  describe: DescribeScope;
}

/** What Describe it came back with, held until the user uses it or throws it away. */
interface Proposal {
  scope: SubjectScope;
  summary: string;
  notInCourse: string[];
}

export function GoalScope({ idBase, subject, course, value, asked, onChange, describe }: Props) {
  // What Describe it came back with is the user's until they use it or throw it away, so the app keeps it, by the goal and subject (lasting.ts).
  const [proposal, setProposal] = useLasting<Proposal | null>(`${idBase}/proposal`, null);
  const sections = course?.sections ?? [];
  const shown = proposal?.scope ?? value;
  const edit = (next: SubjectScope): void => (proposal === null ? onChange(next) : setProposal({ ...proposal, scope: next }));
  const total = sections.reduce((n, s) => n + s.concepts.length, 0);
  const covered = coveredKeysOf(sections, shown).size;
  return (
    <fieldset className="goal-scope">
      <legend>{asked ? `${subject.name}: all of it, or only part?` : `What does it cover in ${subject.name}?`}</legend>
      <div className="goal-scope-choice">
        <label className="goal-tick">
          <input type="radio" name={`${idBase}-scope`} checked={shown.kind === "all"} disabled={proposal !== null} onChange={() => onChange(ALL_OF_IT)} />
          <span>All of it</span>
        </label>
        <label className="goal-tick">
          <input type="radio" name={`${idBase}-scope`} checked={shown.kind === "part"} disabled={course === undefined || proposal !== null} onChange={() => onChange(NOTHING_TICKED)} />
          <span>Only part of it</span>
        </label>
      </div>
      {course === undefined && <p className="muted goal-hint">{subject.name} has no approved course plan yet, so there is nothing to tick. The goal covers all of it until it has.</p>}
      {shown.kind === "part" && course !== undefined && (
        <>
          {proposal === null && <MissingSections titles={value.missing ?? []} />}
          {proposal !== null && <ProposalNote proposal={proposal} onUse={() => (onChange(proposal.scope), setProposal(null))} onThrowAway={() => setProposal(null)} />}
          <p className="muted goal-hint scope-count" role="status">
            {total === 0 ? "The plan has no concepts yet." : covered === 0 ? "Nothing is ticked, so this goal covers none of it yet." : `${covered} of ${total} concepts covered.`}
          </p>
          <ScopeTree idBase={idBase} sections={sections} scope={shown} onChange={edit} />
          <DescribeIt idBase={idBase} subject={subject} describe={describe} busyHold={proposal !== null} onProposal={setProposal} />
        </>
      )}
    </fieldset>
  );
}

/**
 * Says which sections ticked whole the course plan no longer has (a refine renamed or removed them). Their concepts still in the plan
 * stay ticked one by one, so nothing is lost; the next change to the ticks saves the scope as it now reads and the note goes.
 */
function MissingSections({ titles }: { titles: readonly string[] }) {
  if (titles.length === 0) return null;
  const named = titles.map((t) => `"${t}"`).join(", ");
  return (
    <p className="scope-missing" role="status">
      {titles.length === 1 ? `The course plan no longer has the section ${named}, which this goal had ticked whole.` : `The course plan no longer has the sections ${named}, which this goal had ticked whole.`} Their concepts that are still in the plan stay
      ticked one by one below. Check the ticks: if a section was renamed, tick it whole under its new name, so concepts added to it later join this goal.
    </p>
  );
}

/** What Describe it found, above the ticks it filled: the user checks them before they are used. */
function ProposalNote({ proposal, onUse, onThrowAway }: { proposal: Proposal; onUse: () => void; onThrowAway: () => void }) {
  return (
    <div className="scope-proposal" role="group" aria-label="What Describe it ticked">
      <p>
        <b>Describe it ticked the boxes below.</b> {proposal.summary}
      </p>
      {proposal.notInCourse.length > 0 && <p className="muted">Not in this course&apos;s plan: {proposal.notInCourse.join("; ")}.</p>}
      <div className="scope-proposal-actions button-row">
        <button type="button" className="primary" onClick={onUse}>
          Use these ticks
        </button>
        <button type="button" className="quiet" onClick={onThrowAway}>
          Throw them away
        </button>
      </div>
    </div>
  );
}

/**
 * The sections and their concepts as tick boxes. A section is a box that is full when every concept is covered and a dash when some are.
 * A chapter stands over its sections with a box of its own, which ticks each of them; a section outside a chapter stands beside the chapters.
 */
function ScopeTree({ idBase, sections, scope, onChange }: { idBase: string; sections: readonly ScopeSection[]; scope: SubjectScope; onChange: (scope: SubjectScope) => void }) {
  // A section with some of its concepts covered starts open, so the ticks can be seen; the user opens and closes the others.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(sections.filter((s) => sectionState(scope, s) === "some").map((s) => s.title)));
  const toggleOpen = (title: string): void => setOpen((o) => new Set(o.has(title) ? [...o].filter((t) => t !== title) : [...o, title]));
  const covered = (s: ScopeSection): number => s.concepts.filter((c) => isCovered(scope, s.title, c.key)).length;
  const withChapters = sections.map((s) => ({ ...s, chapter: s.chapter ?? null }));
  return (
    <ul className="scope-tree" aria-label={withChapters.some((s) => s.chapter !== null) ? "Chapters, sections and concepts" : "Sections and concepts"}>
      {chapterRuns(withChapters).map((run) => {
        if (run.chapter === null) return run.sections.map((s) => <ScopeSectionRows key={`section/${s.title}`} idBase={idBase} index={sections.findIndex((x) => x.title === s.title)} sections={sections} section={s} scope={scope} open={open.has(s.title)} onOpen={toggleOpen} onChange={onChange} />);
        const name = run.again ? `${run.chapter} (continued)` : run.chapter;
        return (
          <li key={`chapter/${run.key}`} className="scope-chapter">
            <div className="scope-chapter-row">
              <SectionBox id={`${idBase}-ch-${run.key}`} title={name} state={chapterState(scope, run.sections)} chapter onChange={(on) => onChange(tickChapter(sections, scope, run.sections, on))} />
              <span className="muted scope-section-count">
                {run.sections.reduce((sum, s) => sum + covered(s), 0)} of {run.sections.reduce((sum, s) => sum + s.concepts.length, 0)}
              </span>
            </div>
            <ul className="scope-chapter-sections">
              {run.sections.map((s) => (
                <ScopeSectionRows key={s.title} idBase={idBase} index={sections.findIndex((x) => x.title === s.title)} sections={sections} section={s} scope={scope} open={open.has(s.title)} onOpen={toggleOpen} onChange={onChange} />
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

/** One section's row, and its concepts when it is open. `index`: the section's place in the plan, for its boxes' ids. */
function ScopeSectionRows({ idBase, index: i, sections, section: s, scope, open: isOpen, onOpen, onChange }: { idBase: string; index: number; sections: readonly ScopeSection[]; section: ScopeSection; scope: SubjectScope; open: boolean; onOpen: (title: string) => void; onChange: (scope: SubjectScope) => void }) {
  const state = sectionState(scope, s);
  return (
    <li className="scope-section">
      <div className="scope-section-row">
        <button type="button" className="scope-open" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} the concepts of ${s.title}`} onClick={() => onOpen(s.title)}>
          {isOpen ? <ChevronDown {...ICON} size={16} /> : <ChevronRight {...ICON} size={16} />}
        </button>
        <SectionBox id={`${idBase}-s${i}`} title={s.title} state={state} onChange={(on) => onChange(tickSection(sections, scope, s.title, on))} />
        <span className="muted scope-section-count">{s.concepts.filter((c) => isCovered(scope, s.title, c.key)).length} of {s.concepts.length}</span>
      </div>
      {isOpen && (
        <ul className="scope-concepts">
          {s.concepts.map((c, j) => (
            <li key={c.key}>
              <label className="goal-tick">
                <input type="checkbox" id={`${idBase}-s${i}-c${j}`} checked={isCovered(scope, s.title, c.key)} onChange={(e) => onChange(tickConcept(sections, scope, s.title, c.key, e.target.checked))} />
                <span>{c.title}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** A section's or a chapter's tick box: full, empty, or a dash when only some of its concepts are covered. */
function SectionBox({ id, title, state, chapter = false, onChange }: { id: string; title: string; state: "all" | "some" | "none"; chapter?: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current !== null) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <label className={`goal-tick scope-section-tick${chapter ? " scope-chapter-tick" : ""}`}>
      <input ref={ref} type="checkbox" id={id} checked={state === "all"} aria-checked={state === "some" ? "mixed" : state === "all"} onChange={(e) => onChange(e.target.checked)} />
      <span>{title}</span>
    </label>
  );
}

/** A course's files a topic sheet can be picked from: those the app has read and uses, the ones that hold course facts first. */
function useSheets(subject: string, open: boolean): { id: string; name: string }[] {
  const [sheets, setSheets] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    const load = (): void =>
      void window.otto.getMaterials(subject).then((view) => {
        if (!current) return;
        const usable = (view?.files ?? []).filter((f) => !f.unread && f.replacedBy === null && f.copyOf === null && (f.uses.length > 0 || f.sortedBy === null));
        const facts = (f: MaterialFile): number => (f.uses.includes("facts") ? 0 : 1);
        setSheets([...usable].sort((a, b) => facts(a) - facts(b)).map((f) => ({ id: f.id, name: f.name })));
      });
    load();
    const stop = window.otto.onMaterialsChanged(load);
    return () => {
      current = false;
      stop();
    };
  }, [subject, open]);
  return sheets;
}

/** "Describe it": type what the test covers, or pick the topic sheet from the course's files, and one call ticks the plan for the user to check. */
function DescribeIt({ idBase, subject, describe, busyHold, onProposal }: { idBase: string; subject: SubjectView; describe: DescribeScope; busyHold: boolean; onProposal: (p: Proposal) => void }) {
  // The words and the file are the user's until they are sent, and the call goes on when the user leaves the page: the app keeps them,
  // by the goal and subject.
  const [open, setOpen] = useLasting(`${idBase}/describe/open`, false);
  const [text, setText] = useLasting(`${idBase}/describe/text`, "");
  const [sheet, setSheet] = useLasting<string>(`${idBase}/describe/sheet`, "");
  const [busy, setBusy] = useLasting(`${idBase}/describe/busy`, false);
  const [problem, setProblem] = useUntilSeen<string | null>(`${idBase}/describe/problem`, null);
  const sheets = useSheets(subject.code, open);
  // A file that left the course since it was picked is no pick.
  const picked = sheets.some((s) => s.id === sheet) ? sheet : "";

  if (!open) {
    return (
      <button type="button" className="quiet small scope-describe-open" onClick={() => setOpen(true)} disabled={busyHold}>
        Describe it
      </button>
    );
  }

  async function run(): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      const result = await describe({ subject: subject.code, text, sourceId: picked === "" ? null : picked });
      if (!result.ok) return setProblem(result.reason);
      onProposal({ scope: result.scope, summary: result.summary, notInCourse: result.notInCourse });
      setOpen(false);
      setText("");
      setSheet("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="scope-describe" role="group" aria-label={`Describe what the test covers in ${subject.name}`}>
      <label htmlFor={`${idBase}-describe`}>What does the test cover?</label>
      <textarea id={`${idBase}-describe`} rows={3} value={text} disabled={busy} placeholder="For example: chapters 9 to 14, no irregular verbs" onChange={(e) => setText(e.target.value)} />
      {sheets.length > 0 && (
        <div className="scope-describe-file">
          <span className="with-tip">
            <label htmlFor={`${idBase}-sheet`}>Topic sheet</label>
            <HelpTip label="About: the topic sheet" tip="The file your teacher handed out that says what the test covers. Pick it from this course's files; a new file is given in the course's Materials. One call reads your words and the file against the plan, and nothing is saved until you have checked the ticks." />
          </span>
          <select id={`${idBase}-sheet`} value={picked} disabled={busy} onChange={(e) => setSheet(e.target.value)}>
            <option value="">None</option>
            {sheets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="scope-describe-actions button-row">
        <WorkButton className="primary" working={busy} workingLabel="Reading it against the plan…" tick={false} disabled={text.trim() === "" && picked === ""} onClick={() => void run()}>
          Describe it
        </WorkButton>
        <button type="button" className="quiet" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {problem !== null && <WorkError onRetry={() => void run()}>{problem}</WorkError>}
    </div>
  );
}

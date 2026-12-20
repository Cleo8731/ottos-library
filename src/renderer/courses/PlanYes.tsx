// The plan's yes page (M28.1, M27): one subject's sections and concepts, for the user's yes. The user may change a concept's depth,
// tick what they studied before, or drop what they do not want, then say yes; after the yes every concept joins the Library at
// once and the first notes are written. The same page serves the plan for pages added later (`part` "more").
//
// The page is a row of tabs, one box under it that holds the chosen tab and is as long as its content (TabsBox.tsx), and under the
// box the buttons (docs/design-rules.md, section 0). The page stands still and the chosen tab scrolls inside the box, so what the user
// needs at every row stays in view: the tabs over the box, the table's head and the section the user is in at the box's top, and the
// buttons under the box. The tabs are the parts of the
// plan, each of the same rank: the proposal (the plan's table), what an imported course adds to it (recommended additions, notes to
// split, unsure passages), the app's repairs, the references, the course's Practice (whether it is practised and how; a course's
// own plan only) and Refine. A tab keeps its place while another is shown. What the latest refine did is passing news: a coloured
// banner over the tabs that the user can put away.
//
// The proposal is a table with a line between every row and every column. A section is a sub-heading row; its concepts are rows set
// inside it. Where the plan groups sections into chapters, a chapter is a heading row over its sections, which are set inside it; a
// section outside a chapter stands beside the chapters. The table's last row sets "Studied before?" for every concept. Each column says what it holds once, in its head, with a
// "?" where the values need explaining. A concept's row holds
// nothing more to open: its one-line description shows while the pointer rests on its name. A row's state is a small tag after
// its name (new, changed, repaired by the app, already in the Library, dropped). A collapsed section or chapter takes the tag of
// what it hides, as its tick box shows a dash for boxes that differ.
//
// Which sections and chapters are collapsed is kept by stable keys (a section's title, a chapter's), so the live refreshes of the
// plan never move them.
import { ChevronRight, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { setFolds, useFold, useOpenCount } from "../Fold.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { useLasting } from "../lasting.ts";
import { ColumnName, RowButton, RowState, type RowTone } from "../TableParts.tsx";
import { TabsBox, type TabSpec } from "../TabsBox.tsx";
import { TickBox } from "../TickBox.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { ICON } from "../icons.tsx";
import { DEPTHS, LESSON_MINUTES, chapterRuns, lessonPace, type AdditionView, type AtYesView, type LibraryChange, type ChapterRun, type ConceptMark, type ConceptView, type Depth, type GoalDate, type PlanPart, type PlanPartView, type SectionView, type SplitView, type UnsureView } from "../../shared/courses.ts";
import { formatDay } from "../goals/format-day.ts";
import { PracticeChoice } from "../practice/PracticeChoice.tsx";
import { useSubjectPractice } from "../practice/usePractice.ts";
import { RefineArea } from "./RefineArea.tsx";
import { DEPTH_TIP } from "./depth-tip.tsx";
import "./plan-yes.css";

interface Props {
  subject: string;
  plan: PlanPartView;
  /** Which plan of the subject this page is about. */
  part?: PlanPart;
  /** How many notes the app keeps written ahead of the user; null for a course learned in class, whose notes are all written at once. */
  keepAhead: number | null;
  /** The nearest dated goal ticked for the course, for the pace line beside the yes button; null when there is none. */
  goalDate?: GoalDate | null;
}

/** The key under which the app keeps one thing of this plan's page for as long as it runs: the tab shown, a collapsed section, a banner put away. */
function pageKey(subject: string, part: PlanPart, kind: "tab" | "collapsed" | "collapsed-chapter" | "summary-seen", key = ""): string {
  return `plan/${subject}/${part}/${kind}/${key}`;
}

// ---- A row's state, said in a tag after its name ----------------------------------------------------

type State = "new" | "changed" | "repaired" | "library" | "unwritten" | "dropped" | "unsplit";

/** Each state's words, and what it asks of the user (the colour of its tag). */
const STATES: Record<State, { label: string; tone: RowTone }> = {
  new: { label: "New", tone: "new" },
  changed: { label: "Changed", tone: "changed" },
  repaired: { label: "Repaired", tone: "due" },
  library: { label: "In your Library", tone: "wait" },
  unwritten: { label: "In your Library · Not written yet", tone: "wait" },
  unsplit: { label: "Split declined", tone: "wait" },
  dropped: { label: "Dropped", tone: "bad" },
};

/**
 * A row's state. A dropped row is shown as dropped whatever else is true of it. A row the app repaired is shown as repaired
 * whatever the refine did to it: it is the one to look at first.
 */
function stateOf(row: { mark: ConceptMark | null; fixed: boolean; existingNote?: string | null; dropped?: boolean; kept?: boolean; unwritten?: boolean; split?: { ticked: boolean } | null }): State | null {
  if (row.dropped === true) return "dropped";
  // A split the user unticked keeps the concept as a reuse of the older note.
  if (row.kept === false || row.split?.ticked === false) return "unsplit";
  if (row.fixed) return "repaired";
  if (row.unwritten) return "unwritten";
  if (row.mark !== null) return row.mark;
  return (row.existingNote ?? null) !== null ? "library" : null;
}

/**
 * The state of a group of concepts: a section, or a chapter. What is true of the group itself always shows: dropped when it keeps
 * no concept, new when every concept it keeps is new. What is true of only some of its concepts shows on their rows, so the group
 * carries it only while it is collapsed and they are out of view: repaired when the app repaired one, changed when the latest
 * refine added or changed one.
 */
function groupState(concepts: readonly ConceptView[], collapsed: boolean): State | null {
  const kept = concepts.filter((c) => c.kept);
  if (kept.length === 0) return concepts.every((c) => c.dropped) ? "dropped" : "unsplit";
  if (kept.every((c) => c.mark === "new")) return "new";
  if (!collapsed) return null;
  if (kept.some((c) => c.fixed)) return "repaired";
  return kept.some((c) => c.mark !== null) ? "changed" : null;
}

/** The tag after a row's name; nothing for a row with no state. */
function StateTag({ state }: { state: State | null }) {
  return state === null ? null : <RowState tone={STATES[state].tone}>{STATES[state].label}</RowState>;
}

/** A dropped row's own class: its name is quieter (plan-yes.css). */
const droppedClass = (state: State | null): string => (state === "dropped" ? " is-dropped" : "");

// ---- The page -------------------------------------------------------------------------------------

type TabId = "proposal" | "additions" | "splits" | "unsure" | "repairs" | "references" | "practice" | "refine";

export function PlanYes({ subject, plan, part = "course", keepAhead, goalDate = null }: Props) {
  const approve = useWork(`approve/${subject}/${part}/${plan.refined?.summary ?? ""}`);
  const planAgain = useWork(`plan-again/${subject}/${part}`);
  const concepts = plan.sections.flatMap((s) => s.concepts);
  const { concepts: kept, lessons, newNotes, deeper } = plan.counts ?? { concepts: 0, lessons: 0, newNotes: 0, deeper: 0 };
  const held = (plan.libraryChange?.matches.length ?? 0) > 0;
  const refining = plan.refine.stage === "refining";
  // Practice is made of the concepts at Apply depth, and is planned after the yes unless the user switches it off here.
  const practice = useSubjectPractice(subject);
  const applies = concepts.some((c) => c.kept && c.depth === "Apply") || plan.additions.some((a) => a.ticked && a.depth === "Apply");
  const practised = part === "course" && practice !== null && practice.settings.on && applies;
  // The first time the plan is shown, the app chooses how the course is practised: the Practice tab shows the ways it ticked and the
  // sites it added, as settings the user can change (practice/suggest.ts). The main process makes the call once.
  useEffect(() => {
    if (part === "course") void window.otto.suggestPracticeSetup(subject);
  }, [subject, part]);

  // The tabs are the parts of the plan; one that would hold no row is not drawn.
  const tabs: TabSpec<TabId>[] = [
    { id: "proposal", label: "Proposal", body: <ConceptTable subject={subject} part={part} sections={plan.sections} /> },
    ...(plan.additions.length > 0 ? [{ id: "additions" as const, label: "Additions", count: plan.additions.length, body: <AdditionTable subject={subject} part={part} additions={plan.additions} /> }] : []),
    ...(plan.splits.length > 0 ? [{ id: "splits" as const, label: "Splits", count: plan.splits.length, body: <SplitTable subject={subject} part={part} splits={plan.splits} /> }] : []),
    ...(plan.unsure.length > 0 ? [{ id: "unsure" as const, label: "Unsure passages", count: plan.unsure.length, body: <UnsureTable subject={subject} part={part} passages={plan.unsure} /> }] : []),
    ...(plan.repairs !== null
      ? [
          {
            id: "repairs" as const,
            label: "Repairs",
            count: plan.repairs.length,
            body: (
              <ul className="plan-list">
                {plan.repairs.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            ),
          },
        ]
      : []),
    ...(plan.references.length > 0 ? [{ id: "references" as const, label: "References", count: plan.references.length, body: <ReferenceTable references={plan.references} /> }] : []),
    ...(part === "course" && practice !== null
      ? [
          {
            id: "practice" as const,
            label: "Practice",
            mark: !practice.settings.on ? <span className="plan-tab-note">off</span> : practice.settings.suggesting ? <span className="spinner" role="img" aria-label="at work" /> : undefined,
            body: <PracticeChoice subject={subject} practice={practice} applies={applies} />,
          },
        ]
      : []),
    {
      id: "refine",
      label: "Refine",
      mark: refining ? <span className="spinner" role="img" aria-label="at work" /> : plan.refine.stage === "failed" ? <span className="plan-tab-failed">failed</span> : undefined,
      body: <RefineArea subject={subject} part={part} refine={plan.refine} tab />,
      // Refine is not held to the design rules' check yet: its form is an older part.
      rules: false,
    },
  ];
  // The tab shown is the app's to keep, so the page is as the user left it when they come back to it.
  const [chosen, setChosen] = useLasting<TabId>(pageKey(subject, part, "tab"), "proposal");
  const shown = tabs.some((t) => t.id === chosen) ? chosen : "proposal";


  return (
    <div className="plan">
      {plan.libraryChange && <LibraryChanged subject={subject} part={part} change={plan.libraryChange} refining={refining} />}
      {plan.refined !== null && <RefineSummary subject={subject} part={part} refined={plan.refined} />}
      <TabsBox tabs={tabs} shown={shown} onShow={setChosen} label="Parts of the plan" place={`plan/${subject}/${part}`} />
      <div className="plan-end bottom-bar" data-design-rules>
        <footer className="plan-foot action-row">
          <div className="plan-facts row-start">
            <p className="plan-at-yes">New notes ({newNotes}) · Already in your Library ({kept - newNotes})</p>
            <p className="plan-at-yes">Lessons ({lessons}){deeper > 0 && ` · Including Deeper (${deeper})`}</p>
            {goalDate !== null && lessons > 0 && <Pace lessons={lessons} goal={goalDate} />}
            {plan.atYes !== null && kept > 0 && <p className="plan-at-yes">Notes to write on confirmation ({plan.atYes.total})</p>}
          </div>
          <WorkButton className="quiet" working={planAgain.working} workingLabel="Planning again…" tick={false} disabled={refining || approve.working} onClick={() => void planAgain.run(() => window.otto.planAgain(subject, part))}>
            Plan again
          </WorkButton>
          <WorkButton
            className="primary"
            working={approve.working || refining}
            workingLabel={refining ? "Refining…" : part === "more" ? "Adding the concepts…" : "Starting the course…"}
            tick={false}
            disabled={kept === 0 || held || planAgain.working}
            onClick={() => void approve.run(() => window.otto.approvePlan(subject, part))}
          >
            {kept === 0 ? "Nothing to add" : part === "more" ? `Yes, add concepts (${kept})` : `Yes, start this course (${kept})`}
          </WorkButton>
          {kept > 0 && <HelpTip place="above-end" label="What happens after you confirm" tip={afterYes(keepAhead === null, plan.atYes, practised)} />}
        </footer>
        {approve.error !== null && !refining && <WorkError>{approve.error}</WorkError>}
        {planAgain.error !== null && <WorkError onRetry={() => void planAgain.run(() => window.otto.planAgain(subject, part))}>{planAgain.error}</WorkError>}
      </div>
    </div>
  );
}

/**
 * The pace the course's nearest goal asks for, at the start of the yes button's row: how many lessons stand before the goal's day and
 * how many a day (or a week) that is. It is a fact the yes turns on, so it stays in view with the button, and it follows the boxes
 * the user ticks. The plan is never cut to fit a date (the user, 2026-12-12): the user reads the pace and drops what they choose.
 */
function Pace({ lessons, goal }: { lessons: number; goal: GoalDate }) {
  const pace = lessonPace(lessons, goal.days);
  const minutes = pace.count * LESSON_MINUTES;
  // Under an hour and a half in minutes; past that in hours, to the nearest half.
  const time = minutes < 90 ? `${minutes} minutes` : `${Math.round(minutes / 30) / 2} hours`;
  return (
    <p className="plan-pace">
      Before {formatDay(goal.dueDate)} · {pace.count} a {pace.per}, about {time}
      <HelpTip
        place="above-start"
        label="About: the pace"
        tip={`The goal "${goal.name}" is on ${formatDay(goal.dueDate)}, ${goal.days === 1 ? "1 day" : `${goal.days} days`} from today. A lesson is counted at about ${LESSON_MINUTES} minutes.`}
      />
    </p>
  );
}

/** The count includes work in another course if it provides a note needed now. */
function afterYes(inClass: boolean, atYes: AtYesView | null, practised: boolean): string {
  const writing = !atYes?.total
    ? "No extra notes need writing now."
    : inClass
      ? "The remaining notes are written now for your class."
      : atYes.studied > 0
        ? `Notes for concepts marked Studied before (${atYes.studied}) are written now for Review. This includes any notes they build on and the notes your next lessons need.`
        : "The notes your next lessons need are written now, including any they build on in other courses.";
  const later = inClass ? "" : " Other unwritten notes are written as you reach them in Learn.";
  const practice = practised ? " You’ll also get a Practice plan to confirm." : "";
  return `The course includes every concept you keep. ${writing}${later}${practice}`;
}

function LibraryChanged({ subject, part, change, refining }: { subject: string; part: PlanPart; change: LibraryChange; refining: boolean }) {
  const compare = useWork(`compare-plan/${subject}/${part}`);
  const held = change.matches.length > 0;
  return (
    <aside className="plan-banner" role="status" aria-label="Library changed" data-design-rules>
      <div className="plan-banner-words">
        {held ? (
          <>
            <p className="plan-banner-name">The Library changed. Please compare again before you confirm.</p>
            <div className="plan-matches">
              {change.matches.map((m) => (
                <p key={`${m.key}/${m.id}`}>{m.concept} looks like {m.note} in {m.course}.</p>
              ))}
            </div>
          </>
        ) : <p>New in your Library since this plan · {change.courses.join(", ")}</p>}
        {compare.error !== null && <WorkError>{compare.error}</WorkError>}
      </div>
      <WorkButton className="quiet" working={compare.working || refining} workingLabel="Comparing…" tick={false} onClick={() => void compare.run(() => window.otto.comparePlan(subject, part))}>
        Compare again
      </WorkButton>
    </aside>
  );
}

/**
 * What the latest refine did, as a banner over the tabs. It is news, not a part of the plan: the user puts it away with its
 * button, and it stays away until another refine has something new to say.
 */
function RefineSummary({ subject, part, refined }: { subject: string; part: PlanPart; refined: { summary: string; dropped: string[] } }) {
  const [seen, setSeen] = useLasting<string | null>(pageKey(subject, part, "summary-seen"), null);
  if (seen === refined.summary) return null;
  return (
    <aside className="plan-banner" role="status" aria-label="Refine summary" data-design-rules>
      <div className="plan-banner-words">
        <p className="plan-banner-name">Refine summary</p>
        <p>{refined.summary}</p>
        {refined.dropped.length > 0 && (
          <p className="plan-dropped-names">
            Dropped:{" "}
            {refined.dropped.map((title, i) => (
              <span key={title}>
                {i > 0 && ", "}
                <s>{title}</s>
              </span>
            ))}
          </p>
        )}
      </div>
      <button type="button" className="plan-banner-close" aria-label="Close the refine summary" title="Close" onClick={() => setSeen(refined.summary)}>
        <X {...ICON} size={16} />
      </button>
    </aside>
  );
}

// ---- Parts of a table ------------------------------------------------------------------------------

function DepthSelect({ title, value, onChange }: { title: string; value: Depth; onChange: (depth: Depth) => void }) {
  return (
    <label className="depth">
      <span className="visually-hidden">Depth of {title}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as Depth)}>
        {DEPTHS.map((d) => (
          <option key={d} value={d}>
            {d}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The last row of a table with one column of tick boxes: its box sets the box of every row. Not drawn for a single row. */
function AllRow({ name, columns, rows, onChange }: { name: string; columns: number; rows: readonly { ticked: boolean }[]; onChange: (ticked: boolean) => void }) {
  if (rows.length < 2) return null;
  const ticked = rows.filter((r) => r.ticked).length;
  return (
    <tfoot>
      <tr className="plan-all-row">
        <th scope="row" colSpan={columns - 1} className="plan-name">
          {name}
        </th>
        <td className="plan-tick">
          <TickBox checked={ticked === rows.length} some={ticked > 0} label={name} onChange={onChange} />
        </td>
      </tr>
    </tfoot>
  );
}

// ---- The proposal: the concepts, by section ---------------------------------------------------------

/**
 * The plan's own table: a heading row for each chapter the plan has, a sub-heading row for each section, inside it a row for each
 * concept, and a last row whose box sets "Studied before?" for every concept.
 */
function ConceptTable({ subject, part, sections }: { subject: string; part: PlanPart; sections: readonly SectionView[] }) {
  const runs = chapterRuns(sections);
  const chapters = runs.filter((r) => r.chapter !== null);
  const collapsedIds = [...chapters.map((r) => pageKey(subject, part, "collapsed-chapter", r.key)), ...sections.map((s) => pageKey(subject, part, "collapsed", s.title))];
  const groups = chapters.length > 0 ? "chapters and sections" : "sections";
  const expanded = useOpenCount(collapsedIds) < collapsedIds.length;
  const kept = sections.flatMap((s) => s.concepts).filter((c) => c.kept);
  const studied = kept.filter((c) => c.studied).length;
  return (
    <table className="plan-table grouped">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            <button
              type="button"
              className="plan-all-chev"
              aria-expanded={expanded}
              aria-label={expanded ? `Collapse all ${groups}` : `Expand all ${groups}`}
              title={expanded ? "Collapse all" : "Expand all"}
              onClick={() => setFolds(collapsedIds, expanded)}
            >
              <ChevronRight {...ICON} size={16} className="chev" />
            </button>
            {chapters.length > 0 ? "Chapter / Section / Concept" : "Section / Concept"}
          </th>
          <th scope="col" className="plan-col-depth">
            <ColumnName name="Depth" tip={DEPTH_TIP} />
          </th>
          <th scope="col" className="plan-col-tick">
            <ColumnName name="Studied before?" about="About: Studied before" tip="A tick counts as studying this concept at the depth shown here. Review can ask about it once its note is written. Another course may still have a Deeper lesson." />
          </th>
          <th scope="col" className="plan-col-tick">
            Drop?
          </th>
        </tr>
      </thead>
      {runs.map((run) =>
        run.chapter === null ? (
          run.sections.map((section) => <SectionRows key={section.title} subject={subject} part={part} section={section} />)
        ) : (
          <ChapterRows key={`chapter/${run.key}`} subject={subject} part={part} run={run} />
        ),
      )}
      <tfoot>
        <tr className="plan-all-row">
          <th scope="row" className="plan-name">
            All sections<span className="plan-count">({kept.length})</span>
          </th>
          <td />
          <td className="plan-tick">
            {kept.length > 0 && (
              <TickBox
                checked={studied === kept.length}
                some={studied > 0}
                label="Studied before: every concept"
                onChange={(checked) => void window.otto.setAllStudiedTicked(subject, checked, part)}
              />
            )}
          </td>
          {/* No box under Drop?: nobody drops a whole plan, and a slip would. */}
          <td />
        </tr>
      </tfoot>
    </table>
  );
}

/**
 * A chapter: a heading row with the number of concepts it keeps, then its sections, set inside it. Its two boxes set the boxes of
 * all its sections. A chapter that an earlier chapter of the same name stands before is the same chapter, further on in the
 * teaching order, and says so.
 */
function ChapterRows({ subject, part, run }: { subject: string; part: PlanPart; run: ChapterRun<SectionView> }) {
  const [collapsed, toggle] = useFold(pageKey(subject, part, "collapsed-chapter", run.key));
  const name = run.again ? `${run.chapter} (continued)` : (run.chapter as string);
  const concepts = run.sections.flatMap((s) => s.concepts);
  const kept = concepts.filter((c) => c.kept);
  const studied = kept.filter((c) => c.studied).length;
  const droppable = concepts;
  const dropped = droppable.filter((c) => c.dropped).length;
  const state = groupState(concepts, collapsed);
  return (
    <>
      <tbody>
        <tr className={`plan-chapter-row${droppedClass(state)}`}>
          <th scope="rowgroup" className="plan-name">
            <RowButton open={!collapsed} onToggle={toggle}>
              <span className="name">{name}</span>
              <span className="plan-count">({kept.length})</span>
              <StateTag state={state} />
            </RowButton>
          </th>
          <td />
          <td className="plan-tick">
            {kept.length > 0 && (
              <TickBox
                checked={studied === kept.length}
                some={studied > 0}
                label={`Studied before: all of the chapter ${name}`}
                onChange={(checked) => {
                  for (const s of run.sections) void window.otto.setStudiedTicked(subject, s.title, checked, part);
                }}
              />
            )}
          </td>
          <td className="plan-tick">
            {droppable.length > 0 && (
              <TickBox
                checked={dropped === droppable.length}
                some={dropped > 0}
                label={`Drop all of the chapter ${name}`}
                onChange={(checked) => {
                  for (const s of run.sections) void window.otto.setSectionDropped(subject, s.title, checked, part);
                }}
              />
            )}
          </td>
        </tr>
      </tbody>
      {!collapsed && run.sections.map((section) => <SectionRows key={section.title} subject={subject} part={part} section={section} inChapter />)}
    </>
  );
}

/** A section: a sub-heading row with the number of concepts it keeps, then its concepts. Its two boxes set the boxes of all its concepts. */
function SectionRows({ subject, part, section, inChapter = false }: { subject: string; part: PlanPart; section: SectionView; inChapter?: boolean }) {
  const [collapsed, toggle] = useFold(pageKey(subject, part, "collapsed", section.title));
  const kept = section.concepts.filter((c) => c.kept);
  const droppable = section.concepts;
  const dropped = droppable.filter((c) => c.dropped).length;
  const allDropped = kept.length === 0;
  const state = groupState(section.concepts, collapsed);
  return (
    <tbody className={inChapter ? "in-chapter" : undefined}>
      <tr className={`plan-section-row${droppedClass(state)}`}>
        <th scope="rowgroup" className="plan-name">
          <RowButton open={!collapsed} onToggle={toggle}>
            <span className="name">{section.title}</span>
            <span className="plan-count">({kept.length})</span>
            <StateTag state={state} />
          </RowButton>
        </th>
        <td />
        <td className="plan-tick">
          {!allDropped && (
            <TickBox checked={section.studied} some={section.studiedSome} label={`Studied before: all of ${section.title}`} onChange={(checked) => void window.otto.setStudiedTicked(subject, section.title, checked, part)} />
          )}
        </td>
        <td className="plan-tick">
          {droppable.length > 0 && (
            <TickBox
              checked={dropped === droppable.length}
              some={dropped > 0}
              label={`Drop all of ${section.title}`}
              onChange={(checked) => void window.otto.setSectionDropped(subject, section.title, checked, part)}
            />
          )}
        </td>
      </tr>
      {!collapsed && section.concepts.map((c) => <ConceptRow key={c.key} subject={subject} part={part} concept={c} />)}
    </tbody>
  );
}

/** A concept: its name, which shows its one-line description under the pointer, then its depth and its two boxes. A dropped concept keeps only the box that puts it back. */
function ConceptRow({ subject, part, concept: c }: { subject: string; part: PlanPart; concept: ConceptView }) {
  const state = stateOf(c);
  return (
    <tr className={`plan-item-row${droppedClass(state)}`}>
      <th scope="row" className="plan-name">
        <HoverNote note={c.idea} className="name">
          {c.title}
        </HoverNote>
        <StateTag state={state} />
      </th>
      <td className="plan-depth">{c.kept && <DepthSelect title={c.title} value={c.depth} onChange={(depth) => void window.otto.setConceptDepth(subject, c.key, depth, part)} />}</td>
      <td className="plan-tick">{c.kept && <TickBox checked={c.studied} label={`Studied before: ${c.title}`} onChange={(checked) => void window.otto.setConceptStudiedTicked(subject, c.key, checked, part)} />}</td>
      <td className="plan-tick"><TickBox checked={c.dropped} label={`Drop ${c.title}`} onChange={(checked) => void window.otto.setConceptDropped(subject, c.key, checked, part)} /></td>
    </tr>
  );
}

// ---- The recommended additions --------------------------------------------------------------------

/** The whole concepts an imported course's pages need but never teach: each unticked until the user ticks it, with why the course needs it. */
function AdditionTable({ subject, part, additions }: { subject: string; part: PlanPart; additions: readonly AdditionView[] }) {
  return (
    <table className="plan-table">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            Concept
          </th>
          <th scope="col">Why the course needs it</th>
          <th scope="col" className="plan-col-depth">
            <ColumnName name="Depth" tip={DEPTH_TIP} />
          </th>
          <th scope="col" className="plan-col-tick">
            <ColumnName name="Add?" about="About: Add" tip="Ideas your pages need but never teach. A ticked one is written from web research, before the notes that need it." />
          </th>
        </tr>
      </thead>
      <tbody>
        {additions.map((a) => {
          const state = stateOf(a);
          return (
            <tr key={a.key} className={`plan-pick-row${droppedClass(state)}`}>
              <th scope="row" className="plan-name">
                <HoverNote note={a.idea} className="name">
                  {a.title}
                </HoverNote>
                <StateTag state={state} />
              </th>
              <td className="plan-words-cell">{a.reason}</td>
              <td className="plan-depth">{a.ticked && <DepthSelect title={a.title} value={a.depth} onChange={(depth) => void window.otto.setConceptDepth(subject, a.key, depth, part)} />}</td>
              <td className="plan-tick">
                <TickBox checked={a.ticked} label={`Add ${a.title}`} onChange={(checked) => void window.otto.setAdditionTicked(subject, a.key, checked, part)} />
              </td>
            </tr>
          );
        })}
      </tbody>
      <AllRow
        name="All additions"
        columns={4}
        rows={additions}
        onChange={(checked) => {
          for (const a of additions) void window.otto.setAdditionTicked(subject, a.key, checked, part);
        }}
      />
    </table>
  );
}

// ---- The notes to split ---------------------------------------------------------------------------

function SplitTable({ subject, part, splits }: { subject: string; part: PlanPart; splits: readonly SplitView[] }) {
  return (
    <table className="plan-table">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            Note
          </th>
          <th scope="col">Courses affected</th>
          <th scope="col">New general note</th>
          <th scope="col" className="plan-col-tick">
            <ColumnName
              name="Split?"
              about="About: Split"
              tip="Each course listed gets the general note. The older note keeps the remaining details and its history. Without a split, this course uses the older note unchanged."
            />
          </th>
        </tr>
      </thead>
      <tbody>
        {splits.map((s) => (
          <SplitRow key={s.key} subject={subject} part={part} split={s} />
        ))}
      </tbody>
      <AllRow
        name="All notes"
        columns={4}
        rows={splits}
        onChange={(checked) => {
          for (const s of splits) void window.otto.setSplit(subject, s.key, checked, part);
        }}
      />
    </table>
  );
}

/** A split, ticked to start: the older note, its courses, the proposed general note and the tick. */
export function SplitRow({ subject, part, split: s }: { subject: string; part: PlanPart; split: SplitView }) {
  return (
    <tr className="plan-pick-row">
      <th scope="row" className="plan-name">
        <span className="name">
          {s.fromId} {s.fromTitle}
        </span>
      </th>
      <td className="plan-words-cell">{s.fromCourses.join(", ") || "—"}</td>
      <td className="plan-words-cell">{s.title}</td>
      <td className="plan-tick">
        <TickBox checked={s.ticked} label={`Split ${s.fromId}`} onChange={(checked) => void window.otto.setSplit(subject, s.key, checked, part)} />
      </td>
    </tr>
  );
}

// ---- The passages the planner is unsure about -----------------------------------------------------

/** The unsure passages, each unticked until the user ticks it: the passage, why the planner is unsure, its file, and the note it would go into. */
function UnsureTable({ subject, part, passages }: { subject: string; part: PlanPart; passages: readonly UnsureView[] }) {
  return (
    <table className="plan-table">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            Passage
          </th>
          <th scope="col">Why the app is unsure</th>
          <th scope="col">File</th>
          <th scope="col">Note</th>
          <th scope="col" className="plan-col-tick">
            <ColumnName name="Teach?" about="About: Teach" tip="Passages of your files that may not be worth teaching. A ticked one goes into the note it names." />
          </th>
        </tr>
      </thead>
      <tbody>
        {passages.map((u) => (
          <tr key={u.key} className="plan-pick-row">
            <th scope="row" className="plan-name">
              <span className="name unsure-quote">{u.summary}</span>
            </th>
            <td className="plan-words-cell">{u.reason}</td>
            <td className="plan-words-cell">{u.file}</td>
            <td className="plan-words-cell">{u.concept}</td>
            <td className="plan-tick">
              <TickBox checked={u.ticked} label={`Teach: ${u.summary}`} onChange={(checked) => void window.otto.setUnsureTicked(subject, u.key, checked, part)} />
            </td>
          </tr>
        ))}
      </tbody>
      <AllRow
        name="All passages"
        columns={5}
        rows={passages}
        onChange={(checked) => {
          for (const u of passages) void window.otto.setUnsureTicked(subject, u.key, checked, part);
        }}
      />
    </table>
  );
}

// ---- The references -------------------------------------------------------------------------------

/** The site a link leads to, without "www."; the link itself when it is not a web address. */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The pages the planner drew the plan from: each one's title, which opens it, and the site it is on. */
function ReferenceTable({ references }: { references: readonly { title: string; url: string }[] }) {
  return (
    <table className="plan-table">
      <thead>
        <tr>
          <th scope="col" className="plan-col-name">
            Reference
          </th>
          <th scope="col">Site</th>
        </tr>
      </thead>
      <tbody>
        {references.map((r) => (
          <tr key={r.url}>
            <th scope="row" className="plan-name">
              <a href={r.url} target="_blank" rel="noreferrer">
                {r.title}
              </a>
            </th>
            <td className="plan-words-cell plan-site">{siteOf(r.url)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

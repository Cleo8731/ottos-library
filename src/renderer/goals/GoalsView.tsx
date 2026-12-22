// The Goals page's goals and subjects (RD-46): the goals and the subjects ranked in six priority groups. It shows a `GoalsPage`
// and reports each change through `GoalsActions`; the screen that holds it (GoalsScreen.tsx) saves each change at once
// and brings the page back. The daily review time is not here: it is set in Review's settings (DailyReviewTime.tsx).
import { GripVertical, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { GOAL_MAX } from "../../shared/input-caps.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { PRIORITIES, priorityLabel, type Priority } from "../../shared/review.ts";
import type { GoalProgress } from "../../shared/review-session.ts";
import { ALL_OF_IT, type SubjectScope } from "../../shared/goal-scope.ts";
import { GOAL_TICK_ABOUT, KIND_PRESETS, type GoalChange, type GoalFields, type GoalKind, type GoalView, type GoalsPage, type GoalsResult, type NewGoalInput, type PastGoalView, type SubjectView } from "../../shared/goals.ts";
import { useDestination } from "../banner-target.ts";
import { HelpTip } from "../HelpTip.tsx";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";
import { Fold, FoldButton, openOnly, setFolds, useGroupedFold } from "../Fold.tsx";
import { ICON } from "../icons.tsx";
import { forgetLastingUnder, useLasting } from "../lasting.ts";
import { showLibraryPage } from "../library/library-state.ts";
import { openView } from "../nav.ts";
import { useReorder, type Reorder } from "../settings/reorder.ts";
import { formatDay } from "./format-day.ts";
import { GoalDating } from "./GoalDating.tsx";
import { GoalKindPicker } from "./GoalKind.tsx";
import { GoalReadiness } from "./GoalReadiness.tsx";
import { GoalScope, type DescribeScope } from "./GoalScope.tsx";
import { GoalTitle } from "./GoalTitle.tsx";
import "./goals.css";

/** What the page can change. Each call is one saved change. */
export interface GoalsActions {
  addGoal(goal: NewGoalInput): Promise<GoalsResult>;
  updateGoal(id: number, change: GoalChange): void;
  removeGoal(id: number): void;
  reorderGoals(ids: number[]): void;
  finishGoal(id: number): void;
  bringBackGoal(id: number): void;
  setPriority(code: string, priority: Priority): void;
  reorderSubjects(priority: Priority, codes: string[]): void;
  /** "Describe it": ticks for what a test covers, to check; nothing is saved. */
  describe: DescribeScope;
}

interface Props {
  page: GoalsPage;
  progress?: readonly GoalProgress[];
  showTargets: boolean;
  actions: GoalsActions;
}

export function GoalsView({ page, progress = [], showTargets, actions }: Props) {
  return (
    <>
      <GoalsSection page={page} progress={progress} showTargets={showTargets} actions={actions} />
      <SubjectsSection page={page} showTargets={showTargets} actions={actions} />
    </>
  );
}

// ---- Goals ----------------------------------------------------------------------------

/** What each priority group says about itself, behind a question mark at its name, for the two that work differently (RD-8). */
const GROUP_NOTE: Partial<Record<Priority, string>> = {
  very_low: "Asked only when everything else fits in the day.",
  off: "Nothing is scheduled. The record is kept, and turning a course on again schedules what is due then.",
};

/** The name the new goal's form, and every part of it, is kept under; its fields use it as the start of their ids too. */
const NEW_GOAL = "goal-new";
const NO_SUBJECTS: string[] = [];
const NO_SCOPES: Record<string, SubjectScope> = {};

function GoalsSection({ page, progress, showTargets, actions }: Props) {
  const root = useDestination<HTMLElement>("goals", ({ id }) => {
    if (!page.goals.some((g) => String(g.id) === id)) return;
    // The goal rows register with their group after layout. Close the other rows before measuring this one.
    setFolds(page.goals.filter((g) => String(g.id) !== id).map((g) => `goal/${g.id}`), false);
    setFolds([`goal/${id}`], true);
  });
  // A goal being added is the user's until it is added or cancelled: the app keeps the open form and what is in it (lasting.ts).
  const [adding, setAdding] = useLasting(`${NEW_GOAL}/open`, false);
  // Added or cancelled: the form closes and nothing of it is kept.
  const addButton = useRef<HTMLButtonElement>(null);
  const closeNew = (): void => {
    forgetLastingUnder(NEW_GOAL);
    requestAnimationFrame(() => addButton.current?.focus());
  };
  const order = useReorder(
    page.goals.map((g) => g.id),
    actions.reorderGoals,
  );
  return (
    <section ref={root} className="goals-section tray-section" aria-label="Your goals">
      <h2 className="tray-head">
        Your goals
        <HelpTip label="About: the order of your goals" tip="Home shows your goals in this order. The first goal wins when a course plan has to choose. A course's plan is written from each goal's name and description." />
      </h2>
      {page.goals.length === 0 && !adding && <p className="muted goals-none">No goals. Each course is scheduled by its priority alone.</p>}
      {/* The goals are cards in one tray; Add a goal and Past goals stand under it. */}
      {page.goals.length > 0 && (
        <ol className="goal-items tray">
          {page.goals.map((g) => (
            <GoalRow key={g.id} goal={g} line={progress?.find((l) => l.goalId === g.id)} page={page} showTargets={showTargets} actions={actions} reorder={order} />
          ))}
        </ol>
      )}
      {adding ? (
        <NewGoalForm
          page={page}
          showTargets={showTargets}
          onAdd={async (goal) => {
            const result = await actions.addGoal(goal);
            if (result.ok) closeNew();
            return result;
          }}
          onCancel={closeNew}
          describe={actions.describe}
        />
      ) : (
        <button ref={addButton} type="button" className="quiet add-goal-button" onClick={() => setAdding(true)}>
          <Plus {...ICON} size={16} aria-hidden="true" />
          Add a goal
        </button>
      )}
      {page.pastGoals.length > 0 && <PastGoals goals={page.pastGoals} subjects={page.subjects} onBringBack={actions.bringBackGoal} />}
    </section>
  );
}

/** The ticks for the subjects a goal serves. */
function Serves({ idBase, subjects, ticked, onChange, dated }: { idBase: string; subjects: readonly SubjectView[]; ticked: readonly string[]; onChange: (codes: string[]) => void; dated: boolean }) {
  if (subjects.length === 0) return <p className="muted goal-hint">No courses yet.</p>;
  return (
    <fieldset className="goal-serves">
      <legend>
        <span className="goal-legend">
          Which courses does this serve?
          <HelpTip label="About: a goal's courses" tip={GOAL_TICK_ABOUT} />
        </span>
      </legend>
      <div className="goal-serves-list">
        {subjects.map((s) => (
          <label key={s.code} className="goal-tick">
            <input type="checkbox" checked={ticked.includes(s.code)} onChange={(e) => onChange(e.target.checked ? [...ticked, s.code] : ticked.filter((c) => c !== s.code))} id={`${idBase}-${s.code}`} />
            <span>{s.name}</span>
          </label>
        ))}
      </div>
      {dated && ticked.length === 0 && <p className="muted goal-hint">Without a course, this goal won’t affect reviews.</p>}
    </fieldset>
  );
}

/** What a goal covers in each subject it serves: one question for each ticked subject (PD-41). */
function Covers({ idBase, page, subjects, scopes, asked, onChange, describe }: { idBase: string; page: GoalsPage; subjects: readonly string[]; scopes: Readonly<Record<string, SubjectScope>>; asked: boolean; onChange: (code: string, scope: SubjectScope) => void; describe: DescribeScope }) {
  const served = page.subjects.filter((s) => subjects.includes(s.code));
  if (served.length === 0) return null;
  return (
    <div className="goal-covers">
      {served.map((s) => (
        <GoalScope key={s.code} idBase={`${idBase}-${s.code}`} subject={s} course={page.courses.find((c) => c.code === s.code)} value={scopes[s.code] ?? ALL_OF_IT} asked={asked} onChange={(scope) => onChange(s.code, scope)} describe={describe} />
      ))}
    </div>
  );
}

/** The fold group of the goals: one goal is open at a time. */
const GOALS_GROUP = "goals";

/** What stands at the right of a goal's header: its kind, and its date when it has one. */
function GoalMeta({ goal }: { goal: GoalView }) {
  return (
    <span className="goal-meta">
      {KIND_PRESETS[goal.kind].label}
      {goal.dueDate !== null && " · "}
      {goal.dueDate !== null && (goal.passed ? <span className="goal-expired">{`Expired ${formatDay(goal.dueDate)}`}</span> : formatDay(goal.dueDate))}
    </span>
  );
}

/** One goal: a section that opens and closes, its name the title. The body holds the description and the goal's settings. */
function GoalRow({ goal, line, page, showTargets, actions, reorder }: { goal: GoalView; line: GoalProgress | undefined; page: GoalsPage; showTargets: boolean; actions: GoalsActions; reorder: Reorder<number> }) {
  const foldId = `goal/${goal.id}`;
  const { open, press, ref } = useGroupedFold<HTMLLIElement>(foldId, GOALS_GROUP);
  const [description, setDescription] = useLasting(`${foldId}/description`, goal.description);
  const removal = useRemoveAsk();
  const tooLong = description.trim().length > GOAL_MAX;
  const mark = reorder.mark?.id === goal.id ? (reorder.mark.after ? "drop-after" : "drop-before") : "";
  const idBase = `goal-${goal.id}`;
  const bodyId = `${idBase}-body`;
  return (
    <li ref={ref} data-reorder-row data-fold-group={GOALS_GROUP} className={`goal-item tray-card fold${open ? " is-open" : ""} ${mark}${reorder.dragging === goal.id ? " is-dragging" : ""}`} {...reorder.row(goal.id)}>
      <div className="goal-head" data-destination="goal" data-destination-id={goal.id}>
        <button type="button" className="grip" aria-label={`Move this goal. Drag it, or press the up and down arrow keys.`} title="Drag to reorder" disabled={page.goals.length < 2} {...reorder.handle(goal.id)}>
          <GripVertical {...ICON} size={18} />
        </button>
        <FoldButton open={open} onToggle={() => { removal.close(); press(); }} controls={bodyId} className="goal-chevron" label={open ? `Collapse ${goal.name}` : `Expand ${goal.name}`} />
        <h3 className="goal-heading">
          <GoalTitle
            idBase={idBase}
            name={goal.name}
            onOpen={() => {
              if (!open) press();
            }}
            onEditStart={() => openOnly(foldId, GOALS_GROUP)}
            onRename={(name) => actions.updateGoal(goal.id, { name })}
          />
        </h3>
        <GoalMeta goal={goal} />
      </div>
      {/* Kept on the page while closed, so a description being typed or a Describe it in hand is not lost. */}
      <div id={bodyId} className="goal-body" hidden={!open}>
        {line && <div className="goal-readiness"><GoalReadiness line={line} /></div>}
        <label className="visually-hidden" htmlFor={`${idBase}-description`}>
          What the goal is for, or what it covers
        </label>
        <textarea
          id={`${idBase}-description`}
          className="goal-description"
          rows={2}
          value={description}
          aria-invalid={tooLong}
          placeholder="What it is for, or what it covers (optional)"
          onChange={(e) => {
            setDescription(e.target.value);
            if (e.target.value.trim().length <= GOAL_MAX) actions.updateGoal(goal.id, { description: e.target.value });
          }}
        />
        {tooLong && <p className="goal-problem" role="alert">Description not saved. The limit is {GOAL_MAX} characters.</p>}
        <GoalKindPicker idBase={idBase} kind={goal.kind} onChange={(kind) => actions.updateGoal(goal.id, presetChange(kind))} />
        <Serves idBase={idBase} subjects={page.subjects} ticked={goal.subjects} dated={goal.dueDate !== null} onChange={(subjects) => actions.updateGoal(goal.id, { subjects })} />
        <Covers
          idBase={idBase}
          page={page}
          subjects={goal.subjects}
          scopes={goal.scopes}
          asked={KIND_PRESETS[goal.kind].asksScope}
          onChange={(code, scope) => actions.updateGoal(goal.id, { scopes: { [code]: scope } })}
          describe={actions.describe}
        />
        <GoalDating
          idBase={idBase}
          keepAs={`${foldId}/date`}
          dueDate={goal.dueDate}
          level={goal.level}
          putFirst={goal.putFirst}
          today={page.today}
          showTargets={showTargets}
          dateAsked={KIND_PRESETS[goal.kind].dateAsked}
          note={!goal.passed ? undefined : goal.subjects.length === 0 ? "This date has passed." : "This date has passed, so the goal's extra reviews have stopped."}
          onChange={(change) => actions.updateGoal(goal.id, change)}
        />
        <div className="goal-actions">
          {!removal.asking && (goal.dueDate === null || goal.passed) && (
            <button type="button" className="quiet" onClick={() => actions.finishGoal(goal.id)} title="Moves the goal to Past goals">
              Retire goal
            </button>
          )}
          {removal.asking ? (
            <RemoveAsk question="Remove this goal for good? Any Practice schedule for it will also be removed." action="Remove for good" onKeep={removal.keep} onRemove={() => actions.removeGoal(goal.id)} />
          ) : (
            <button ref={removal.opener} type="button" className="quiet" onClick={removal.ask} aria-label="Remove this goal">
              <X {...ICON} size={14} aria-hidden="true" />
              Remove
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

const BLANK_GOAL: GoalFields = { name: "", description: "", dueDate: null, level: "strong", putFirst: false };

/** What picking a kind changes: the kind, and the settings it fills in (PD-40). The user can change each of them afterwards. */
function presetChange(kind: GoalKind): { kind: GoalKind; level: GoalFields["level"] } {
  return { kind, level: KIND_PRESETS[kind].level };
}

/** A goal being added: nothing is saved until the user presses Add this goal. */
function NewGoalForm({ page, showTargets, onAdd, onCancel, describe }: { page: GoalsPage; showTargets: boolean; onAdd: GoalsActions["addGoal"]; onCancel: () => void; describe: DescribeScope }) {
  const [goal, setGoal] = useLasting<GoalFields>(`${NEW_GOAL}/fields`, BLANK_GOAL);
  const [subjects, setSubjects] = useLasting<string[]>(`${NEW_GOAL}/subjects`, NO_SUBJECTS);
  const [scopes, setScopes] = useLasting<Record<string, SubjectScope>>(`${NEW_GOAL}/scopes`, NO_SCOPES);
  const kind = goal.kind ?? "other";
  const work = useWork(`${NEW_GOAL}/add`);
  const ready = goal.name.trim() !== "";
  return (
    <div className="goal-new" role="group" aria-label="Add a goal">
      <label className="visually-hidden" htmlFor="goal-new-name">
        The goal's name
      </label>
      <input type="text" id="goal-new-name" className="goal-name-input" autoFocus value={goal.name} placeholder="Name this goal. For example: Certification exam" onChange={(e) => setGoal({ ...goal, name: e.target.value })} />
      <label className="visually-hidden" htmlFor="goal-new-description">
        What the goal is for, or what it covers
      </label>
      <textarea id="goal-new-description" className="goal-description" rows={2} value={goal.description} placeholder="What it is for, or what it covers (optional)" onChange={(e) => setGoal({ ...goal, description: e.target.value })} />
      <GoalKindPicker idBase="goal-new" kind={kind} onChange={(k) => setGoal({ ...goal, ...presetChange(k) })} />
      <Serves idBase="goal-new" subjects={page.subjects} ticked={subjects} dated={goal.dueDate !== null} onChange={setSubjects} />
      <Covers idBase="goal-new" page={page} subjects={subjects} scopes={scopes} asked={KIND_PRESETS[kind].asksScope} onChange={(code, scope) => setScopes({ ...scopes, [code]: scope })} describe={describe} />
      <GoalDating
        idBase="goal-new"
        keepAs={`${NEW_GOAL}/date`}
        dueDate={goal.dueDate}
        level={goal.level}
        putFirst={goal.putFirst}
        today={page.today}
        showTargets={showTargets}
        dateAsked={KIND_PRESETS[kind].dateAsked}
        onChange={(change) => setGoal({ ...goal, ...change })}
      />
      <div className="goal-new-actions action-row">
        <button type="button" className="quiet row-start" disabled={work.working} onClick={onCancel}>
          Cancel
        </button>
        {work.error && <WorkError>{work.error}</WorkError>}
        <WorkButton
          className="primary"
          working={work.working}
          workingLabel="Adding…"
          tick={false}
          disabled={!ready}
          onClick={() => void work.run(() => onAdd({ ...goal, subjects, scopes: Object.fromEntries(Object.entries(scopes).filter(([code]) => subjects.includes(code))) }))}
        >
          Add this goal
        </WorkButton>
      </div>
    </div>
  );
}

function PastGoals({ goals, subjects, onBringBack }: { goals: readonly PastGoalView[]; subjects: readonly SubjectView[]; onBringBack: (id: number) => void }) {
  const names = new Map(subjects.map((s) => [s.code, s.name] as const));
  return (
    <Fold id="goals-past" title={`Past goals (${goals.length})`} heading="h3" className="past-goals">
      <ul className="past-list tray">
        {goals.map((g) => (
          <li key={g.id} className="past-item tray-card tray-row">
            <div>
              <p className="past-text">{g.name}</p>
              <p className="muted past-meta">
                {g.dueDate === null ? "No date" : `Was on ${formatDay(g.dueDate)}`}
                {g.subjects.length > 0 && ` · ${g.subjects.map((c) => names.get(c) ?? c).join(", ")}`}
              </p>
            </div>
            <button type="button" className="quiet" onClick={() => onBringBack(g.id)}>
              Bring back
            </button>
          </li>
        ))}
      </ul>
    </Fold>
  );
}

// ---- Subjects ---------------------------------------------------------------------------

function SubjectsSection({ page, showTargets, actions }: Props) {
  return (
    <section className="goals-section tray-section" aria-label="Courses">
      <h2 className="tray-head">
        Courses
        <HelpTip label="About: the order of your courses" tip="A course in a higher group is kept better, and on a day too full for every review it gets a bigger share of the minutes." />
      </h2>
      {page.subjects.length === 0 ? (
        <p className="muted goals-none">No courses yet.</p>
      ) : (
        // One tray for the ranked list: each priority group a title with its subjects under it as cards, as Practice's columns hold their groups.
        <div className="tray subject-tray">
          {PRIORITIES.map((priority) => {
            const group = page.subjects.filter((s) => s.priority === priority);
            return group.length === 0 ? null : <SubjectGroup key={priority} priority={priority} subjects={group} showTargets={showTargets} actions={actions} />;
          })}
        </div>
      )}
      {/* As Add a goal stands under the goals, the button that makes a course stands under the courses (the user, 2026-12-20). It opens
          the Library's page for a new course. */}
      <button type="button" className="quiet add-goal-button" onClick={createCourse}>
        <Plus {...ICON} size={16} aria-hidden="true" />
        Create new course
      </button>
    </section>
  );
}

/** Opens the Library on its page for a new course. */
function createCourse(): void {
  showLibraryPage({ kind: "add" });
  openView("library", "target");
}

function SubjectGroup({ priority, subjects, showTargets, actions }: { priority: Priority; subjects: readonly SubjectView[]; showTargets: boolean; actions: GoalsActions }) {
  const order = useReorder(
    subjects.map((s) => s.code),
    (codes) => actions.reorderSubjects(priority, codes),
  );
  return (
    <div className="subject-group">
      <h3 className="tray-group-title with-tip">
        {priorityLabel(priority, showTargets)}
        {GROUP_NOTE[priority] !== undefined && <HelpTip label={`About: ${priorityLabel(priority, false)}`} tip={GROUP_NOTE[priority]} />}
      </h3>
      <ul className="subject-rows">
        {subjects.map((s) => {
          const mark = order.mark?.id === s.code ? (order.mark.after ? "drop-after" : "drop-before") : "";
          return (
            <li key={s.code} data-reorder-row className={`subject-row tray-card tray-row ${mark}${order.dragging === s.code ? " is-dragging" : ""}`} {...order.row(s.code)}>
              <button type="button" className="grip" aria-label={`Move ${s.name}. Drag it, or press the up and down arrow keys.`} title="Drag to rank inside this group" disabled={subjects.length < 2} {...order.handle(s.code)}>
                <GripVertical {...ICON} size={18} />
              </button>
              <span className="subject-name">{s.name}</span>
              {/* The group's heading names the priority; the menu moves the subject to another group. */}
              <div className="settings-field subject-priority">
                <select id={`priority-${s.code}`} aria-label={`Priority of ${s.name}`} value={s.priority} onChange={(e) => actions.setPriority(s.code, e.target.value as Priority)}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {priorityLabel(p, showTargets)}
                    </option>
                  ))}
                </select>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

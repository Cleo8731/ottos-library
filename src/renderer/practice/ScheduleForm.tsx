// The form of a practice schedule: what it is for, in the user's words. The same form makes a schedule and changes one. Its button starts the
// first of a schedule's two parts: the words are read into ticks on the courses' skills, which the user looks over next (ScheduleSkills.tsx).
import { type ReactElement } from "react";
import { KIND_PRESETS, type GoalKind } from "../../shared/goals.ts";
import type { PracticeScheduleView, PracticeSchedulesView, ScheduleFields } from "../../shared/practice-schedule.ts";
import { FloatTip } from "../HoverNote.tsx";
import { useLasting } from "../lasting.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { KindChoice, LevelChoice } from "./ScheduleChoices.tsx";

/** The question about what a schedule covers, and an example of an answer, for each kind. */
const COVERS: Record<GoalKind, { ask: string; example: string }> = {
  exam: { ask: "What does the exam cover?", example: "For example: chapters 9 to 14, without the proofs" },
  interview: { ask: "What do the interviews ask?", example: "For example: coding problems on arrays, trees and graphs" },
  other: { ask: "What do you want to be able to do?", example: "For example: solve the problems of the first half of the course" },
};

/** What a new schedule's form starts with: the one course there is, or none. */
function blank(view: PracticeSchedulesView): ScheduleFields {
  const open = view.courses.filter((c) => c.blocked === null);
  return { name: "", kind: "exam", description: "", dueDate: null, level: KIND_PRESETS.exam.level, subjects: open.length === 1 ? [open[0]!.code] : [], sheet: null };
}

const fieldsOf = (s: PracticeScheduleView): ScheduleFields => ({
  name: s.goalName,
  kind: s.kind,
  description: s.description,
  dueDate: s.dueDate === "" ? null : s.dueDate,
  level: s.level,
  subjects: s.courses.map((c) => c.code),
  sheet: s.sheet,
});

interface Props {
  view: PracticeSchedulesView;
  /** The schedule being changed; without one, the form makes a new one. */
  schedule?: PracticeScheduleView;
  onDone: (goalId: number) => void;
  onCancel: (() => void) | undefined;
}

export function ScheduleForm({ view, schedule, onDone, onCancel }: Props): ReactElement {
  const place = `practice/schedule-form/${schedule?.goalId ?? "new"}`;
  const [draft, setDraft] = useLasting<ScheduleFields | null>(place, null);
  const work = useWork(`${place}/save`);
  const start = schedule === undefined ? blank(view) : fieldsOf(schedule);
  const fields = draft ?? start;
  const set = (change: Partial<ScheduleFields>): void => setDraft((d) => ({ ...(d ?? start), ...change }));
  const covers = COVERS[fields.kind];
  const sheets = view.courses.filter((c) => fields.subjects.includes(c.code) && c.files.length > 0);
  // A file of a course that is no longer ticked, or that left its course, is no pick.
  const sheet = sheets.some((c) => c.code === fields.sheet?.subject && c.files.some((f) => f.id === fields.sheet?.sourceId)) ? fields.sheet : null;
  const save = (): void =>
    void work.run(async () => {
      const said = { ...fields, sheet };
      if (schedule === undefined) {
        const made = await window.otto.makePracticeSchedule(said);
        if (made.ok) {
          setDraft(null);
          onDone(made.goalId);
        }
        return made;
      }
      const result = await window.otto.changePracticeSchedule(schedule.goalId, said);
      if (result.ok) {
        setDraft(null);
        onDone(schedule.goalId);
      }
      return result;
    });
  return (
    <section className="schedule-make" aria-labelledby="schedule-make-title">
      <h3 id="schedule-make-title" className="schedule-goal">
        {schedule === undefined ? "New schedule" : schedule.goalName}
      </h3>
      <KindChoice name="schedule-kind" kind={fields.kind} onChange={(kind) => set({ kind })} />
      <div className="schedule-fields">
        <p className="schedule-field">
          <label htmlFor="schedule-name">Name</label>
          <input id="schedule-name" type="text" value={fields.name} placeholder={fields.kind === "exam" ? "Final exam" : fields.kind === "interview" ? "Summer interviews" : "Project talk"} onChange={(e) => set({ name: e.target.value })} />
        </p>
        <p className="schedule-field schedule-date">
          <span className="with-tip">
            <label htmlFor="schedule-date">Date (optional)</label>
            <FloatTip label="About: the date" tip="With a date, the work is fitted into the days before it, and Review aims for your level until then. Without one, you get the order to work in and the next skill." />
          </span>
          <input id="schedule-date" type="date" min={view.today} value={fields.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value === "" ? null : e.target.value })} />
        </p>
      </div>
      <fieldset className="choice-set">
        <legend>{view.courses.length === 1 ? "Course" : "Courses"}</legend>
        <div className="schedule-courses">
          {view.courses.map((c) => (
            <label key={c.code} className="tick-row" title={c.blocked ?? undefined}>
              <input
                type="checkbox"
                checked={fields.subjects.includes(c.code)}
                disabled={c.blocked !== null && !fields.subjects.includes(c.code)}
                onChange={(e) => set({ subjects: e.target.checked ? [...fields.subjects, c.code] : fields.subjects.filter((s) => s !== c.code) })}
              />
              <span>
                {c.name}
                {c.blocked !== null && <span className="muted"> · no skill to practise</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="schedule-field">
        <span className="with-tip">
          <label htmlFor="schedule-covers">{covers.ask} (optional)</label>
          <FloatTip label="About: what it covers" tip="Your words become ticks on the courses' skills, which you check next. Left empty, every skill is ticked." />
        </span>
        <textarea id="schedule-covers" rows={3} value={fields.description} placeholder={covers.example} onChange={(e) => set({ description: e.target.value })} />
        {sheets.length > 0 && (
          <p className="schedule-sheet">
            <span className="with-tip">
              <label htmlFor="schedule-sheet">Topic sheet</label>
              <FloatTip label="About: the topic sheet" tip="A file of the course that lists the topics, such as an exam outline. You can use it with or without your own words." />
            </span>
            <select
              id="schedule-sheet"
              value={sheet === null ? "" : `${sheet.subject}/${sheet.sourceId}`}
              onChange={(e) => {
                const at = e.target.value.indexOf("/");
                set({ sheet: at < 0 ? null : { subject: e.target.value.slice(0, at), sourceId: e.target.value.slice(at + 1) } });
              }}
            >
              <option value="">None</option>
              {sheets.map((c) => (
                <optgroup key={c.code} label={c.name}>
                  {c.files.map((f) => (
                    <option key={f.id} value={`${c.code}/${f.id}`}>
                      {f.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </p>
        )}
      </div>
      <LevelChoice name="schedule-make-level" level={fields.level} onChange={(level) => set({ level })} />
      <div className="schedule-make-foot action-row">
        {onCancel !== undefined && (
          <button
            type="button"
            className="quiet"
            disabled={work.working}
            onClick={() => {
              setDraft(null);
              onCancel();
            }}
          >
            Cancel
          </button>
        )}
        <WorkButton className="primary" working={work.working} workingLabel="Saving…" tick={false} disabled={fields.name.trim() === "" || fields.subjects.length === 0} onClick={save}>
          {schedule === undefined ? "Continue" : "Save"}
        </WorkButton>
      </div>
      {work.error !== null && <WorkError>{work.error}</WorkError>}
    </section>
  );
}

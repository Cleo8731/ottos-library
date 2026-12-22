// Practice schedules on the Practice page (M29.7). A schedule belongs to one goal with a date; one at a time is shown on the lists, picked
// with the schedule cards in the page's title row (ScheduleDeck.tsx). A shown schedule lifts its next skill's row to the top of its list
// with a soft glow around it, with the rungs to climb today pulsing, both in the schedule's own colour (one of six, picked at random when
// it is made and changed here). The schedules page holds each
// schedule with its colour, level, minutes a day and days, and the form that makes a new one; the archive holds the schedules whose
// goal's day has come.
import { readForWork, useLasting } from "../lasting.ts";
import { Check, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { useDestination } from "../banner-target.ts";
import { ICON } from "../icons.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import {
  SCHEDULE_COLORS,
  SCHEDULE_COLOR_LABEL,
  SCHEDULE_MINUTES_MAX,
  SCHEDULE_MINUTES_MIN,
  type ArchivedSchedule,
  type PracticeScheduleView,
  type PracticeSchedulesView,
  type ScheduleColor,
  type ScheduleDay,
  type ScheduleTopic,
  type ScheduleWait,
} from "../../shared/practice-schedule.ts";
import { GOAL_LEVELS, GOAL_LEVEL_INFO, type GoalLevel } from "../../shared/review.ts";
import { classWaitText, StartTopic } from "./ClassWait.tsx";
import "./schedule.css";

/** True when this window's preload has the schedules (a window opened before this build does not). */
export const hasSchedules = (): boolean => typeof window.otto?.getPracticeSchedules === "function";

/** What each level asks of Practice, in the scheduler's own terms (schedule-call.ts). The level is the goal's, so Review aims for it too. */
const LEVEL_MEANING: Record<GoalLevel, string> = {
  good: "The core skills, each to a solid middle rung.",
  strong: "Most skills near their top rung, and the whole problems the test most likely asks for.",
  amazing: "Every skill mastered, and the whole problems done.",
};

/** The schedules, asked for again whenever a schedule or Practice changes, and when the window is looked at again. */
export function useSchedules(): { view: PracticeSchedulesView | null; reload: () => void } {
  const [view, setView] = useState<PracticeSchedulesView | null>(null);
  const reload = useCallback((): void => {
    if (hasSchedules()) void readForWork(window.otto.getPracticeSchedules()).then(setView);
  }, []);
  useEffect(() => {
    reload();
    if (!hasSchedules()) return undefined;
    const stopSchedules = window.otto.onPracticeSchedulesChanged(reload);
    const stopPractice = window.otto.onPracticeChanged(reload);
    window.addEventListener("focus", reload);
    return () => {
      stopSchedules();
      stopPractice();
      window.removeEventListener("focus", reload);
    };
  }, [reload]);
  return { view, reload };
}

// ---- Words ------------------------------------------------------------------------------------------------------------------

function dateOf(day: string): Date | null {
  const [y, m, d] = day.split("-").map(Number);
  return y === undefined || m === undefined || d === undefined ? null : new Date(y, m - 1, d);
}

/** "Thu 10 Dec"; an empty day (a goal whose date was taken away) says so. */
export function dayName(day: string): string {
  if (day === "") return "no date";
  return dateOf(day)?.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) ?? day;
}

/** "Today", "Tomorrow" or "Tue 8 Dec". */
function dayLabel(day: string, today: string, tomorrow: string | undefined): string {
  return day === today ? "Today" : day === tomorrow ? "Tomorrow" : dayName(day);
}

const minutesText = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 === 0 ? "" : ` ${m % 60} min`}` : `${m} min`);

/** "rungs 2 to 3 of 4", "rung 1 of 2". */
function rungsText(t: Pick<ScheduleTopic, "fromRung" | "toRung" | "rungCount">): string {
  return `${t.fromRung === t.toRung ? `rung ${t.toRung}` : `rungs ${t.fromRung} to ${t.toRung}`} of ${t.rungCount}`;
}

// ---- The schedules page ----------------------------------------------------------------------------------------------------------

interface PageProps {
  view: PracticeSchedulesView;
  /** The schedule to open first: the card that was pressed. Without one, the shown schedule, else the first. */
  openOn: number | null;
  /** True when Create new schedule opened the page: the form stands open. */
  startMaking: boolean;
  onSelect: (id: number | null, making: boolean) => void;
  onPractise: (entryId: number) => void;
  /** Why an entry cannot be started now; null when it can. */
  blocked: (entryId: number) => string | null;
  onLesson: (noteId: string, title: string, courseCode?: string) => void;
}

/** The form and each schedule have their own place in Practice's scrolling panel. */
export function SchedulesPage({ view, openOn, startMaking, onSelect, onPractise, blocked, onLesson }: PageProps): ReactElement {
  const schedule = view.schedules.find((s) => s.goalId === (openOn ?? view.shownGoalId)) ?? view.schedules[0];
  const making = view.goalsWithout.length > 0 && (startMaking || !schedule);
  if (!schedule && !making) {
    return (
      <PageMessage title="No goals are ready for a schedule.">
        <p>A goal needs a future date and a course with Practice.</p>
      </PageMessage>
    );
  }
  return (
    <section className="schedules" aria-labelledby="schedules-title">
      <h2 id="schedules-title" className="practice-list-title">Practice schedules</h2>
      {making ? (
        <MakeSchedule
          view={view}
          onMade={(goalId) => onSelect(goalId, false)}
          onCancel={schedule ? () => onSelect(schedule.goalId, false) : undefined}
        />
      ) : schedule && (
        <>
          {startMaking && <p>Every upcoming goal already has a schedule. To make another, give one more goal a date on the Goals page.</p>}
          {view.schedules.length > 1 && (
            <div className="schedule-tabs top-bar" role="tablist" aria-label="Schedules">
              {view.schedules.map((s, index) => (
                <button
                  key={s.goalId}
                  type="button"
                  role="tab"
                  data-sched={s.color}
                  aria-selected={schedule.goalId === s.goalId}
                  aria-controls="selected-schedule"
                  tabIndex={schedule.goalId === s.goalId ? 0 : -1}
                  className="schedule-tab"
                  title={s.goalName}
                  onClick={() => onSelect(s.goalId, false)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    const n = view.schedules.length;
                    const to = (index + (e.key === "ArrowRight" ? 1 : n - 1)) % n;
                    const tab = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[to];
                    tab?.focus();
                    tab?.click();
                  }}
                >
                  <span className="schedule-swatch" aria-hidden="true" />
                  <span className="schedule-tab-name">{s.goalName}</span>
                  {(s.state === "planning" || s.state === "ladders") && <span role="img" aria-label="Planning" className="spinner" />}
                  {s.state === "failed" && <span className="plan-tab-failed">failed</span>}
                </button>
              ))}
            </div>
          )}
          <ScheduleCard key={schedule.goalId} schedule={schedule} today={view.today} onPractise={onPractise} blocked={blocked} onLesson={onLesson} />
          {view.goalsWithout.length > 0 && (
            <p>
              <button type="button" className="quiet" onClick={() => onSelect(schedule.goalId, true)}>Create new schedule</button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** One schedule: its goal, where it stands, the level and minutes, what does not fit, and its days. */
function ScheduleCard({ schedule: s, today, onPractise, blocked, onLesson }: { schedule: PracticeScheduleView; today: string; onPractise: (entryId: number) => void; blocked: (entryId: number) => string | null; onLesson: (noteId: string, title: string, courseCode?: string) => void }) {
  const root = useDestination<HTMLElement>(`schedule/${s.goalId}`);
  const again = useWork(`schedule-again/${s.goalId}`);
  const show = useWork(`schedule-show/${s.goalId}`);
  const busy = s.state === "ladders" || s.state === "planning";
  const retry = (
    <>
      <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.planScheduleAgain(s.goalId))}>
        Plan again
      </WorkButton>
      {again.error !== null && <WorkError>{again.error}</WorkError>}
    </>
  );
  const daysLeft = s.days.length;
  const unreachable = s.unreachable.includes(s.level);
  return (
    <article ref={root} id="selected-schedule" className="schedule-card" data-sched={s.color} aria-label={`The schedule for ${s.goalName}`}>
      <header className="schedule-card-head" data-destination="schedule">
        <div>
          <h3 className="schedule-goal">{s.goalName}</h3>
          <p className="schedule-when muted">
            {dayName(s.dueDate)}
            {daysLeft > 0 && ` · ${daysLeft} study ${daysLeft === 1 ? "day" : "days"} left, today counted`}
          </p>
        </div>
        <div className="schedule-card-tools">
          <ColourChoice schedule={s} />
          <WorkButton className="quiet small" working={show.working} workingLabel="…" tick={false} onClick={() => void show.run(() => window.otto.showPracticeSchedule(s.shown ? null : s.goalId))}>
            {s.shown ? "Hide from the lists" : "Show on the lists"}
          </WorkButton>
          {show.error !== null && <WorkError>{show.error}</WorkError>}
          <HelpTip place="below-end" label="About: Show on the lists" tip="Shown, the schedule's next skill is lifted to the top of its Practice list, with a soft glow in this schedule's colour." />
        </div>
      </header>

      {busy && (
        <p className="schedule-working" role="status">
          <LoaderCircle {...ICON} size={16} className="spin" />
          <span>
            {s.state === "ladders"
              ? `Planning practice ladders${s.waitingSections.length > 0 ? ` for ${s.waitingSections.join(", ")}` : ""}. This can take a few minutes.`
              : "Planning your schedule. This can take a few minutes."}
            {s.replanning && " The old plan stays below until then."}
          </span>
        </p>
      )}
      {s.state === "failed" ? (
        <RetryBanner target="schedule-failure" text={s.failure ?? "The schedule could not be planned."}>{retry}</RetryBanner>
      ) : s.stale && !busy && (
        <div className="practice-notice">
          <p>The goal's skills or their ladders have changed. This schedule may leave something out.</p>
          {retry}
        </div>
      )}

      {s.recommended !== null && (
        <>
          {s.summary !== "" && <p className="schedule-summary">{s.summary}</p>}
          <LevelChoice schedule={s} recommended={s.recommended} />
          {(!unreachable || s.recommended[s.level] > 0) && <MinutesChoice schedule={s} recommended={s.recommended[s.level]} />}
          {s.wontFit.length > 0 && (
            <div className="schedule-wont-fit" data-destination="wont-fit">
              <p>
                <b>
                  {s.minutesPerDay ? `At ${minutesText(s.minutesPerDay)} a day, this does not fit before ${dayName(s.dueDate)}` : `Work that does not fit before ${dayName(s.dueDate)}`}
                </b>
              </p>
              <ul>
                {s.wontFit.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
              {!unreachable && s.recommended[s.level] > (s.minutesPerDay ?? 0) && <p className="muted">At {minutesText(s.recommended[s.level])} a day it all fits.</p>}
            </div>
          )}
          {s.leftOut.length > 0 && (
            <ul className="schedule-left-out">
              {s.leftOut.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <DayList schedule={s} today={today} onPractise={onPractise} blocked={blocked} onLesson={onLesson} />
        </>
      )}

      <footer className="schedule-card-foot">
        {s.state !== "failed" && !s.stale && !busy && retry}
        <RemoveSchedule goalId={s.goalId} />
      </footer>
    </article>
  );
}

/** The schedule's colour, from the six: its card, the glow on its next skill, the bar on its rows and its pulsing rungs all take it. */
function ColourChoice({ schedule: s }: { schedule: PracticeScheduleView }) {
  const [problem, setProblem] = useState<string | null>(null);
  const id = `schedule-${s.goalId}-colour`;
  return (
    <span className="schedule-colour">
      <span className="schedule-swatch" aria-hidden="true" />
      <label htmlFor={id}>Colour</label>
      <select id={id} value={s.color} onChange={(e) => void window.otto.setScheduleColor(s.goalId, e.target.value as ScheduleColor).then((r) => setProblem(r.ok ? null : r.reason))}>
        {SCHEDULE_COLORS.map((c) => (
          <option key={c} value={c}>
            {SCHEDULE_COLOR_LABEL[c]}
          </option>
        ))}
      </select>
      {problem !== null && <WorkError>{problem}</WorkError>}
    </span>
  );
}

/** The three levels, each with the minutes a day it needs. Picking one sets the goal's level and goes back to its recommended minutes. */
function LevelChoice({ schedule: s, recommended }: { schedule: PracticeScheduleView; recommended: Record<GoalLevel, number> }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <fieldset className="schedule-levels">
      <legend>How well prepared do you want to be?</legend>
      <div className="schedule-level-choice">
        {GOAL_LEVELS.map((l) => (
          <label key={l} className={`schedule-level${s.level === l ? " chosen" : ""}`}>
            <input
              type="radio"
              name={`schedule-${s.goalId}-level`}
              value={l}
              checked={s.level === l}
              onChange={() => void window.otto.setScheduleLevel(s.goalId, l).then((r) => setProblem(r.ok ? null : r.reason))}
            />
            <span>
              <b>{GOAL_LEVEL_INFO[l].label}</b>
              <span className="schedule-level-minutes">{s.unreachable.includes(l) ? `Does not fit before ${dayName(s.dueDate)}` : `about ${minutesText(recommended[l])} a day`}</span>
              <span className="muted">{LEVEL_MEANING[l]}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="schedule-hint muted">This is the goal's own level, so Review aims for it too.</p>
      {problem !== null && <WorkError>{problem}</WorkError>}
    </fieldset>
  );
}

/** The minutes a day: the level's recommendation until the user types their own; a number outside 1 to 1440 is refused, never cut. */
function MinutesChoice({ schedule: s, recommended }: { schedule: PracticeScheduleView; recommended: number }) {
  const saved = String(s.minutesPerDay ?? recommended);
  const [text, setText] = useState(saved);
  const [problem, setProblem] = useState<string | null>(null);
  const restore = (): void => {
    setText(saved);
    setProblem(null);
  };
  useEffect(restore, [saved, s.level]);
  const commit = (): void => {
    const minutes = Number(text);
    if (text.trim() === "" || minutes === Number(saved)) return restore();
    if (!Number.isInteger(minutes) || minutes < SCHEDULE_MINUTES_MIN || minutes > SCHEDULE_MINUTES_MAX) {
      setProblem(`Type a whole number of minutes from ${SCHEDULE_MINUTES_MIN} to ${SCHEDULE_MINUTES_MAX}.`);
      return;
    }
    void window.otto.setScheduleMinutes(s.goalId, minutes).then((r) => setProblem(r.ok ? null : r.reason));
  };
  return (
    <div className="schedule-minutes">
      <label htmlFor={`schedule-${s.goalId}-minutes`}>Practice a day</label>
      <input
        id={`schedule-${s.goalId}-minutes`}
        type="number"
        inputMode="numeric"
        min={SCHEDULE_MINUTES_MIN}
        max={SCHEDULE_MINUTES_MAX}
        step={1}
        value={text}
        aria-invalid={problem !== null}
        onChange={(e) => {
          setText(e.target.value);
          setProblem(null);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") restore();
        }}
      />
      <span>minutes</span>
      {s.minutesChanged ? (
        <button type="button" className="quiet small" onClick={() => void window.otto.setScheduleMinutes(s.goalId, null).then((r) => setProblem(r.ok ? null : r.reason))}>
          Back to {minutesText(recommended)} a day
        </button>
      ) : (
        <span className="muted">{s.unreachable.includes(s.level) ? "for the work available before the date" : `recommended for ${GOAL_LEVEL_INFO[s.level].label}`}</span>
      )}
      {problem !== null && <WorkError>{problem}</WorkError>}
    </div>
  );
}

/**
 * The rows of the day list, each the places of its first and its last day. Days with nothing planned that follow one another share one row,
 * so the days with work stay easy to find; today and the day before the goal always have a row of their own.
 */
export function dayRuns(days: readonly Pick<ScheduleDay, "day" | "topics">[], today: string): [number, number][] {
  const runs: [number, number][] = [];
  const joins = (i: number): boolean => days[i]?.topics.length === 0 && days[i]?.day !== today && i !== days.length - 1;
  days.forEach((_, i) => {
    const before = runs.at(-1);
    if (before !== undefined && joins(i) && joins(i - 1)) before[1] = i;
    else runs.push([i, i]);
  });
  return runs;
}

/** Today and each day after it to the day before the goal, with the topics of each. Today's next step can be started from here. */
function DayList({ schedule: s, today, onPractise, blocked, onLesson }: { schedule: PracticeScheduleView; today: string; onPractise: (entryId: number) => void; blocked: (entryId: number) => string | null; onLesson: (noteId: string, title: string, courseCode?: string) => void }) {
  const tomorrow = s.days[1]?.day;
  const last = s.days.length - 1;
  // The next step is marked once, on the first topic that is it: a skill climbed over several days shows on each of them.
  const isNext = (t: ScheduleTopic): boolean => s.next !== null && s.next.entryId === t.entryId && (s.next.kind === "lesson") === (t.kind === "lesson") && !t.done;
  const dayOfNext = s.days.findIndex((d) => d.topics.some(isNext));
  const marked: [number, number] | null = dayOfNext < 0 ? null : [dayOfNext, (s.days[dayOfNext] as ScheduleDay).topics.findIndex(isNext)];
  // Name the class once, beside the first rungs of the skill. A skill with no day
  // before the goal still needs its date and Start button beside the shortfall.
  const unplaced = new Map(s.waitingForClass.map((w) => [w.entryId, w]));
  const waits = new Map<ScheduleTopic, ScheduleWait["topic"]>();
  for (const day of s.days) for (const t of day.topics) {
    const wait = unplaced.get(t.entryId);
    if (t.kind !== "skill" || !wait) continue;
    waits.set(t, wait.topic);
    unplaced.delete(t.entryId);
  }
  return (
    <section className="schedule-days" aria-label="Day by day">
      {unplaced.size > 0 && (
        <ul className="schedule-topics" aria-label="Waiting to join New">
          {[...unplaced.values()].map(({ entryId, title, topic }) => (
            <li key={entryId} className="schedule-topic">
              <span className="schedule-topic-text">
                <span className="schedule-topic-name">{title}</span>
                <span className="schedule-topic-meta">{classWaitText(topic)}</span>
              </span>
              <StartTopic subject={topic.subject} topicId={topic.id} />
            </li>
          ))}
        </ul>
      )}
      <h4 className="schedule-days-title">Day by day</h4>
      <ol className="schedule-day-list">
        {dayRuns(s.days, today).map(([i, end]) => {
          const d = s.days[i] as ScheduleDay;
          const label = dayLabel(d.day, today, tomorrow);
          return (
            <DayRow key={d.day} day={d} waits={waits} label={end === i ? label : `${label} to ${dayName((s.days[end] as ScheduleDay).day)}`} eve={i === last && last > 0} nextTopic={marked !== null && marked[0] === i ? marked[1] : null} onPractise={onPractise} blocked={blocked} onLesson={onLesson} />
          );
        })}
      </ol>
    </section>
  );
}

function DayRow({
  day,
  waits,
  label,
  eve,
  nextTopic,
  onPractise,
  blocked,
  onLesson,
}: {
  day: ScheduleDay;
  waits: ReadonlyMap<ScheduleTopic, ScheduleWait["topic"]>;
  label: string;
  eve: boolean;
  nextTopic: number | null;
  onPractise: (entryId: number) => void;
  blocked: (entryId: number) => string | null;
  onLesson: (noteId: string, title: string, courseCode?: string) => void;
}) {
  return (
    <li className="schedule-day" data-today={label === "Today"} data-destination={label === "Today" ? "today" : undefined}>
      <p className="schedule-day-head">
        <span className="schedule-day-name">{label}</span>
        {eve && <span className="muted"> · the day before, kept light</span>}
        <span className="schedule-day-minutes">{day.topics.length === 0 ? "nothing planned" : `~${minutesText(day.minutes)}`}</span>
      </p>
      {day.topics.length > 0 && (
        <ul className="schedule-topics">
          {day.topics.map((t, i) => {
            const next = i === nextTopic;
            const wait = waits.get(t);
            const reason = next && t.kind !== "lesson" ? blocked(t.entryId) : null;
            return (
              <li key={`${t.kind}-${t.entryId}-${i}`} className="schedule-topic" data-done={t.done} data-next={next}>
                <span className="schedule-topic-mark" aria-hidden="true">
                  {t.done ? <Check {...ICON} size={14} /> : null}
                </span>
                <span className="schedule-topic-text">
                  <span className="schedule-topic-name">
                    {t.kind === "lesson" ? `Lesson: ${t.title}` : t.title}
                    {t.kind === "capstone" && <span className="chip">capstone</span>}
                  </span>
                  <span className="schedule-topic-meta">
                    {t.kind === "lesson" ? t.lessonDepth ?? "Learn" : rungsText(t)} · ~{minutesText(t.minutes)} · {t.why}
                  </span>
                  {reason !== null && <span className="schedule-topic-meta">{reason}</span>}
                  {wait && <span className="schedule-topic-meta">{classWaitText(wait)}</span>}
                </span>
                {wait && <StartTopic subject={wait.subject} topicId={wait.id} />}
                {next &&
                  (t.kind === "lesson" && t.noteId !== null ? (
                    <button type="button" className="primary schedule-go" onClick={() => onLesson(t.noteId as string, t.title, t.lessonSubject)}>
                      Take the lesson
                    </button>
                  ) : (
                    <button type="button" className="primary schedule-go" disabled={reason !== null} onClick={() => onPractise(t.entryId)}>
                      Start
                    </button>
                  ))}
                {t.done && <span className="visually-hidden">(done)</span>}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

// ---- Making a schedule ------------------------------------------------------------------------------------------------------------

function MakeSchedule({ view, onMade, onCancel }: { view: PracticeSchedulesView; onMade: (goalId: number) => void; onCancel: (() => void) | undefined }) {
  const [draft, setDraft] = useLasting<{ id: number; level: GoalLevel } | null>("practice/schedule-draft", null);
  const goal = view.goalsWithout.find((g) => g.id === draft?.id) ?? view.goalsWithout[0];
  const goalId = goal?.id ?? null;
  const level = draft?.id === goalId ? draft.level : goal?.level ?? "strong";
  const make = useWork("schedule-make");
  return (
    <section className="schedule-make" aria-labelledby="schedule-make-title">
      <h3 id="schedule-make-title" className="schedule-goal">
        New schedule
      </h3>
      <fieldset className="schedule-levels">
        <legend>For which goal?</legend>
        <div className="schedule-goal-choice">
          {view.goalsWithout.map((g) => (
            <label key={g.id} className={`schedule-level${goalId === g.id ? " chosen" : ""}`}>
              <input
                type="radio"
                name="schedule-goal"
                value={g.id}
                checked={goalId === g.id}
                onChange={() => setDraft({ id: g.id, level: g.level })}
              />
              <span>
                <b>{g.name}</b>
                <span className="muted">
                  {dayName(g.dueDate)} · {g.daysLeft} study {g.daysLeft === 1 ? "day" : "days"} left
                  {g.sectionsToPlan > 0 && ` · ${g.sectionsToPlan} ${g.sectionsToPlan === 1 ? "section" : "sections"} to plan first`}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="schedule-levels">
        <legend>How well prepared do you want to be?</legend>
        <div className="schedule-level-choice">
          {GOAL_LEVELS.map((l) => (
            <label key={l} className={`schedule-level${level === l ? " chosen" : ""}`}>
              <input type="radio" name="schedule-make-level" value={l} checked={level === l} onChange={() => goalId !== null && setDraft({ id: goalId, level: l })} />
              <span>
                <b>{GOAL_LEVEL_INFO[l].label}</b>
                <span className="muted">{LEVEL_MEANING[l]}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="schedule-hint muted">This sets the goal's level for both Practice and Review.</p>
      </fieldset>
      <div className="schedule-make-foot action-row">
        {onCancel !== undefined && (
          <button type="button" className="quiet" disabled={make.working} onClick={() => {
            setDraft(null);
            onCancel();
          }}>
            Cancel
          </button>
        )}
        <WorkButton
          className="primary"
          working={make.working}
          workingLabel="Starting…"
          tick={false}
          disabled={goalId === null}
          onClick={() =>
            goalId !== null &&
            void make.run(async () => {
              const result = await window.otto.makePracticeSchedule(goalId, level);
              if (result.ok) {
                setDraft(null);
                onMade(goalId);
              }
              return result;
            })
          }
        >
          Create schedule
        </WorkButton>
      </div>
      {make.error !== null && <WorkError>{make.error}</WorkError>}
    </section>
  );
}

// ---- The archive ------------------------------------------------------------------------------------------------------------------

/** The schedules whose goal's day has come, newest first: each with how far its skills got. They leave the cards by themselves. */
export function ScheduleArchive({ view }: { view: PracticeSchedulesView }): ReactElement {
  return (
    <section className="schedules" aria-labelledby="archive-title">
      <h2 id="archive-title" className="practice-list-title">
        Schedule archive
        <HelpTip label="About: the schedule archive" tip="Schedules move here on the day of the goal. The goal and your practice stay as they are." />
      </h2>
      {view.archived.length === 0 ? (
        <PageMessage title="No schedule has ended yet." />
      ) : (
        <ul className="schedule-archive">
          {view.archived.map((a) => (
            <ArchivedRow key={a.goalId} schedule={a} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ArchivedRow({ schedule: a }: { schedule: ArchivedSchedule }) {
  const level = GOAL_LEVEL_INFO[a.level].label;
  const date = dateOf(a.dueDate)?.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return (
    <li className="schedule-archived" data-sched={a.color}>
      <span className="schedule-swatch" aria-hidden="true" />
      <span className="schedule-archived-text">
        <span className="schedule-archived-name">{a.goalName}</span>
        <span className="muted">
          {date ?? "No date"} · {level}
          {a.total > 0 && ` · ${a.reached} of ${a.total} ${a.total === 1 ? "skill" : "skills"} reached the target rung`}
        </span>
      </span>
      <RemoveSchedule goalId={a.goalId} archived />
    </li>
  );
}

function RemoveSchedule({ goalId, archived = false }: { goalId: number; archived?: boolean }) {
  const removal = useRemoveAsk();
  const remove = useWork(`schedule-remove/${goalId}`);
  if (!removal.asking) {
    return (
      <button ref={removal.opener} type="button" className="quiet small" onClick={removal.ask}>
        {archived ? "Remove" : "Remove the schedule"}
      </button>
    );
  }
  return (
    <RemoveAsk
      question={`${archived ? "Remove it from the archive?" : "Remove this schedule?"} The goal stays.`}
      working={remove.working}
      error={remove.error}
      onKeep={removal.keep}
      onRemove={() => void remove.run(() => window.otto.removePracticeSchedule(goalId))}
    />
  );
}

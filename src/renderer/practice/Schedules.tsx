// Practice schedules on the Practice page (M29.7): how the user prepares for an exam, for interviews, or for another day. One at a time is
// shown on the lists, picked with the schedule cards in the page's title row (ScheduleDeck.tsx). A shown schedule lifts its next skill's row
// to the top of its list with a soft glow around it, with the rungs to climb today pulsing, both in the schedule's own colour (one of six,
// picked at random when it is made and changed here). The schedules page holds each schedule: first the skills it covers, for the user to
// look over (ScheduleSkills.tsx), then its level, its minutes a day and its days, or the order alone when it has no day. The form makes a
// schedule and changes one (ScheduleForm.tsx). The archive holds the schedules whose day has come, or that the user ended.
import { readForWork, useLasting } from "../lasting.ts";
import { KIND_PRESETS } from "../../shared/goals.ts";
import { Check, LoaderCircle, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { useDestination } from "../banner-target.ts";
import { ICON } from "../icons.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { RetryBanner } from "../courses/RetryBanner.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { RemoveAsk, useRemoveAsk } from "../RemoveAsk.tsx";
import { LeavingPage, useStart } from "../started.ts";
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
import { ActButton, CAPSTONE, CardMarks, type Standing } from "./CardMarks.tsx";
import { useClassWait } from "./ClassWait.tsx";
import { LEVEL_MEANING } from "./ScheduleChoices.tsx";
import { ScheduleForm } from "./ScheduleForm.tsx";
import { OpenCourse, ScheduleSkills } from "./ScheduleSkills.tsx";
import "./schedule.css";

/** True when this window's preload has the schedules (a window opened before this build does not). */
export const hasSchedules = (): boolean => typeof window.otto?.getPracticeSchedules === "function";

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

/** "Thu 10 Dec"; a schedule with no day says so. */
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
  /** How an entry stands, and whether it can be started now. */
  standing: (entryId: number) => Standing;
  onLesson: (noteId: string, title: string, courseCode?: string) => void;
  /** A press started the plan of a schedule: the page the user came from is shown again. */
  onLeave: () => void;
}

/** The form and each schedule have their own place in Practice's scrolling panel. */
export function SchedulesPage({ view, openOn, startMaking, onSelect, onPractise, standing, onLesson, onLeave }: PageProps): ReactElement {
  const schedule = view.schedules.find((s) => s.goalId === (openOn ?? view.shownGoalId)) ?? view.schedules[0];
  const canMake = view.courses.some((c) => c.blocked === null);
  const making = canMake && (startMaking || !schedule);
  // With many schedules the row of tabs scrolls sideways: the chosen one is brought into view, also when another page chose it.
  const tabs = useRef<HTMLDivElement>(null);
  const chosen = making ? null : (schedule?.goalId ?? null);
  useEffect(() => {
    if (chosen !== null) tabs.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [chosen]);
  if (!schedule && !making) {
    return (
      <PageMessage title="No course has a skill to practise yet.">
        <p>A schedule needs a course with at least one idea at Apply.</p>
      </PageMessage>
    );
  }
  return (
    <section className="schedules" aria-labelledby="schedules-title">
      <h2 id="schedules-title" className="practice-list-title">Practice schedules</h2>
      {making ? (
        <ScheduleForm
          view={view}
          onDone={(goalId) => onSelect(goalId, false)}
          onCancel={schedule ? () => onSelect(schedule.goalId, false) : undefined}
        />
      ) : schedule && (
        <>
          {view.schedules.length > 1 && (
            <div ref={tabs} className="schedule-tabs top-bar" role="tablist" aria-label="Schedules">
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
                  {isBusy(s) && <span role="img" aria-label="Working" className="spinner" />}
                  {s.state === "failed" && <span className="plan-tab-failed">failed</span>}
                </button>
              ))}
            </div>
          )}
          <LeavingPage value={{ name: schedule.goalName, leave: onLeave }}>
            <ScheduleCard key={schedule.goalId} view={view} schedule={schedule} onPractise={onPractise} standing={standing} onLesson={onLesson} />
          </LeavingPage>
          {canMake && (
            <p>
              <button type="button" className="quiet" onClick={() => onSelect(schedule.goalId, true)}>Create new schedule</button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** What a schedule waits for whose course has no confirmed plan yet. The plan may still be being made, so this asks for nothing: the course's own banner does. */
export const waitsForPlan = (s: Pick<PracticeScheduleView, "waitingCourses">): string => `This schedule waits for the course plan of ${s.waitingCourses.map((c) => c.name).join(" and ")}.`;

/** True while a call of the schedule's works on it. */
export const isBusy = (s: PracticeScheduleView): boolean => s.state === "reading" || s.state === "ladders" || s.state === "planning";

/** What the schedule's own work is, while it runs. */
function workingLine(s: PracticeScheduleView): string {
  if (s.state === "reading") return "Reading what it covers…";
  const line = s.state === "ladders" ? `Planning practice ladders${s.waitingSections.length > 0 ? ` for ${s.waitingSections.join(", ")}` : ""}. This can take a few minutes.` : "Planning your schedule. This can take a few minutes.";
  return s.replanning ? `${line} The old plan stays below until then.` : line;
}

interface CardProps {
  view: PracticeSchedulesView;
  schedule: PracticeScheduleView;
  onPractise: (entryId: number) => void;
  standing: (entryId: number) => Standing;
  onLesson: (noteId: string, title: string, courseCode?: string) => void;
}

/** What the card shows of a schedule: its plan, the skills it covers, or the form with what the user said of it. */
type CardPart = "plan" | "skills" | "form";

/** One schedule: what it is for and where it stands, then the skills to look over, or its plan. */
function ScheduleCard({ view, schedule: s, onPractise, standing, onLesson }: CardProps) {
  const root = useDestination<HTMLElement>(`schedule/${s.goalId}`);
  const again = useStart(`schedule-again/${s.goalId}`);
  const show = useWork(`schedule-show/${s.goalId}`);
  const [part, setPart] = useLasting<CardPart>(`practice/schedule/${s.goalId}/part`, "plan");
  const busy = isBusy(s);
  const planned = s.recommended !== null || s.order.length > 0 || s.state === "ready";
  if (part === "form") return <ScheduleForm view={view} schedule={s} onDone={() => setPart("plan")} onCancel={() => setPart("plan")} />;
  const looking = !busy && (s.state === "look" || (part === "skills" && s.state !== "waiting"));
  const retry = (
    <>
      <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} disabled={s.planBlocked !== null} onClick={() => void again.start("schedule", () => window.otto.planPracticeSchedule(s.goalId))}>
        Plan again
      </WorkButton>
      {again.error !== null && <WorkError>{again.error}</WorkError>}
    </>
  );
  const daysLeft = s.days.length;
  return (
    <article ref={root} id="selected-schedule" className="schedule-card" data-sched={s.color} aria-label={`The schedule for ${s.goalName}`}>
      <header className="schedule-card-head" data-destination="schedule">
        <div>
          <h3 className="schedule-goal">{s.goalName}</h3>
          <p className="schedule-when muted">
            {KIND_PRESETS[s.kind].label} · {dayName(s.dueDate)}
            {daysLeft > 0 && ` · ${daysLeft} study ${daysLeft === 1 ? "day" : "days"} left, today counted`}
          </p>
        </div>
        <div className="schedule-card-tools">
          <ColourChoice schedule={s} />
          {planned && (
            <>
              <WorkButton className="quiet small" working={show.working} workingLabel="…" tick={false} onClick={() => void show.run(() => window.otto.showPracticeSchedule(s.shown ? null : s.goalId))}>
                {s.shown ? "Hide from the lists" : "Show on the lists"}
              </WorkButton>
              {show.error !== null && <WorkError>{show.error}</WorkError>}
              <HelpTip place="below-end" label="About: Show on the lists" tip="Shown, the schedule's next skill is lifted to the top of its Practice list, with a soft glow in this schedule's colour." />
            </>
          )}
        </div>
      </header>

      {busy && (
        <p className="schedule-working" role="status">
          <LoaderCircle {...ICON} size={16} className="spin" />
          <span>{workingLine(s)}</span>
        </p>
      )}
      {s.state === "waiting" && (
        <div className="practice-notice">
          <p>{waitsForPlan(s)}</p>
          {s.waitingCourses.map((c) => (
            <OpenCourse key={c.code} code={c.code} name={s.waitingCourses.length > 1 ? c.name : "the plan"} what="plan" />
          ))}
        </div>
      )}
      {s.state === "failed" ? (
        <RetryBanner target="schedule-failure" text={s.failure ?? "The schedule could not be planned."}>{retry}</RetryBanner>
      ) : s.stale && !busy && !looking && (
        <div className="practice-notice">
          <p>The skills it covers or their ladders have changed. This schedule may leave something out.</p>
          {retry}
        </div>
      )}

      {looking ? (
        <ScheduleSkills schedule={s} onBack={s.state === "look" ? undefined : () => setPart("plan")} onPlanned={() => setPart("plan")} />
      ) : planned && (
        <PlanOf schedule={s} today={view.today} onPractise={onPractise} standing={standing} onLesson={onLesson} />
      )}

      <footer className="schedule-card-foot">
        <button type="button" className="quiet small" disabled={busy} onClick={() => setPart("form")}>
          Change what it is for
        </button>
        {!looking && s.state !== "waiting" && s.state !== "reading" && (
          <button type="button" className="quiet small" disabled={busy} onClick={() => setPart("skills")}>
            Skills it covers ({s.skillCount})
          </button>
        )}
        {s.state === "ready" && !s.stale && !looking && retry}
        {planned && <EndSchedule schedule={s} />}
        <RemoveSchedule goalId={s.goalId} />
      </footer>
    </article>
  );
}

/** A schedule's plan: the level and the minutes, what does not fit, and its days. Without a day: the level and the order to work in. */
function PlanOf({ schedule: s, today, onPractise, standing, onLesson }: { schedule: PracticeScheduleView; today: string } & Pick<CardProps, "onPractise" | "standing" | "onLesson">) {
  const unreachable = s.unreachable.includes(s.level);
  const recommended = s.recommended?.[s.level] ?? 0;
  return (
    <>
      {s.summary !== "" && <p className="schedule-summary">{s.summary}</p>}
      <LevelChoice schedule={s} />
      {s.recommended !== null && (!unreachable || recommended > 0) && <MinutesChoice schedule={s} recommended={recommended} />}
      {s.wontFit.length > 0 && (
        <div className="schedule-wont-fit" data-destination="wont-fit">
          <p>
            <b>{s.minutesPerDay ? `At ${minutesText(s.minutesPerDay)} a day, this does not fit before ${dayName(s.dueDate)}` : `Work that does not fit before ${dayName(s.dueDate)}`}</b>
          </p>
          <ul>
            {s.wontFit.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
          {!unreachable && recommended > (s.minutesPerDay ?? 0) && <p className="muted">At {minutesText(recommended)} a day it all fits.</p>}
        </div>
      )}
      {s.leftOut.length > 0 && (
        <ul className="schedule-left-out">
          {s.leftOut.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {s.dueDate === "" ? <OrderList schedule={s} onPractise={onPractise} standing={standing} onLesson={onLesson} /> : <DayList schedule={s} today={today} onPractise={onPractise} standing={standing} onLesson={onLesson} />}
    </>
  );
}

/** The order of a schedule with no day: everything still to do, the next of it first. */
function OrderList({ schedule: s, onPractise, standing, onLesson }: { schedule: PracticeScheduleView } & Pick<CardProps, "onPractise" | "standing" | "onLesson">) {
  const waits = new Map(s.waitingForClass.map((w) => [w.entryId, w.topic]));
  if (s.order.length === 0) return <p>Everything on this schedule is done.</p>;
  return (
    <section className="schedule-days" aria-label="In order" data-destination="today">
      <h4 className="schedule-days-title">In order</h4>
      <ul className="schedule-topics">
        {s.order.map((t, i) => (
          <TopicRow key={`${t.kind}-${t.entryId}-${i}`} topic={t} timed={false} wait={t.kind === "skill" ? waits.get(t.entryId) ?? null : null} next={i === 0} onPractise={onPractise} standing={standing} onLesson={onLesson} />
        ))}
      </ul>
    </section>
  );
}

/** Ends a schedule before its day, or one with no day: it moves to the archive, where it can be brought back. */
function EndSchedule({ schedule: s }: { schedule: PracticeScheduleView }) {
  const end = useWork(`schedule-end/${s.goalId}`);
  return (
    <>
      <WorkButton className="quiet small" working={end.working} workingLabel="Ending…" tick={false} onClick={() => void end.run(() => window.otto.endPracticeSchedule(s.goalId, true))}>
        {s.dueDate === "" ? "End this schedule" : "End it early"}
      </WorkButton>
      {end.error !== null && <WorkError>{end.error}</WorkError>}
    </>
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

/** The three levels, each with the minutes a day it needs when there is a day. Picking one goes back to its recommended minutes. */
function LevelChoice({ schedule: s }: { schedule: PracticeScheduleView }) {
  const { recommended } = s;
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <fieldset className="choice-set">
      <legend>How well prepared do you want to be?</legend>
      <div className="choice-cards">
        {GOAL_LEVELS.map((l) => (
          <label key={l} className={`choice-card${s.level === l ? " chosen" : ""}`}>
            <input
              type="radio"
              name={`schedule-${s.goalId}-level`}
              value={l}
              checked={s.level === l}
              onChange={() => void window.otto.setScheduleLevel(s.goalId, l).then((r) => setProblem(r.ok ? null : r.reason))}
            />
            <span>
              <b>{GOAL_LEVEL_INFO[l].label}</b>
              {recommended !== null && <span className="schedule-level-minutes">{s.unreachable.includes(l) ? `Does not fit before ${dayName(s.dueDate)}` : `about ${minutesText(recommended[l])} a day`}</span>}
              <span className="muted">{LEVEL_MEANING[l]}</span>
            </span>
          </label>
        ))}
      </div>
      {recommended !== null && <p className="schedule-hint muted">Review aims for this level too, until {dayName(s.dueDate)}.</p>}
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

/** Today and each day after it to the day before its date, with the topics of each. Today's next step can be started from here. */
function DayList({ schedule: s, today, onPractise, standing, onLesson }: { schedule: PracticeScheduleView; today: string; onPractise: (entryId: number) => void; standing: (entryId: number) => Standing; onLesson: (noteId: string, title: string, courseCode?: string) => void }) {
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
          {[...unplaced.values()].map((w) => (
            <UnplacedRow key={w.entryId} wait={w} />
          ))}
        </ul>
      )}
      <h4 className="schedule-days-title">Day by day</h4>
      <ol className="schedule-day-list">
        {dayRuns(s.days, today).map(([i, end]) => {
          const d = s.days[i] as ScheduleDay;
          const label = dayLabel(d.day, today, tomorrow);
          return (
            <DayRow key={d.day} day={d} waits={waits} label={end === i ? label : `${label} to ${dayName((s.days[end] as ScheduleDay).day)}`} eve={i === last && last > 0} nextTopic={marked !== null && marked[0] === i ? marked[1] : null} onPractise={onPractise} standing={standing} onLesson={onLesson} />
          );
        })}
      </ol>
    </section>
  );
}

/** A skill that no day before the goal can hold, since its class covers it too late. */
function UnplacedRow({ wait }: { wait: ScheduleWait }) {
  const { mark, act } = useClassWait(wait.topic);
  return (
    <li className="schedule-topic">
      <span className="schedule-topic-text">
        <span className="schedule-topic-name">{wait.title}</span>
      </span>
      <CardMarks marks={{ state: mark }} act={act} />
    </li>
  );
}

function DayRow({
  day,
  waits,
  label,
  eve,
  nextTopic,
  onPractise,
  standing,
  onLesson,
}: {
  day: ScheduleDay;
  waits: ReadonlyMap<ScheduleTopic, ScheduleWait["topic"]>;
  label: string;
  eve: boolean;
  nextTopic: number | null;
  onPractise: (entryId: number) => void;
  standing: (entryId: number) => Standing;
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
          {day.topics.map((t, i) => (
            <TopicRow key={`${t.kind}-${t.entryId}-${i}`} topic={t} wait={waits.get(t) ?? null} next={i === nextTopic} onPractise={onPractise} standing={standing} onLesson={onLesson} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** One topic of a day: its name, what the day asks of it, and its marks as on the skill's card. The next one has the button that starts it. */
function TopicRow({
  topic: t,
  timed = true,
  wait,
  next,
  onPractise,
  standing,
  onLesson,
}: {
  topic: ScheduleTopic;
  /** False in a schedule with no day, which counts no minutes. */
  timed?: boolean;
  wait: ScheduleWait["topic"] | null;
  next: boolean;
  onPractise: (entryId: number) => void;
  standing: (entryId: number) => Standing;
  onLesson: (noteId: string, title: string, courseCode?: string) => void;
}) {
  const forClass = useClassWait(wait);
  const stands: Standing = next && t.kind !== "lesson" ? standing(t.entryId) : { mark: null, blocked: false };
  return (
    <li className="schedule-topic" data-done={t.done} data-next={next}>
      <span className="schedule-topic-mark" aria-hidden="true">
        {t.done ? <Check {...ICON} size={14} /> : null}
      </span>
      <span className="schedule-topic-text">
        <span className="schedule-topic-name">{t.kind === "lesson" ? `Lesson: ${t.title}` : t.title}</span>
        <span className="schedule-topic-meta">
          {t.kind === "lesson" ? t.lessonDepth ?? "Learn" : rungsText(t)}
          {timed && ` · ~${minutesText(t.minutes)}`} · {t.why}
        </span>
      </span>
      <CardMarks marks={{ kind: t.kind === "capstone" ? CAPSTONE : null, state: forClass.mark ?? stands.mark }} act={forClass.act} />
      {next &&
        (t.kind === "lesson" && t.noteId !== null ? (
          <button type="button" className="primary schedule-go" onClick={() => onLesson(t.noteId as string, t.title, t.lessonSubject)}>
            Take the lesson
          </button>
        ) : (
          <button type="button" className="primary schedule-go" disabled={stands.blocked} onClick={() => onPractise(t.entryId)}>
            Start
          </button>
        ))}
      {t.done && <span className="visually-hidden">(done)</span>}
    </li>
  );
}

// ---- The archive ------------------------------------------------------------------------------------------------------------------

/** The schedules whose day has come or that the user ended, newest first: each with how far its skills got. They leave the cards by themselves. */
export function ScheduleArchive({ view }: { view: PracticeSchedulesView }): ReactElement {
  return (
    <section className="schedules" aria-labelledby="archive-title">
      <h2 id="archive-title" className="practice-list-title">
        Schedule archive
        <HelpTip label="About: the schedule archive" tip="A schedule moves here on its day, or when you end it. Your practice stays as it is." />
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
      {a.canBringBack && <BringBack goalId={a.goalId} />}
      <RemoveSchedule goalId={a.goalId} archived />
    </li>
  );
}

function BringBack({ goalId }: { goalId: number }) {
  const back = useWork(`schedule-back/${goalId}`);
  return (
    <>
      <WorkButton className="quiet small" working={back.working} workingLabel="…" tick={false} onClick={() => void back.run(() => window.otto.endPracticeSchedule(goalId, false))}>
        Bring back
      </WorkButton>
      {back.error !== null && <WorkError>{back.error}</WorkError>}
    </>
  );
}

function RemoveSchedule({ goalId, archived = false }: { goalId: number; archived?: boolean }) {
  const removal = useRemoveAsk();
  const remove = useWork(`schedule-remove/${goalId}`);
  if (!removal.asking) {
    if (archived) return <ActButton opener={removal.opener} act={{ icon: Trash2, tip: "Remove this schedule for good. Your practice stays.", onPress: removal.ask }} />;
    return (
      <button ref={removal.opener} type="button" className="quiet small" onClick={removal.ask}>
        Remove the schedule
      </button>
    );
  }
  return (
    <RemoveAsk
      question="Remove this schedule for good? Your practice stays."
      working={remove.working}
      error={remove.error}
      onKeep={removal.keep}
      onRemove={() => void remove.run(() => window.otto.removePracticeSchedule(goalId))}
    />
  );
}

// Practice schedules on the Practice page (M29.7). A schedule belongs to one goal with a date; one at a time is shown on the lists, picked
// with the schedule cards in the page's title row (ScheduleDeck.tsx). A shown schedule lifts its next skill's row to the top of its list
// with a soft glow around it, with the rungs to climb today pulsing, both in the schedule's own colour (one of six, picked at random when
// it is made and changed here). The schedules page holds each
// schedule with its colour, level, minutes a day and days, and the form that makes a new one; the archive holds the schedules whose
// goal's day has come.
import { readForWork } from "../lasting.ts";
import { Check, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { useDestination } from "../banner-target.ts";
import { ICON } from "../icons.tsx";
import { HelpTip } from "../HelpTip.tsx";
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
  onPractise: (entryId: number) => void;
  /** Why an entry cannot be started now; null when it can. */
  blocked: (entryId: number) => string | null;
  onLesson: (noteId: string, title: string, courseCode?: string) => void;
}

/** Every schedule (one open at a time, picked by its goal), then the form for a new one. */
export function SchedulesPage({ view, openOn, startMaking, onPractise, blocked, onLesson }: PageProps): ReactElement {
  const [picked, setPicked] = useState<number | null>(openOn ?? view.shownGoalId ?? view.schedules[0]?.goalId ?? null);
  const [making, setMaking] = useState(startMaking || view.schedules.length === 0);
  const schedule = view.schedules.find((s) => s.goalId === picked) ?? view.schedules[0];
  // Opened to make a schedule, the form comes first, above the schedules already made.
  const form = view.goalsWithout.length > 0 && (making || view.schedules.length === 0) && (
    <MakeSchedule
      view={view}
      first={view.schedules.length === 0}
      onMade={(goalId) => {
        setPicked(goalId);
        setMaking(false);
      }}
      onCancel={view.schedules.length === 0 ? undefined : () => setMaking(false)}
    />
  );
  return (
    <section className="schedules" aria-labelledby="schedules-title">
      <div className="schedules-head">
        <h2 id="schedules-title" className="practice-list-title">
          Practice schedules
        </h2>
        {view.schedules.length > 1 && (
          <div className="schedule-tabs" role="tablist" aria-label="Schedules">
            {view.schedules.map((s) => (
              <button key={s.goalId} type="button" role="tab" data-sched={s.color} aria-selected={schedule?.goalId === s.goalId} className="schedule-tab" onClick={() => setPicked(s.goalId)}>
                <span className="schedule-swatch" aria-hidden="true" />
                {s.goalName}
              </button>
            ))}
          </div>
        )}
      </div>
      {startMaking && making && view.goalsWithout.length === 0 && view.schedules.length > 0 && (
        <p className="practice-notice">Every goal with a date ahead already has a schedule. Give another goal a date on the Goals page to make one for it.</p>
      )}
      {startMaking && form}
      {schedule !== undefined && <ScheduleCard key={schedule.goalId} schedule={schedule} today={view.today} onPractise={onPractise} blocked={blocked} onLesson={onLesson} />}
      {!startMaking && form}
      {view.goalsWithout.length > 0 && !making && view.schedules.length > 0 && (
        <p>
          <button type="button" className="quiet" onClick={() => setMaking(true)}>
            Make a schedule for another goal
          </button>
        </p>
      )}
      {view.schedules.length === 0 && view.goalsWithout.length === 0 && (
        <p className="muted">A schedule is made for a goal with a date that is still ahead. Give a goal a date on the Goals page, and set up Practice for its course.</p>
      )}
    </section>
  );
}

/** One schedule: its goal, where it stands, the level and minutes, what does not fit, and its days. */
function ScheduleCard({ schedule: s, today, onPractise, blocked, onLesson }: { schedule: PracticeScheduleView; today: string; onPractise: (entryId: number) => void; blocked: (entryId: number) => string | null; onLesson: (noteId: string, title: string, courseCode?: string) => void }) {
  const root = useDestination<HTMLElement>(`schedule/${s.goalId}`);
  const again = useWork(`schedule-again/${s.goalId}`);
  const show = useWork(`schedule-show/${s.goalId}`);
  const [removing, setRemoving] = useState(false);
  const busy = s.state === "ladders" || s.state === "planning";
  const daysLeft = s.days.length;
  const unreachable = s.unreachable.includes(s.level);
  return (
    <article ref={root} className="schedule-card" data-sched={s.color} aria-label={`The schedule for ${s.goalName}`}>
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
          <HelpTip place="below-end" label="About: Show on the lists" tip="Shown, the schedule's next skill is lifted to the top of its Practice list, with a soft glow in this schedule's colour." />
        </div>
      </header>

      {busy && (
        <p className="schedule-working" role="status">
          <LoaderCircle {...ICON} size={16} className="spin" />
          <span>
            {s.state === "ladders"
              ? `Planning the Practice ladders it needs first${s.waitingSections.length > 0 ? `: ${s.waitingSections.join(", ")}` : ""}. The schedule is planned once they are ready.`
              : "Planning your schedule. This can take a few minutes."}
            {s.replanning && " The old plan stays below until then."}
          </span>
        </p>
      )}
      {s.state === "failed" && s.failure !== null && (
        <div className="practice-problem schedule-failed" data-destination="schedule-failure" role="alert">
          <p>{s.failure}</p>
          <WorkButton className="small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.planScheduleAgain(s.goalId))}>
            Plan again
          </WorkButton>
        </div>
      )}
      {s.stale && !busy && (
        <div className="practice-notice">
          <p>The goal's skills or their ladders changed since this plan was made, so it may leave something out.</p>
          <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.planScheduleAgain(s.goalId))}>
            Plan again
          </WorkButton>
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
        {s.state !== "failed" && !busy && (
          <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.planScheduleAgain(s.goalId))}>
            Plan again
          </WorkButton>
        )}
        {again.error !== null && <WorkError>{again.error}</WorkError>}
        {removing ? (
          <span className="schedule-remove-ask">
            Remove this schedule? The goal stays.
            <button type="button" className="quiet small danger-quiet" onClick={() => void window.otto.removePracticeSchedule(s.goalId)}>
              Remove
            </button>
            <button type="button" className="quiet small" onClick={() => setRemoving(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <button type="button" className="quiet small" onClick={() => setRemoving(true)}>
            Remove the schedule
          </button>
        )}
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
  const [text, setText] = useState(String(s.minutesPerDay ?? recommended));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => setText(String(s.minutesPerDay ?? recommended)), [s.minutesPerDay, recommended]);
  const commit = (): void => {
    const minutes = Number(text);
    if (text.trim() === "" || minutes === s.minutesPerDay) return;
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
        step={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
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
        {s.days.map((d, i) => (
          <DayRow key={d.day} day={d} waits={waits} label={dayLabel(d.day, today, tomorrow)} eve={i === last && last > 0} nextTopic={marked !== null && marked[0] === i ? marked[1] : null} onPractise={onPractise} blocked={blocked} onLesson={onLesson} />
        ))}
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
                  {wait && <span className="schedule-topic-meta">{classWaitText(wait)}</span>}
                </span>
                {wait && <StartTopic subject={wait.subject} topicId={wait.id} />}
                {next &&
                  (t.kind === "lesson" && t.noteId !== null ? (
                    <button type="button" className="primary schedule-go" onClick={() => onLesson(t.noteId as string, t.title, t.lessonSubject)}>
                      Take the lesson
                    </button>
                  ) : (
                    <button type="button" className="primary schedule-go" disabled={blocked(t.entryId) !== null} title={blocked(t.entryId) ?? undefined} onClick={() => onPractise(t.entryId)}>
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

function MakeSchedule({ view, first, onMade, onCancel }: { view: PracticeSchedulesView; first: boolean; onMade: (goalId: number) => void; onCancel: (() => void) | undefined }) {
  const [goalId, setGoalId] = useState<number | null>(view.goalsWithout[0]?.id ?? null);
  const goal = view.goalsWithout.find((g) => g.id === goalId);
  const [level, setLevel] = useState<GoalLevel>(goal?.level ?? "strong");
  const make = useWork("schedule-make");
  return (
    <section className="schedule-make" aria-labelledby="schedule-make-title">
      <h3 id="schedule-make-title" className="schedule-goal">
        {first ? "Make a practice schedule" : "Make another schedule"}
      </h3>
      <p className="muted schedule-make-intro">
        A schedule says which skills to practise on which day, in what order and up to which rung, so you are ready by the goal's date. The practice scheduler plans it;
        a section whose Practice ladders are not planned yet is planned first. It takes a few minutes.
      </p>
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
                onChange={() => {
                  setGoalId(g.id);
                  setLevel(g.level);
                }}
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
              <input type="radio" name="schedule-make-level" value={l} checked={level === l} onChange={() => setLevel(l)} />
              <span>
                <b>{GOAL_LEVEL_INFO[l].label}</b>
                <span className="muted">{LEVEL_MEANING[l]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="schedule-make-foot">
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
              if (result.ok) onMade(goalId);
              return result;
            })
          }
        >
          Make the schedule
        </WorkButton>
        {onCancel !== undefined && (
          <button type="button" className="quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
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
      <div className="schedules-head">
        <h2 id="archive-title" className="practice-list-title">
          Schedule archive
          <HelpTip label="About: the schedule archive" tip="A schedule moves here by itself once its goal's day comes. The goal and your practice stay as they are." />
        </h2>
      </div>
      {view.archived.length === 0 ? (
        <p className="muted">No schedule has ended yet.</p>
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
  const [removing, setRemoving] = useState(false);
  const level = GOAL_LEVEL_INFO[a.level].label;
  return (
    <li className="schedule-archived" data-sched={a.color}>
      <span className="schedule-swatch" aria-hidden="true" />
      <span className="schedule-archived-text">
        <span className="schedule-archived-name">{a.goalName}</span>
        <span className="muted">
          {dayName(a.dueDate)} · {level}
          {a.total > 0 && ` · ${a.reached} of ${a.total} ${a.total === 1 ? "skill" : "skills"} reached the rung that ${level} asks for`}
        </span>
      </span>
      {removing ? (
        <span className="schedule-remove-ask">
          Remove it from the archive? The goal stays.
          <button type="button" className="quiet small danger-quiet" onClick={() => void window.otto.removePracticeSchedule(a.goalId)}>
            Remove
          </button>
          <button type="button" className="quiet small" onClick={() => setRemoving(false)}>
            Keep it
          </button>
        </span>
      ) : (
        <button type="button" className="quiet small" onClick={() => setRemoving(true)}>
          Remove
        </button>
      )}
    </li>
  );
}

// The schedule cards in Practice's title row, between the title and Filter (the user, 2026-12-07 and 2026-12-08). The first card shows no
// schedule ("Currently showing: All cards"), with Create new schedule and View schedule archive; after it comes one card for each practice
// schedule that has not ended. The card in view is the schedule shown on the lists: its next skill glows in its colour. The
// arrows at either side, the dots, a swipe (a sideways trackpad scroll, or a drag) and the arrow keys move to the next or the previous
// card, and the cycle loops. A card is two short lines (the user, 2026-12-08): a schedule's card names its goal and date, then has
// today's practice as a bar with one figure at its end, which fades between three ways of saying it. The dots sit inside the card,
// under the bar. Pressing the goal's name opens the schedule's page.
import { Check, ChevronLeft, ChevronRight, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { pointAt } from "../banner-target.ts";
import { useWork, WorkButton } from "../WorkButton.tsx";
import { ICON } from "../icons.tsx";
import type { PracticeScheduleView, PracticeSchedulesView } from "../../shared/practice-schedule.ts";
import { dayName, isBusy, waitsForPlan } from "./Schedules.tsx";

/** How long each way of saying today's progress stays before the next one fades in, and how long the fade takes. */
const METRIC_EVERY_MS = 2800;
const METRIC_FADE_MS = 250;
/** A sideways trackpad scroll moves one card once it has gone this many pixels; the scroll's own glide after it then moves nothing. */
const WHEEL_STEP = 60;
const WHEEL_REST_MS = 200;
/** A drag this many pixels sideways moves one card; a shorter one is a press. */
const DRAG_STEP = 48;

/** "~7h 9m", "~45m", "~2h": the minutes left today, as the card's third figure says them. */
function hoursMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
}

interface DeckProps {
  view: PracticeSchedulesView;
  /** Opens the schedules page on this goal's schedule. */
  onOpen: (goalId: number) => void;
  onCreate: () => void;
  onArchive: () => void;
}

export function ScheduleDeck({ view, onOpen, onCreate, onArchive }: DeckProps): ReactElement {
  const schedules = view.schedules;
  const count = schedules.length + 1;
  // The card the lists show: the first card when no schedule is shown.
  const shownAt = view.shownGoalId === null ? 0 : schedules.findIndex((s) => s.goalId === view.shownGoalId) + 1;
  const [index, setIndex] = useState(shownAt);
  /** Which way the last move went, so the new card slides in from that side. */
  const [dir, setDir] = useState<"next" | "prev" | null>(null);
  useEffect(() => setIndex(shownAt), [shownAt]);
  const at = Math.min(Math.max(index, 0), count - 1);

  /** Moves to a card (the cycle loops) and shows its schedule on the lists, or none for the first card. */
  function go(to: number, way: "next" | "prev"): void {
    const n = ((to % count) + count) % count;
    if (n === at) return;
    setDir(way);
    setIndex(n);
    void window.otto.showPracticeSchedule(n === 0 ? null : (schedules[n - 1] as PracticeScheduleView).goalId);
  }
  const next = (): void => go(at + 1, "next");
  const prev = (): void => go(at - 1, "prev");

  const wheel = useRef({ sum: 0, restUntil: 0 });
  const drag = useRef<number | null>(null);
  /** Set by a drag that moved a card, so the press that ends it does not also open the schedule. */
  const dragged = useRef(false);

  const card = at === 0 ? null : (schedules[at - 1] as PracticeScheduleView);
  const many = count > 1;
  return (
    <section
      className="sched-deck"
      aria-roledescription="carousel"
      aria-label="Practice schedules"
      onKeyDown={(e) => {
        if (!many || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
        if (e.key === "ArrowRight") {
          e.preventDefault();
          next();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          prev();
        }
      }}
      onWheel={(e) => {
        // Only a sideways scroll moves the cards; an up-and-down one scrolls the page as usual.
        if (!many || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
        const w = wheel.current;
        const now = Date.now();
        if (now < w.restUntil) {
          w.restUntil = now + WHEEL_REST_MS;
          return;
        }
        w.sum += e.deltaX;
        if (Math.abs(w.sum) < WHEEL_STEP) return;
        if (w.sum > 0) next();
        else prev();
        w.sum = 0;
        w.restUntil = now + WHEEL_REST_MS;
      }}
    >
      <div className="sched-deck-row">
        {many && (
          <button type="button" className="sched-arrow" aria-label="Previous card" onClick={prev}>
            <ChevronLeft {...ICON} size={20} />
          </button>
        )}
        <div
          className="sched-viewport"
          onPointerDown={(e) => {
            if (e.button === 0 && many) drag.current = e.clientX;
          }}
          onPointerUp={(e) => {
            const from = drag.current;
            drag.current = null;
            if (from === null || Math.abs(e.clientX - from) < DRAG_STEP) return;
            dragged.current = true;
            setTimeout(() => (dragged.current = false), 0);
            if (e.clientX < from) next();
            else prev();
          }}
          onPointerCancel={() => (drag.current = null)}
        >
          {card === null ? (
            <AllCard key="all" dir={dir} onCreate={onCreate} onArchive={onArchive} />
          ) : (
            <ScheduleFace
              key={card.goalId}
              schedule={card}
              dir={dir}
              onOpen={() => {
                if (!dragged.current) onOpen(card.goalId);
              }}
            />
          )}
          {/* One dot a card, inside the card at the middle of its lower edge, under a schedule's bar. They stay put while the cards change. */}
          {many && (
            <div className="sched-dots">
              {Array.from({ length: count }, (_, i) => {
                const s = i === 0 ? null : (schedules[i - 1] as PracticeScheduleView);
                return (
                  <button
                    key={s === null ? "all" : s.goalId}
                    type="button"
                    className="sched-dot"
                    data-sched={s?.color}
                    aria-label={`Card ${i + 1} of ${count}: ${s === null ? "all cards" : s.goalName}`}
                    aria-current={i === at ? "true" : undefined}
                    onClick={() => go(i, i > at ? "next" : "prev")}
                  />
                );
              })}
            </div>
          )}
        </div>
        {many && (
          <button type="button" className="sched-arrow" aria-label="Next card" onClick={next}>
            <ChevronRight {...ICON} size={20} />
          </button>
        )}
      </div>
    </section>
  );
}

/** The first card: no schedule is shown on the lists. */
function AllCard({ dir, onCreate, onArchive }: { dir: "next" | "prev" | null; onCreate: () => void; onArchive: () => void }) {
  return (
    <div className="sched-card sched-card-all" data-dir={dir ?? undefined} role="group" aria-roledescription="slide">
      <p className="sched-card-lead">
        <span className="sched-card-kicker">Currently showing</span>
        <span className="sched-card-name">All cards</span>
      </p>
      <div className="sched-card-buttons">
        <button type="button" className="quiet small" onClick={onCreate}>
          Create new schedule
        </button>
        <button type="button" className="quiet small" onClick={onArchive}>
          View schedule archive
        </button>
      </div>
    </div>
  );
}

/** A schedule's card, two lines: its goal and date, then today's practice. The goal's name is the button that opens the schedule (the user, 2026-12-08). */
function ScheduleFace({ schedule: s, dir, onOpen }: { schedule: PracticeScheduleView; dir: "next" | "prev" | null; onOpen: () => void }) {
  const today = todayOf(s);
  const again = useWork(`schedule-again/${s.goalId}`);
  const failed = s.state === "failed";
  return (
    <div className={`sched-card sched-card-plan${failed ? " is-failed" : ""}`} data-sched={s.color} data-dir={dir ?? undefined} role="group" aria-roledescription="slide" aria-label={s.goalName}>
      <span className="sched-card-top">
        <button type="button" className="sched-card-name sched-card-open" title={s.goalName} onClick={() => {
          const target = failed ? "schedule-failure" : today.kind === "bar" ? "today" : today.warn ? "wont-fit" : "schedule";
          pointAt(`schedule/${s.goalId}`, target);
          onOpen();
        }}>
          {s.goalName}
        </button>
        <span className="sched-card-date">
          {/* A plan made again: today's bar still shows the plan before it, so the card's own line cannot say that the app is planning. */}
          {isBusy(s) && today.kind === "bar" && (
            <span role="img" aria-label="The app is planning this schedule" title="The app is planning this schedule">
              <LoaderCircle {...ICON} size={15} className="spin" />
            </span>
          )}
          {dayName(s.dueDate)}
        </span>
      </span>
      {today.kind === "bar" ? (
        <span className="sched-card-today">
          <span className="sched-card-label">Today</span>
          <span className="sched-track" role="progressbar" aria-label="Today's practice" aria-valuemin={0} aria-valuemax={100} aria-valuenow={today.percent} aria-valuetext={today.figures.join(", ")}>
            <span style={{ width: `${today.share * 100}%` }} />
          </span>
          <CyclingFigure figures={today.figures} done={s.todayDone} />
        </span>
      ) : (
        // In a narrow window the words are cut, and the whole of them is the tip.
        <span className={today.warn ? "sched-card-status is-warn" : "sched-card-status"} role={today.busy ? "status" : undefined} title={today.text}>
          {today.busy && <LoaderCircle {...ICON} size={15} className="spin" />}
          {today.warn && <TriangleAlert {...ICON} size={15} />}
          <span>{again.error ?? today.text}</span>
        </span>
      )}
      {failed && (
        <WorkButton className="quiet small" working={again.working} workingLabel="Starting…" tick={false} onClick={() => void again.run(() => window.otto.planPracticeSchedule(s.goalId))}>
          Plan again
        </WorkButton>
      )}
    </div>
  );
}

/** What a schedule's card shows for today: the bar with its figures, or a line saying what the schedule is doing instead. */
type Today = { kind: "bar"; share: number; percent: number; figures: string[] } | { kind: "line"; text: string; warn: boolean; busy: boolean };

function todayOf(s: PracticeScheduleView): Today {
  const line = (text: string, how: { warn?: boolean; busy?: boolean } = {}): Today => ({ kind: "line", text, warn: how.warn ?? false, busy: how.busy ?? false });
  if ((s.state === "ladders" || s.state === "planning") && s.days.length === 0) return line(s.state === "ladders" ? "Planning the Practice ladders it needs first…" : "Planning your schedule…", { busy: true });
  if (s.state === "failed") return line("This schedule could not be planned.", { warn: true });
  if (s.state === "waiting") return line(waitsForPlan(s));
  if (s.state === "reading") return line("Reading what it covers…", { busy: true });
  if (s.state === "look") return line("Please check the skills it covers.");
  if (s.dueDate === "" && s.state === "ready") return line(s.next === null ? "Everything on this schedule is done." : `Next: ${s.next.kind === "lesson" ? "the lesson on " : ""}${s.next.title}`);
  const p = s.todayProgress;
  const topics = s.days[0]?.topics ?? [];
  if (s.wontFit.length > 0 && s.unreachable.includes(s.level)) return line(`Some work cannot fit before ${dayName(s.dueDate)}.`, { warn: true });
  if (s.next === null && s.wontFit.length > 0) return line(`What is left does not fit in ${s.minutesPerDay ?? 0} minutes a day.`, { warn: true });
  if (p === null || topics.length === 0) return line(s.next === null && s.waitingForClass.length === 0 ? "Everything on this schedule is done." : "Nothing is planned for today.");
  const share = s.todayDone ? 1 : Math.min(p.minutesDone / p.minutes, 1);
  // 100% only once today's list is done: a rung's share of a skill's minutes is an estimate, and rounding up should not finish the day.
  const percent = s.todayDone ? 100 : Math.min(Math.round(share * 100), 99);
  const done = topics.filter((t) => t.done).length;
  const left = Math.max(0, Math.round(p.minutes - p.minutesDone));
  return { kind: "bar", share, percent, figures: s.todayDone ? ["Done for today"] : [`${percent}% complete`, `${done} of ${topics.length} done`, `~${hoursMinutes(left)} to go`] };
}

/** One figure at a time, fading to the next every few seconds; a screen reader reads them all at once from the bar instead. */
function CyclingFigure({ figures, done }: { figures: string[]; done: boolean }) {
  const [i, setI] = useState(0);
  const [fading, setFading] = useState(false);
  const count = figures.length;
  useEffect(() => {
    if (count < 2) return undefined;
    let swap: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      setFading(true);
      swap = setTimeout(() => {
        setI((n) => n + 1);
        setFading(false);
      }, METRIC_FADE_MS);
    }, METRIC_EVERY_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(swap);
    };
  }, [count]);
  return (
    <span className="sched-figure" data-fading={fading} aria-hidden="true">
      {done && <Check {...ICON} size={14} />}
      {figures[i % count]}
    </span>
  );
}

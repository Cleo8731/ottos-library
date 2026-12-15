// Stats' calendar of study time (the user, 2026-12-15; drawn with Astra, docs/reviews/stats-consult/): a square for each day, the
// weeks as columns from Sunday to Saturday, shaded by the time spent that day. One calendar has four views, All activity, Learn,
// Review and Practice, so a month can be read across them without the eye leaving it. The shade is time, not a count, since a lesson,
// an answer and a problem are not the same size; its five levels are fixed minutes, so a shade means the same in every view and year.
//
// It shows the last 365 days, or a calendar year once the record spans more than one; this year's weeks end with today. It is one
// strip of weeks while a square can stay LEAST_CELL pixels across in the room it has, and two strips otherwise. Every day of the period
// has a square, as in a year's calendar of any kind; one with nothing in the record, before the library began or since, has the plain
// square. A day with something finished but no time counted is split corner to corner, half plain and half grey: a mark of the whole
// square rather than a small one inside it, so a year of them never reads as a field of dots (the user, 2026-12-15; drawn with Astra).
// When the record has days from before the app counted time, one line through the gaps between the squares parts them from the days
// counted, and the key names the day it began. Pointing at a day, or moving to it with the arrow keys, rings it and shows what it held.
// The keys' day is kept while the pointer roams and when the calendar loses and regains focus.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import type { Activity, CalendarDay } from "../../shared/lifetime.ts";
import { formatDay, formatDays } from "../goals/format-day.ts";
import { useLasting } from "../lasting.ts";
import { dayIndex, dayOfIndex, duration, longDay, plural, shortMonth, weekdayOf } from "./words.ts";

type View = "all" | Activity;

const VIEWS: { id: View; label: string }[] = [
  { id: "all", label: "All activity" },
  { id: "lesson", label: "Learn" },
  { id: "review", label: "Review" },
  { id: "practice", label: "Practice" },
];

const ACTIVITY_NAME: Record<Activity, string> = { lesson: "Learn", review: "Review", practice: "Practice" };
const TIME_IN: Record<Activity, string> = { lesson: "in lessons", review: "in Review", practice: "in Practice" };
const NOTHING: Record<View, string> = { all: "Nothing studied", lesson: "Nothing in Learn", review: "Nothing in Review", practice: "Nothing in Practice" };

/** The seconds at which each level of shade begins after the first: 10, 30 and 60 minutes. */
const LEVEL_FROM = [600, 1800, 3600];
/** The key's words for the four shades of time, from level 1; level 0 is the plain square. */
const MINUTE_WORDS = ["Under 10", "10–29", "30–59", "60+"];

function levelOf(seconds: number): number {
  if (seconds <= 0) return 0;
  const above = LEVEL_FROM.filter((s) => seconds >= s).length;
  return above + 1;
}

// Sizes in pixels.
const LABEL_W = 34;
const MONTH_H = 20;
const GAP = 4;
const MOST_CELL = 18;
const LEAST_CELL = 12;
/** The room a month's name needs before the next one, so they never run into each other. */
const MONTH_ROOM = 30;

const secondsOf = (d: CalendarDay | undefined, view: View): number => (d === undefined ? 0 : view === "all" ? d.seconds.lesson + d.seconds.review + d.seconds.practice : d.seconds[view]);

const finishedOf = (d: CalendarDay | undefined, view: View): number => {
  if (d === undefined) return 0;
  if (view === "lesson") return d.lessonsFinished;
  if (view === "review") return d.answers;
  if (view === "practice") return d.problemsFinished;
  return d.lessonsFinished + d.answers + d.problemsFinished;
};

function finishedWords(d: CalendarDay, activity: Activity): string | null {
  if (activity === "lesson") return d.lessonsFinished > 0 ? `${plural(d.lessonsFinished, "lesson")} finished` : null;
  if (activity === "review") return d.answers > 0 ? `${plural(d.answers, "question")} answered` : null;
  return d.problemsFinished > 0 ? `${plural(d.problemsFinished, "problem")} finished` : null;
}

/** Where a day stands in the record: before it began, in it before the app counted time, or counted. */
type Era = "before" | "uncounted" | "counted";

/** What a day held, a line each: its date, then its time and what was finished. */
function dayLines(day: string, d: CalendarDay | undefined, view: View, era: Era): string[] {
  const lines = [longDay(day)];
  if (era === "before") return [...lines, "Before your library began"];
  const seconds = secondsOf(d, view);
  if (seconds === 0 && era === "uncounted") lines.push("Time wasn't counted yet");
  else if (seconds === 0 && finishedOf(d, view) > 0) lines.push("No time counted");
  if (d !== undefined && view === "all") {
    if (seconds > 0) lines.push(`${duration(seconds)} studying`);
    for (const a of ["lesson", "review", "practice"] as const) {
      const parts = [d.seconds[a] > 0 ? duration(d.seconds[a]) : null, finishedWords(d, a)].filter((p): p is string => p !== null);
      if (parts.length > 0) lines.push(`${ACTIVITY_NAME[a]}: ${parts.join(", ")}`);
    }
  } else if (d !== undefined && view !== "all") {
    if (seconds > 0) lines.push(`${duration(seconds)} ${TIME_IN[view]}`);
    const words = finishedWords(d, view);
    if (words !== null) lines.push(words);
  }
  if (lines.length === 1) lines.push(NOTHING[view]);
  return lines;
}

interface Props {
  days: CalendarDay[];
  today: string;
  /** The record's first day. */
  since: string;
  /** The first day the app counted time; null before it has. */
  countedSince: string | null;
}

export function ActivityCalendar({ days, today, since, countedSince }: Props): ReactElement {
  const [view, setView] = useLasting<View>("stats/calendar-view", "all");
  const [period, setPeriod] = useLasting<string>("stats/calendar-period", "last");
  const firstYear = Number(since.slice(0, 4));
  const thisYear = Number(today.slice(0, 4));
  const years = Array.from({ length: thisYear - firstYear + 1 }, (_, i) => thisYear - i);
  const shown = period !== "last" && years.includes(Number(period)) ? Number(period) : "last";

  const todayN = dayIndex(today);
  const sinceN = dayIndex(since);
  // Today is always counted: the app counts time now, whether or not it has counted any yet.
  const countedN = countedSince === null ? todayN : Math.min(dayIndex(countedSince), todayN);
  const startN = shown === "last" ? todayN - 364 : dayIndex(`${shown}-01-01`);
  const endN = shown === "last" || shown === thisYear ? todayN : dayIndex(`${shown}-12-31`);
  const firstCol = startN - weekdayOf(startN);
  const weeks = Math.floor((endN - firstCol) / 7) + 1;
  // Days of the record before the app counted time, in view: the key then says when counting began, and the line that parts them
  // from the counted days is drawn when those are in view too. The minutes are in the key while any counted day is.
  const uncountedInView = sinceN < countedN && startN < countedN;
  const partingInView = uncountedInView && countedN <= endN;
  const countedInView = countedN <= endN;

  const byDay = new Map(days.map((d) => [d.day, d]));
  const split = `cal-split-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const eraOf = (n: number): Era => (n < sinceN ? "before" : n < countedN ? "uncounted" : "counted");

  // The room the calendar has, measured, so the squares and the number of strips follow the page's width.
  const box = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    setWidth(el.clientWidth);
    return () => seen.disconnect();
  }, []);
  const fit = (cols: number): number => Math.floor((width - LABEL_W + GAP) / cols) - GAP;
  const oneStrip = fit(weeks) >= LEAST_CELL;
  const perStrip = oneStrip ? weeks : Math.ceil(weeks / 2);
  const cell = Math.max(6, Math.min(MOST_CELL, fit(perStrip)));
  const step = cell + GAP;
  const strips = oneStrip ? [{ from: 0, cols: weeks }] : [{ from: 0, cols: perStrip }, { from: perStrip, cols: weeks - perStrip }];

  const inRange = (n: number): boolean => n >= startN && n <= endN;
  const clampDay = (n: number): number => Math.max(startN, Math.min(endN, n));

  // The day whose words are shown, pointed at or moved to; the keys' own day, kept apart so it survives the pointer and a loss of
  // focus; and whether the calendar has the focus.
  const [hot, setHot] = useState<{ n: number; by: "pointer" | "keys" } | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const keysDay = clampDay(cursor ?? endN);

  // The words are measured once drawn, then centred under the day (or over it, near the window's foot) and kept inside the window.
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const grid = useRef<HTMLDivElement | null>(null);
  const tip = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const square = hot === null ? null : grid.current?.querySelector(`[data-n="${hot.n}"]`);
    const words = tip.current;
    if (square === null || square === undefined || words === null) {
      setPlace(null);
      return;
    }
    const r = square.getBoundingClientRect();
    const w = words.offsetWidth;
    const h = words.offsetHeight;
    const left = Math.max(6, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 6));
    setPlace(window.innerHeight - r.bottom < h + 14 ? { left, top: r.top - h - 8 } : { left, top: r.bottom + 8 });
  }, [hot, width, view, shown]);
  // A scroll moves the day away from its words, so they go; the next point or key brings them back.
  useEffect(() => {
    if (hot === null) return undefined;
    const away = (): void => setHot(null);
    window.addEventListener("scroll", away, true);
    return () => window.removeEventListener("scroll", away, true);
  }, [hot]);

  const onPointer = (e: PointerEvent<SVGSVGElement>, from: number): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const col = Math.floor((e.clientX - r.left - LABEL_W + GAP / 2) / step);
    const row = Math.floor((e.clientY - r.top - MONTH_H + GAP / 2) / step);
    const n = firstCol + (from + col) * 7 + row;
    if (col >= 0 && row >= 0 && row < 7 && inRange(n)) setHot({ n, by: "pointer" });
    else if (hot?.by === "pointer") leavePointer();
  };

  /** When the pointer leaves the days, the words go back to the keys' day while the calendar has the focus. */
  const leavePointer = (): void => setHot(focused ? { n: keysDay, by: "keys" } : null);

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const moves: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    let next: number | null = null;
    if (e.key in moves) next = clampDay(keysDay + (moves[e.key] ?? 0));
    else if (e.key === "Home") next = startN;
    else if (e.key === "End") next = endN;
    else if (e.key === "Escape") setHot(null);
    if (next !== null) {
      e.preventDefault();
      setCursor(next);
      setHot({ n: next, by: "keys" });
    }
  };

  const hotLines = hot === null ? null : dayLines(dayOfIndex(hot.n), byDay.get(dayOfIndex(hot.n)), view, eraOf(hot.n));
  let splitShown = false;
  const weekdayNames = [1, 3, 5].map((w) => ({ row: w, name: new Date(Date.UTC(2026, 0, 4 + w)).toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" }) }));

  const drawStrip = (strip: { from: number; cols: number }): ReactElement => {
    // A month's name stands over the first week that starts in it; a name too close to the next is left out.
    const names: { x: number; col: number; text: string }[] = [];
    for (let c = strip.from; c < strip.from + strip.cols; c += 1) {
      const sunday = firstCol + c * 7;
      const shownDay = dayOfIndex(Math.max(sunday, startN));
      const before = dayOfIndex(Math.max(sunday - 7, startN));
      if (c === strip.from || shownDay.slice(0, 7) !== before.slice(0, 7)) names.push({ x: LABEL_W + (c - strip.from) * step, col: c, text: shortMonth(shownDay) });
    }
    const monthNames = names.filter((m, i) => {
      const next = names[i + 1];
      return next === undefined || (next.col - m.col) * step >= MONTH_ROOM;
    });
    const squares: ReactElement[] = [];
    for (let c = strip.from; c < strip.from + strip.cols; c += 1) {
      for (let row = 0; row < 7; row += 1) {
        const n = firstCol + c * 7 + row;
        if (!inRange(n)) continue;
        const d = byDay.get(dayOfIndex(n));
        const level = levelOf(secondsOf(d, view));
        const untimed = level === 0 && finishedOf(d, view) > 0;
        splitShown ||= untimed;
        const x = LABEL_W + (c - strip.from) * step;
        const y = MONTH_H + row * step;
        squares.push(
          <g key={n}>
            <rect data-n={n} className={`cal-day cal-l${level}`} style={untimed ? { fill: `url(#${split})` } : undefined} x={x + 0.5} y={y + 0.5} width={cell - 1} height={cell - 1} rx={2.5} />
            {n === todayN && <rect className="cal-today" x={x - 1.5} y={y - 1.5} width={cell + 3} height={cell + 3} rx={3.5} />}
            {hot?.by === "pointer" && hot.n === n && <rect className="cal-hot" x={x - 3} y={y - 3} width={cell + 6} height={cell + 6} rx={5} />}
            {focused && keysDay === n && <rect className="cal-focus" x={x - 3} y={y - 3} width={cell + 6} height={cell + 6} rx={5} />}
          </g>,
        );
      }
    }
    // The line between the days before counting and the days counted runs through the gaps: down the right of the first counted day's
    // week while that week's days are uncounted, across above that day, then down the left. It is left out where the first counted
    // day starts a strip, since the break between the strips parts them already.
    const partCol = Math.floor((countedN - firstCol) / 7);
    const partRow = weekdayOf(countedN);
    let parting: string | null = null;
    if (partingInView && partCol >= strip.from && partCol < strip.from + strip.cols && !(partCol === strip.from && partRow === 0)) {
      const left = LABEL_W + (partCol - strip.from) * step - GAP / 2;
      const right = left + step;
      const top = MONTH_H - 2;
      const bottom = MONTH_H + 7 * step - GAP + 2;
      parting = partRow === 0 ? `M ${left} ${top} V ${bottom}` : `M ${right} ${top} V ${MONTH_H + partRow * step - GAP / 2} H ${left} V ${bottom}`;
    }
    return (
      <svg
        key={strip.from}
        className="cal-strip"
        width={LABEL_W + strip.cols * step - GAP}
        height={MONTH_H + 7 * step - GAP}
        onPointerMove={(e) => onPointer(e, strip.from)}
        onPointerLeave={() => hot?.by === "pointer" && leavePointer()}
        aria-hidden="true"
      >
        {strip.from === 0 && (
          <defs>
            <linearGradient id={split} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0.5" style={{ stopColor: "var(--l0)" }} />
              <stop offset="0.5" style={{ stopColor: "var(--cal-untimed)" }} />
            </linearGradient>
          </defs>
        )}
        {monthNames.map((m) => (
          <text key={m.col} className="cal-text" x={m.x} y={MONTH_H - 7}>
            {m.text}
          </text>
        ))}
        {weekdayNames.map((w) => (
          <text key={w.row} className="cal-text" x={0} y={MONTH_H + w.row * step + cell / 2} dominantBaseline="central">
            {w.name}
          </text>
        ))}
        {parting !== null && <path className="cal-parting" d={parting} />}
        {squares}
      </svg>
    );
  };

  const drawn = width > 0 ? strips.map(drawStrip) : null;
  return (
    <div className="tray-card cal" style={{ "--hue": `var(--st-${view})` } as CSSProperties}>
      <div className="cal-head">
        <div className="lib-sides" role="group" aria-label="What the calendar shows">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" aria-pressed={v.id === view} onClick={() => setView(v.id)}>
              {v.label}
            </button>
          ))}
        </div>
        {years.length > 1 && (
          <select aria-label="Days shown" value={String(shown)} onChange={(e) => setPeriod(e.target.value)}>
            <option value="last">Last 365 days</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y}
              </option>
            ))}
          </select>
        )}
      </div>
      <div ref={box} className="cal-room">
        <div
          ref={grid}
          className="cal-grid"
          tabIndex={0}
          role="group"
          aria-label={`Study time, ${formatDays(dayOfIndex(startN), dayOfIndex(endN))}`}
          onKeyDown={onKey}
          onFocus={() => {
            setFocused(true);
            if (hot === null) setHot({ n: keysDay, by: "keys" });
          }}
          onBlur={() => {
            setFocused(false);
            setHot(null);
          }}
        >
          {drawn}
        </div>
      </div>
      <div className="cal-foot">
        <span className="cal-range">{formatDays(dayOfIndex(startN), dayOfIndex(endN))}</span>
        <span className="cal-key">
          <span className="cal-key-item">
            <i className="cal-swatch cal-l0" aria-hidden="true" />
            No activity recorded
          </span>
          {splitShown && (
            <span className="cal-key-item">
              <i className="cal-swatch cal-swatch-untimed" aria-hidden="true" />
              Studied, no time counted
            </span>
          )}
          {countedInView && (
            <span className="cal-key-item">
              Minutes
              {MINUTE_WORDS.map((w, i) => (
                <span key={w} className="cal-key-item">
                  <i className={`cal-swatch cal-l${i + 1}`} aria-hidden="true" />
                  {w}
                </span>
              ))}
            </span>
          )}
          {uncountedInView && (
            <span className="cal-key-item">
              {partingInView && <i className="cal-swatch-parting" aria-hidden="true" />}
              Time counted from {formatDay(dayOfIndex(countedN))}
            </span>
          )}
        </span>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {hot?.by === "keys" && hotLines !== null ? hotLines.join(". ") : ""}
      </p>
      {hotLines !== null &&
        createPortal(
          <span ref={tip} role="tooltip" className="hover-note cal-tip" style={place ?? { left: -9999, top: 0, visibility: "hidden" }}>
            {hotLines.map((line, i) => (
              <span key={i} className={i === 0 ? "tip-line cal-tip-day" : "tip-line"}>
                {line}
              </span>
            ))}
          </span>,
          document.body,
        )}
    </div>
  );
}

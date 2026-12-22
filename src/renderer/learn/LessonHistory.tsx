// Learn's History (M22.10; the user, 2026-12-15): every finished lesson and re-teach, newest first, one card for each study day
// (a day starts at 4 a.m., R20). A row is the lesson's name, then its course and chapter, with the time at the right; pressing
// the row opens the lesson as it was shown. A search and three buttons (Course, From, To) narrow the list; days with nothing
// left are not shown. The search and its buttons stay in place while the days scroll. What the user typed and chose is the
// app's (lasting.ts), so leaving Learn and coming back finds it as it was.
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { HistoryEntry } from "../../shared/learn.ts";
import { useLasting } from "../lasting.ts";
import { PageMessage } from "../PageMessage.tsx";
import { RowState } from "../TableParts.tsx";
import { dayDate, shortDate, todayStudyDay } from "./LessonActions.tsx";
import { KeptScroll } from "../KeptScroll.tsx";

interface Props {
  history: readonly HistoryEntry[];
  /** Every course, in its order, for the Course button: code and name. */
  courses: readonly { code: string; name: string }[];
  onOpen: (entry: HistoryEntry) => void;
}

/** "Today, December 15", "Monday, December 14", with the year for a day of another year. */
function dayName(day: string, today: string): string {
  const at = dayDate(day);
  const sameYear = at.getFullYear() === dayDate(today).getFullYear();
  const date = at.toLocaleDateString("en-US", { month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  return day === today ? `Today, ${date}` : `${at.toLocaleDateString("en-US", { weekday: "long" })}, ${date}`;
}

/** The entries that pass the search and the buttons, grouped by study day in the order they come. */
export function historyDays(history: readonly HistoryEntry[], words: string, course: string | null, from: string, to: string): { day: string; entries: HistoryEntry[] }[] {
  const needle = words.trim().toLowerCase();
  const days: { day: string; entries: HistoryEntry[] }[] = [];
  for (const entry of history) {
    if (course !== null && entry.courseCode !== course && !entry.alsoServed?.includes(course)) continue;
    if (from !== "" && entry.day < from) continue;
    if (to !== "" && entry.day > to) continue;
    if (needle !== "" && ![entry.title, entry.course ?? "", entry.chapter ?? ""].some((text) => text.toLowerCase().includes(needle))) continue;
    const last = days.at(-1);
    if (last !== undefined && last.day === entry.day) last.entries.push(entry);
    else days.push({ day: entry.day, entries: [entry] });
  }
  return days;
}

export function LessonHistory({ history, courses, onOpen }: Props): ReactElement {
  const [words, setWords] = useLasting("learn/history/words", "");
  const [course, setCourse] = useLasting<string | null>("learn/history/course", null);
  const [from, setFrom] = useLasting("learn/history/from", "");
  const [to, setTo] = useLasting("learn/history/to", "");
  if (history.length === 0) return <PageMessage title="No finished lessons or re-teaches yet." />;
  const today = todayStudyDay();
  const courseName = courses.find((c) => c.code === course)?.name ?? null;
  const shownCourse = courseName === null ? null : course;
  const days = historyDays(history, words, shownCourse, from, to);
  return (
    <div className="learn-history">
      <div className="learn-search" role="search">
        <input
          type="search"
          className="search-input"
          placeholder="Search lessons and re-teaches"
          aria-label="Search lessons and re-teaches"
          autoComplete="off"
          spellCheck={false}
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
        <CourseFilter courses={courses} chosen={shownCourse} chosenName={courseName} onChoose={setCourse} />
        <DayFilter label="From" value={from} max={to} onChange={setFrom} />
        <DayFilter label="To" value={to} min={from} onChange={setTo} />
      </div>
      {days.length === 0 ? (
        <p className="learn-none" role="status">No lessons or re-teaches match.</p>
      ) : (
        // Each set of results keeps its place when switching views or revisiting a lesson.
        <KeptScroll place={`learn/history/${shownCourse ?? ""}/${from}/${to}/${words}`} keep className="tray learn-scroll learn-cards">
          {days.map(({ day, entries }) => (
            <section key={day} className="tray-card learn-card" aria-labelledby={`learn-day-${day}`}>
              <h3 id={`learn-day-${day}`} className="learn-band">
                {dayName(day, today)}
              </h3>
              <ul className="learn-rows">
                {entries.map((entry) => (
                  <li key={`${entry.kind}-${entry.id}-${entry.unit}`} className="learn-history-item">
                    <button type="button" className="learn-row learn-history-row" onClick={() => onOpen(entry)}>
                      <span className="learn-history-main">
                        <span className="learn-row-name">
                          <span className="learn-row-title">{entry.title}</span>
                          {entry.kind === "reteach" && <RowState tone="wait">Re-teach</RowState>}
                        </span>
                        {(entry.course !== null || entry.chapter !== null) && <span className="learn-caption">{[entry.course, entry.chapter].filter((x) => x !== null).join(" · ")}</span>}
                      </span>
                      <span className="learn-date">{new Date(entry.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </KeptScroll>
      )}
    </div>
  );
}

/** "Course: All": a menu of every course, and All. */
function CourseFilter({ courses, chosen, chosenName, onChoose }: { courses: readonly { code: string; name: string }[]; chosen: string | null; chosenName: string | null; onChoose: (code: string | null) => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const choose = (code: string | null): void => {
    setOpen(false);
    onChoose(code);
    trigger.current?.focus();
  };
  return (
    <span className="lib-menu-box" ref={box} onKeyDown={(event) => {
      if (!open) return;
      if (event.key === "Escape" || event.key === "Tab") {
        // Tab continues from the trigger to the neighbouring field.
        trigger.current?.focus();
        setOpen(false);
        return;
      }
      const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
      const index = options.indexOf(event.target as HTMLButtonElement);
      if (event.key === "ArrowDown") options[(index + 1) % options.length]?.focus();
      else if (event.key === "ArrowUp") options.at(index - 1)?.focus();
      else if (event.key === "Home") options[0]?.focus();
      else if (event.key === "End") options.at(-1)?.focus();
      else return;
      event.preventDefault();
    }}>
      <button type="button" className="learn-filter" ref={trigger} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="learn-filter-words">Course: {chosenName ?? "All"}</span>
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <ul className="lib-menu learn-filter-menu" role="menu" aria-label="Course">
          {[{ code: null, name: "All" }, ...courses].map((c) => (
            <li key={c.code ?? ""} role="none">
              <button type="button" role="menuitemradio" tabIndex={-1} aria-checked={c.code === chosen} onClick={() => choose(c.code)}>
                {c.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/** "From" or "To": a button that opens the calendar; the day chosen follows the word. The calendar's own Clear takes it away. */
function DayFilter({ label, value, min, max, onChange }: { label: string; value: string; min?: string; max?: string; onChange: (day: string) => void }): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  return (
    <span className="learn-day-filter">
      <button type="button" className="learn-filter" onClick={() => input.current?.showPicker()}>
        <span className="learn-filter-words">{value === "" ? label : `${label} ${shortDate(value)}`}</span>
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {/* Under the button, so the calendar opens below it. */}
      <input ref={input} type="date" className="learn-day-input" tabIndex={-1} aria-label={label} value={value} min={min === "" ? undefined : min} max={max === "" ? undefined : max} onChange={(e) => onChange(e.target.value)} />
    </span>
  );
}

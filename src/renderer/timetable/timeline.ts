// The order a course's Timetable lists its lines in, and what each line says of when it is: the topics and the exams as one course
// of weeks, each exam in its place among the topics. Only what the page draws is worked out here; the days themselves are the main
// process's (core/timetable/days.ts, pace.ts).
import { addDays, daysBetween, type TimetableExam, type TimetableRow, type TimetableTopic, type TimetableView } from "../../shared/timetable.ts";

export type Row = TimetableTopic | TimetableExam;

/** One line of the list. */
export interface Line {
  row: Row;
  /** The number of the week the line begins; null on a week's later lines, which stand under it, and where the files number no week. */
  week: number | null;
  /** True where a week begins, or anything that belongs to no week: a line is drawn over it. */
  begins: boolean;
}

export interface Timeline {
  /** What is behind the user: the topics their class has covered, or what is dated before today. The page keeps it in one fold. */
  past: Line[];
  ahead: Line[];
}

export const isExam = (row: Row): row is TimetableExam => "state" in row;

/** The last day a row may be on: a row dated by its week alone stands for the whole week, as the class's pace counts it. */
export function lastDay(row: TimetableRow): string | null {
  if (row.date === null) return null;
  return row.dateEnd ?? (row.fromWeek ? addDays(row.date, 6) : row.date);
}

/**
 * The number of a row's week. The files' number may also be that of a session or a class meeting (read.ts), so it is taken for a
 * week only when the file's words say so, or when the app worked the row's day out from it.
 */
function weekOf(row: TimetableRow): number | null {
  return row.week !== null && (row.fromWeek || /\b(week|wk)\b/i.test(row.when)) ? row.week : null;
}

/** The file's own words for a row that has no day, without the number of the week when the line says that already. */
export function undatedWords(row: TimetableRow): string {
  if (row.date !== null) return "";
  return weekOf(row) === null ? row.when : row.when.replace(/^\s*(week|wk)\b\.?\s*\d+\s*[,:;.–-]*\s*/i, "");
}

/**
 * The topics and the exams in one order. The topics keep theirs. A dated exam stands after the topics that begin before it; on a
 * day they share, before a topic that goes on after that day and after one that does not. An exam with a week and no day ends its
 * week, and one with neither ends the list, where it is not taken for one that is over.
 */
function inTime(topics: readonly TimetableTopic[], exams: readonly TimetableExam[]): Row[] {
  // A topic with no day goes with the one before it.
  let from = { day: "", goesOn: false };
  const starts = topics.map((t) => {
    if (t.date !== null) from = { day: t.date, goesOn: lastDay(t) !== t.date };
    return from;
  });
  const placed = exams.map((exam, order) => {
    const day = lastDay(exam);
    const week = weekOf(exam);
    if (day !== null) {
      const next = starts.findIndex((s) => s.day > day || (s.day === day && s.goesOn));
      return { exam, order, after: next === -1 ? topics.length : next, loose: 0 };
    }
    const last = week === null ? -1 : topics.findLastIndex((t) => weekOf(t) === week);
    return { exam, order, after: last === -1 ? topics.length : last + 1, loose: last === -1 ? 1 : 0 };
  });
  placed.sort((a, b) => a.after - b.after || a.loose - b.loose || a.order - b.order);
  const rows: Row[] = [];
  topics.forEach((topic, i) => {
    rows.push(...placed.filter((p) => p.after === i).map((p) => p.exam), topic);
  });
  rows.push(...placed.filter((p) => p.after === topics.length).map((p) => p.exam));
  return rows;
}

/** Marks where each week begins, so its number is said once. A row the files give no week goes with the week it falls in. */
function inWeeks(rows: readonly Row[]): Line[] {
  const numbered = rows.some((r) => weekOf(r) !== null);
  let week: number | null = null;
  let first: string | null = null;
  return rows.map((row, at) => {
    const own = weekOf(row);
    const goesOn =
      at > 0 && numbered && (own !== null ? own === week : row.date === null ? !isExam(row) : first !== null && row.date >= first && daysBetween(first, row.date) < 7);
    if (goesOn) return { row, week: null, begins: false };
    week = own;
    first = row.date;
    return { row, week: own, begins: true };
  });
}

/** The page's lines. `examsOnly` leaves the topics out. */
export function timelineOf(view: TimetableView, examsOnly: boolean): Timeline {
  const { topics, today } = view;
  // While the days wait for the user's word, nothing is said to be over: all of it is there to be checked.
  const asked = view.askOwn || view.askWeekOne;
  const isOver = (row: TimetableRow): boolean => {
    const last = lastDay(row);
    return last !== null && last < today;
  };
  const lastOver = topics.findLastIndex(isOver);
  const behind = new Set<Row>([
    ...(asked ? [] : view.exams.filter(isOver)),
    // A topic with no day is behind the user when a later one is.
    ...(asked ? [] : topics.filter((t, i) => (view.paced ? t.covered : isOver(t) || (t.date === null && i < lastOver)))),
  ]);
  const rows = inTime(topics, view.exams).filter((r) => !examsOnly || isExam(r));
  return { past: inWeeks(rows.filter((r) => behind.has(r))), ahead: inWeeks(rows.filter((r) => !behind.has(r))) };
}

// ---- Days in words ----------------------------------------------------------------------------------

/** Within this many days of today a day and its month can mean one day only, so the year is left out. */
const YEAR_IS_PLAIN = 183;

const dateOf = (day: string): Date => new Date(`${day}T12:00:00`);

/** When a row is, short enough for a column: "Mon, Jan 4", or "Jan 4 – 8" for several days or a whole week. Empty with no day. */
export function shortWhen(row: TimetableRow, today: string): string {
  const last = lastDay(row);
  if (row.date === null || last === null) return "";
  const near = Math.abs(daysBetween(today, row.date)) < YEAR_IS_PLAIN;
  const words: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", ...(near ? {} : { year: "numeric" }) };
  if (last === row.date) return dateOf(row.date).toLocaleDateString(undefined, { weekday: "short", ...words });
  const form = new Intl.DateTimeFormat(undefined, words);
  // A run of days over the turn of a year would get both years, which no other line has.
  if (near && last.slice(0, 4) !== row.date.slice(0, 4)) return `${form.format(dateOf(row.date))} – ${form.format(dateOf(last))}`;
  return form.formatRange(dateOf(row.date), dateOf(last));
}

// A course's timetable in the study record (the tables `timetables` and `timetable_entries`, migration 42). Nothing here calls a
// model: reading the files is read.ts, and what follows from the user's words is timetables.ts.
import type { StudyDb } from "../db.ts";
import type { SubjectScope } from "../../shared/goal-scope.ts";
import type { TimetableKind } from "../../shared/timetable.ts";

/** One course's timetable as a whole. */
export interface TimetableRecord {
  subject: string;
  state: "reading" | "read" | "failed";
  /** Why the last read did not work out; null otherwise. */
  failure: string | null;
  /** The ids of the files it was read from, in order, joined with commas. */
  filesKey: string;
  /** The user's word on whether the files' dates are their own class's, for this term; null while they have not said. */
  own: boolean | null;
  /** The day week 1 starts, when the user gave it. */
  weekOne: string | null;
  /**
   * How many days the class runs behind the timetable's days (ahead, when negative), in a course learned in class. The user sets
   * it by saying which topic the class has covered through (pace.ts).
   */
  shift: number;
  readAt: string | null;
}

interface RawTimetable {
  subject_code: string;
  state: TimetableRecord["state"];
  failure: string | null;
  files_key: string;
  own: number | null;
  week_one: string | null;
  shift_days: number;
  read_at: string | null;
}

export function timetableOf(db: StudyDb, subject: string): TimetableRecord | null {
  const r = db.prepare("SELECT * FROM timetables WHERE subject_code = ?").get(subject) as RawTimetable | undefined;
  if (r === undefined) return null;
  return { subject: r.subject_code, state: r.state, failure: r.failure, filesKey: r.files_key, own: r.own === null ? null : r.own === 1, weekOne: r.week_one, shift: r.shift_days, readAt: r.read_at };
}

/** The courses that have a timetable's record. */
export function timetableSubjects(db: StudyDb): string[] {
  return (db.prepare("SELECT subject_code FROM timetables ORDER BY subject_code").all() as { subject_code: string }[]).map((r) => r.subject_code);
}

/** Makes a course's record when it has none, and sets the given fields; a field left out stays as it is. */
export function setTimetable(db: StudyDb, subject: string, fields: Partial<Pick<TimetableRecord, "state" | "failure" | "filesKey" | "own" | "weekOne" | "shift" | "readAt">>): void {
  db.prepare("INSERT OR IGNORE INTO timetables (subject_code, state) VALUES (?, 'read')").run(subject);
  const columns: [string, string | number | null][] = [];
  if (fields.state !== undefined) columns.push(["state", fields.state]);
  if (fields.failure !== undefined) columns.push(["failure", fields.failure]);
  if (fields.filesKey !== undefined) columns.push(["files_key", fields.filesKey]);
  if (fields.own !== undefined) columns.push(["own", fields.own === null ? null : fields.own ? 1 : 0]);
  if (fields.weekOne !== undefined) columns.push(["week_one", fields.weekOne]);
  if (fields.shift !== undefined) columns.push(["shift_days", fields.shift]);
  if (fields.readAt !== undefined) columns.push(["read_at", fields.readAt]);
  if (columns.length === 0) return;
  db.prepare(`UPDATE timetables SET ${columns.map(([name]) => `${name} = ?`).join(", ")} WHERE subject_code = ?`).run(...columns.map(([, value]) => value), subject);
}

export function forgetTimetable(db: StudyDb, subject: string): void {
  db.prepare("DELETE FROM timetables WHERE subject_code = ?").run(subject);
}

/** One row of a timetable: a topic or an exam. */
export interface Entry {
  id: number;
  subject: string;
  /** The row's place among the rows of its kind, as the file lists them; a row the user added comes after them. */
  position: number;
  kind: TimetableKind;
  title: string;
  /** The first or only day, "YYYY-MM-DD"; null for none. */
  date: string | null;
  /** The last day of a row of several days; null otherwise. */
  dateEnd: string | null;
  /** The number of the week, when the file numbers its weeks; null otherwise. */
  week: number | null;
  /** The file's own words for when. */
  when: string;
  /** The day the file gave at the last read, so the next read can tell that the file changed it. */
  readDate: string | null;
  /** The lines of the file the row was read from; empty for a row the user added. */
  passage: string;
  /** The file it was read from; null for a row the user added. */
  sourceId: string | null;
  /** A topic's concepts in the course's plan, by key. */
  concepts: string[];
  /** What an exam covers, in the file's words; empty when the file does not say. */
  covers: string;
  /** What an exam covers as ticks on the course's plan; null when the file does not say. */
  scope: SubjectScope | null;
  /** True when the user added or changed the row: a later read leaves it as it is. */
  byUser: boolean;
  /** What an exam's practice schedule is for: its row in goals. */
  goalId: number | null;
  /** The user's word on an exam: "goal" for one with a practice schedule; null while it waits. */
  answer: "goal" | "none" | null;
  /** For an exam with a schedule: a day the files give that is not the schedule's, until the user says which holds. */
  fileDate: string | null;
  /** For a topic of a course learned in class: the user started its notes before its day (pace.ts). */
  startNow: boolean;
}

interface RawEntry {
  id: number;
  subject_code: string;
  position: number;
  kind: TimetableKind;
  title: string;
  date: string | null;
  date_end: string | null;
  week: number | null;
  when_words: string;
  read_date: string | null;
  passage: string;
  source_id: string | null;
  concepts: string;
  covers: string;
  scope: string | null;
  by_user: number;
  goal_id: number | null;
  answer: Entry["answer"];
  file_date: string | null;
  start_now: number;
}

/** A JSON text as the value it holds, or `otherwise` when it cannot be read. */
function parsed<T>(text: string | null, otherwise: T): T {
  if (text === null) return otherwise;
  try {
    return JSON.parse(text) as T;
  } catch {
    return otherwise;
  }
}

function entryOf(r: RawEntry): Entry {
  const concepts = parsed<unknown>(r.concepts, []);
  return {
    id: r.id,
    subject: r.subject_code,
    position: r.position,
    kind: r.kind,
    title: r.title,
    date: r.date,
    dateEnd: r.date_end,
    week: r.week,
    when: r.when_words,
    readDate: r.read_date,
    passage: r.passage,
    sourceId: r.source_id,
    concepts: Array.isArray(concepts) ? concepts.filter((c): c is string => typeof c === "string") : [],
    covers: r.covers,
    scope: parsed<SubjectScope | null>(r.scope, null),
    byUser: r.by_user === 1,
    goalId: r.goal_id,
    answer: r.answer,
    fileDate: r.file_date,
    startNow: r.start_now === 1,
  };
}

/** A course's rows, the topics first, each kind in its own order. */
export function entriesOf(db: StudyDb, subject: string): Entry[] {
  return (db.prepare("SELECT * FROM timetable_entries WHERE subject_code = ? ORDER BY kind DESC, position, id").all(subject) as unknown as RawEntry[]).map(entryOf);
}

export function entryById(db: StudyDb, subject: string, id: number): Entry | null {
  const r = db.prepare("SELECT * FROM timetable_entries WHERE subject_code = ? AND id = ?").get(subject, id) as RawEntry | undefined;
  return r === undefined ? null : entryOf(r);
}

/** What a new row is made from; the rest of a row starts empty. */
export type NewEntry = Pick<Entry, "kind" | "title" | "date"> & Partial<Omit<Entry, "id" | "subject" | "kind" | "title" | "date">>;

/** Adds a row; with no position it goes after the rows of its kind. Returns its id. */
export function insertEntry(db: StudyDb, subject: string, entry: NewEntry): number {
  const position = entry.position ?? (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS n FROM timetable_entries WHERE subject_code = ? AND kind = ?").get(subject, entry.kind) as { n: number }).n;
  const saved = db
    .prepare(
      `INSERT INTO timetable_entries (subject_code, position, kind, title, date, date_end, week, when_words, read_date, passage, source_id, concepts, covers, scope, by_user, goal_id, answer, file_date, start_now)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      subject,
      position,
      entry.kind,
      entry.title,
      entry.date,
      entry.dateEnd ?? null,
      entry.week ?? null,
      entry.when ?? "",
      entry.readDate ?? null,
      entry.passage ?? "",
      entry.sourceId ?? null,
      JSON.stringify(entry.concepts ?? []),
      entry.covers ?? "",
      entry.scope == null ? null : JSON.stringify(entry.scope),
      entry.byUser === true ? 1 : 0,
      entry.goalId ?? null,
      entry.answer ?? null,
      entry.fileDate ?? null,
      entry.startNow === true ? 1 : 0,
    );
  return Number(saved.lastInsertRowid);
}

/** The columns of each field a row can have changed. */
const COLUMNS = {
  position: "position",
  title: "title",
  date: "date",
  dateEnd: "date_end",
  week: "week",
  when: "when_words",
  readDate: "read_date",
  passage: "passage",
  sourceId: "source_id",
  concepts: "concepts",
  covers: "covers",
  scope: "scope",
  byUser: "by_user",
  goalId: "goal_id",
  answer: "answer",
  fileDate: "file_date",
  startNow: "start_now",
} as const satisfies Partial<Record<keyof Entry, string>>;

/** Changes the given fields of a row; a field left out stays as it is. */
export function updateEntry(db: StudyDb, id: number, fields: Partial<Pick<Entry, keyof typeof COLUMNS>>): void {
  const names = (Object.keys(fields) as (keyof typeof COLUMNS)[]).filter((name) => fields[name] !== undefined);
  if (names.length === 0) return;
  const value = (name: keyof typeof COLUMNS): string | number | null => {
    const v = fields[name];
    if (name === "concepts") return JSON.stringify(v);
    if (name === "scope") return v === null ? null : JSON.stringify(v);
    if (name === "byUser" || name === "startNow") return v === true ? 1 : 0;
    return v as string | number | null;
  };
  db.prepare(`UPDATE timetable_entries SET ${names.map((n) => `${COLUMNS[n]} = ?`).join(", ")} WHERE id = ?`).run(...names.map(value), id);
}

export function deleteEntry(db: StudyDb, id: number): void {
  db.prepare("DELETE FROM timetable_entries WHERE id = ?").run(id);
}

/** A schedule was removed: its exam has none any more, and is not asked about again. */
export function unlinkGoal(db: StudyDb, goalId: number): void {
  db.prepare("UPDATE timetable_entries SET goal_id = NULL, answer = 'none', file_date = NULL WHERE goal_id = ?").run(goalId);
}

// A course's Timetable (milestone 5b, step 6): what its class teaches and when, and its exams, read from the course's files of
// course facts (a syllabus, a schedule) and corrected by the user. The page is a row of tabs over one box (TabsBox.tsx): the
// topics, and the exams. Each is a table, one line a row; a row's three dots change it or take it away, and the table's last row
// adds one. The lines of the file a row was read from show while the pointer rests on its name.
//
// Questions about the whole timetable stand above the tabs. They ask whether the dates are for this term and when
// week 1 starts if there are only week numbers. Questions about goals scroll with the exams. The file's lines stand
// beside what the goal would cover, since the answer turns on both.
//
// In a course learned in class whose timetable has days, a topic's notes start once the class has covered the topic. The topics
// are then two groups, covered and not covered yet, and the line between them is the class's "Covered through" mark: it follows the
// days, and "Covered through here" in a row's three dots moves it. A topic not covered yet has "Start now", so the timetable never
// holds a topic back.
//
// The timetable comes from the main process (timetable-bridge.ts). The page keeps its chosen tab and unfinished edits
// in the app's own stores so they survive a change of page.
import { ChevronRight, Ellipsis, TriangleAlert } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { GOAL_MAX } from "../../shared/input-caps.ts";
import { daysBetween } from "../../shared/timetable.ts";
import type { ExamAnswer, LinkableGoal, TimetableExam, TimetableKind, TimetableRow, TimetableTopic, TimetableView } from "../../shared/timetable.ts";
import { useDestination } from "../banner-target.ts";
import { setFolds, useFold, useOpenCount } from "../Fold.tsx";
import { formatDay, formatDays } from "../goals/format-day.ts";
import { FloatTip, HoverNote } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { forgetLasting, WorkView, useLasting } from "../lasting.ts";
import { useCourseLink } from "../courses/course-links.ts";
import { KindWords as ClippedWords } from "../materials/MaterialsPage.tsx";
import { Popover } from "../materials/Popover.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { ColumnName, RowButton, RowState } from "../TableParts.tsx";
import { TabsBox, type TabSpec } from "../TabsBox.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { useTimetable } from "./useTimetable.ts";
// The banner's two columns of copied words and a row's menu are the Materials page's.
import "../materials/materials.css";
import "./timetable.css";

type TabId = "topics" | "exams";

/** A row being typed: one that is changed, or the one a table's last row adds (`id` null). */
interface Draft {
  id: number | null;
  kind: TimetableKind;
  title: string;
  date: string;
}

/** "A", "A and B" or "A, B and C". */
function joined(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** When a row is: its day or days, the week its day was worked out from, or the file's own words when it has no day. */
function whenOf(row: TimetableRow): { words: string; quiet: boolean } {
  if (row.date === null) return { words: row.when, quiet: true };
  if (row.fromWeek) return { words: `Week of ${formatDay(row.date)}`, quiet: false };
  return { words: row.dateEnd === null ? formatDay(row.date) : formatDays(row.date, row.dateEnd), quiet: false };
}

export function TimetablePage({ subject }: { subject: string }) {
  const view = useTimetable(subject);
  if (view === undefined) return <p className="working">Loading the timetable…</p>;
  return view === null ? null : <TimetableContent subject={subject} view={view} />;
}

export function TimetableContent({ subject, view }: { subject: string; view: TimetableView }) {
  const [chosen, setChosen] = useLasting<TabId>(`timetable/${subject}/tab`, "topics");
  const root = useDestination<HTMLDivElement>(`timetable/${subject}`, ({ kind }) => {
    if (kind === "exam" || kind === "date") setChosen("exams");
  });
  const open = useCourseLink(subject);

  const rows = view.topics.length + view.exams.length;
  if (rows === 0 && view.stage === "none") {
    return (
      <PageMessage title="This course has no timetable yet.">
        <p>The app reads it from a syllabus or a class schedule in the course’s Materials.</p>
        <p className="button-row">
          <button type="button" className="quiet" onClick={() => open("materials", "files")}>
            Open Materials
          </button>
        </p>
      </PageMessage>
    );
  }
  if (rows === 0 && view.stage === "after-yes") {
    return (
      <PageMessage title="The timetable is read once you confirm the course plan.">
        <p className="button-row">
          <button type="button" className="quiet" onClick={() => open("plan", "proposal")}>
            Open the course plan
          </button>
        </p>
      </PageMessage>
    );
  }
  if (rows === 0 && view.reading) {
    return (
      <PageMessage title="Reading the timetable…" className="timetable-reading">
        <p role="status">
          <span className="spinner" aria-hidden="true" />
          {joined(view.files.map((f) => f.name))}
        </p>
      </PageMessage>
    );
  }

  const mark = view.reading ? <span className="spinner" role="img" aria-label="Reading the timetable" /> : undefined;
  const examAsk = view.exams.some((e) => e.fileDate !== null || (!view.askOwn && !view.askWeekOne && e.state === "ask"));
  const tabs: TabSpec<TabId>[] = [
    { id: "topics", label: "Topics", count: view.topics.length, mark, body: <RowTable subject={subject} kind="topic" rows={view.topics} paced={view.paced} /> },
    {
      id: "exams", label: "Exams", count: view.exams.length,
      mark: <>{mark}{chosen !== "exams" && examAsk && <span className="plan-tab-note">to confirm</span>}</>,
      body: (
        <>
          {examAsk && <ExamAsks subject={subject} view={view} />}
          <RowTable subject={subject} kind="exam" rows={view.exams} paced={false} />
        </>
      ),
    },
  ];
  return (
    <WorkView value={view}>
      <div className="timetable" ref={root}>
        <Asks subject={subject} view={view} />
        <TabsBox tabs={tabs} shown={chosen} onShow={setChosen} label="Parts of the timetable" place={`timetable/${subject}`} />
        <Foot subject={subject} view={view} />
      </div>
    </WorkView>
  );
}

// ---- What waits for the user, over the tabs ---------------------------------------------------------

/**
 * The questions about the timetable, each where it is answered, and a read that did not work out. An exam is asked about only
 * once the timetable itself is confirmed, since its day is one of the files' dates.
 */
function Asks({ subject, view }: { subject: string; view: TimetableView }) {
  if ((view.failure === null || view.reading) && !view.askOwn && !view.askWeekOne) return null;
  return (
    <div className="goal-banners timetable-asks" data-design-rules>
      {view.failure !== null && !view.reading && (
        <section className="goal-banner is-trouble" data-destination="timetable-failure" aria-label="The timetable could not be read">
          <p className="goal-banner-question">
            <TriangleAlert {...ICON} size={15} className="banner-mark" />
            {view.failure}
          </p>
          <div className="goal-banner-actions">
            <ReadAgain subject={subject} reading={view.reading} className="quiet" />
          </div>
        </section>
      )}
      {view.askOwn && <OwnAsk subject={subject} files={view.files.map((f) => f.name)} inClass={view.inClass} />}
      {view.askWeekOne && <WeekOneAsk subject={subject} />}
    </div>
  );
}

/** A long passage or several changed dates scroll with the exams they belong to. */
function ExamAsks({ subject, view }: { subject: string; view: TimetableView }) {
  const waiting = view.askOwn || view.askWeekOne ? [] : view.exams.filter((e) => e.state === "ask");
  const dates = view.exams.filter((e) => e.fileDate !== null && e.goal !== null);
  const first = waiting[0];
  return (
    <div className="goal-banners timetable-asks">
      {first !== undefined && <ExamAsk key={first.id} subject={subject} exam={first} waiting={waiting.length} goals={view.goals} />}
      {dates.map((exam) => (
        <DateAsk key={exam.id} subject={subject} exam={exam} />
      ))}
    </div>
  );
}

/** Whether the files' dates are the user's own class's, for this term: no date of a file is used before a yes. */
function OwnAsk({ subject, files, inClass }: { subject: string; files: readonly string[]; inClass: boolean }) {
  const answer = useWork(`timetable-own/${subject}`);
  const say = (own: boolean): void => void answer.run(() => window.otto.answerTimetableOwn(subject, own));
  const yes = inClass ? "With these dates, a topic’s notes start once your class has covered it." : "If you confirm, the timetable uses the dates in the files.";
  return (
    <section className="goal-banner" data-destination="timetable" aria-label="Whose timetable this is">
      <p className="goal-banner-question with-tip">
        {files.length === 1 ? `Is “${files[0]}” your class’s timetable for this term?` : "Are these dates for your class this term?"}
        <FloatTip label="About: your own class's timetable" tip={`${yes} Otherwise the topics and exams stay listed without dates. You can add your own dates.`} />
      </p>
      <div className="goal-banner-actions">
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say(false)}>
          No
        </button>
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say(true)}>
          Yes
        </button>
      </div>
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </section>
  );
}

/** The day week 1 starts, for files that number their weeks and give no days. */
function WeekOneAsk({ subject }: { subject: string }) {
  const answer = useWork(`timetable-week-one/${subject}`);
  const [day, setDay] = useLasting(`timetable/${subject}/week-one`, "");
  return (
    <section className="goal-banner" data-destination="timetable" aria-label="The day week 1 starts">
      <p className="goal-banner-question with-tip">
        <label htmlFor={`week-one-${subject}`}>Which day does week 1 start?</label>
        <FloatTip label="About: the day week 1 starts" tip="The files number their weeks and give no days. Each week’s rows are dated from this day." />
      </p>
      <div className="goal-banner-actions">
        <input id={`week-one-${subject}`} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        <button type="button" className="quiet" disabled={day === "" || answer.working} onClick={() => void answer.run(() => window.otto.setTimetableWeekOne(subject, day))}>
          Save
        </button>
      </div>
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </section>
  );
}

/**
 * One exam offered as a goal, with the file's lines and what the goal would cover side by side. It is made into a goal, linked to
 * a goal the user has (never a second one for the same exam), or is no goal. The next exam shows when this one is answered.
 */
function ExamAsk({ subject, exam, waiting, goals }: { subject: string; exam: TimetableExam; waiting: number; goals: readonly LinkableGoal[] }) {
  const answer = useWork(`timetable-exam/${subject}`);
  const say = (said: ExamAnswer): void => void answer.run(() => window.otto.answerExam(subject, exam.id, said));
  const likely = goals.find((g) => g.id === exam.likely) ?? null;
  const others = goals.filter((g) => g.id !== likely?.id);
  return (
    <section className="goal-banner" data-destination="exam" aria-label={`A goal for ${exam.title}`}>
      <p className="goal-banner-question with-tip">
        Make a goal for “{exam.title}”{exam.date === null ? "" : ` on ${formatDay(exam.date)}`}?{waiting > 1 && <span className="plan-count">({waiting} to answer)</span>}
        <FloatTip
          label="About: an exam as a goal"
          tip="A goal lets Review and Practice plan for the exam. Linking uses an existing goal and its date. You can change what it covers on Goals."
        />
      </p>
      <div className="goal-banner-actions">
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say({ kind: "none" })}>
          Not a goal
        </button>
        {others.length > 0 && (
          <select aria-label="Link to a goal you have" value="" disabled={answer.working} onChange={(e) => say({ kind: "link", goalId: Number(e.target.value) })}>
            <option value="" disabled>
              Link to a goal…
            </option>
            {others.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say({ kind: "make" })}>
          {likely === null ? "Make a goal" : "Make a new goal"}
        </button>
        {likely !== null && (
          <button type="button" className="quiet" disabled={answer.working} onClick={() => say({ kind: "link", goalId: likely.id })}>
            Link to “{likely.name}”
          </button>
        )}
      </div>
      <div className="materials-pair">
        {exam.passage !== "" && (
          <div>
            <p className="label">{exam.file === null ? "The file" : exam.file}</p>
            <p className="materials-quote">{exam.passage}</p>
          </div>
        )}
        <div>
          <p className="label">The goal would cover</p>
          <p className="materials-quote">{exam.goalCovers}</p>
        </div>
      </div>
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </section>
  );
}

/** A linked exam whose files now give another day than its goal has: the user says which day holds. */
function DateAsk({ subject, exam }: { subject: string; exam: TimetableExam }) {
  const answer = useWork(`timetable-exam-date/${subject}/${exam.id}`);
  if (exam.fileDate === null || exam.goal === null) return null;
  const say = (use: boolean): void => void answer.run(() => window.otto.answerExamDate(subject, exam.id, use));
  return (
    <section className="goal-banner" data-destination="date" aria-label={`A new date for ${exam.title}`}>
      <p className="goal-banner-question with-tip">
        Your files give {formatDay(exam.fileDate)} for “{exam.title}”. Move its goal{exam.date === null ? "" : ` from ${formatDay(exam.date)}`}?
        <FloatTip label="About: an exam's new date" tip={`Move it: the goal “${exam.goal.name}” gets the new day, and Review and the goal’s Practice schedule plan for that day.`} />
      </p>
      <div className="goal-banner-actions">
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say(false)}>
          {exam.date === null ? "Keep it undated" : `Keep ${formatDay(exam.date)}`}
        </button>
        <button type="button" className="quiet" disabled={answer.working} onClick={() => say(true)}>
          Move it
        </button>
      </div>
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </section>
  );
}

/** The button that has the files read again, in one call. */
function ReadAgain({ subject, reading, className }: { subject: string; reading: boolean; className: string }) {
  const read = useWork(`timetable-read/${subject}`);
  return (
    <>
      <WorkButton className={className} working={reading || read.working} workingLabel="Reading…" tick={false} onClick={() => void read.run(() => window.otto.readTimetableAgain(subject))}>
        Read again
      </WorkButton>
      {read.error !== null && <WorkError>{read.error}</WorkError>}
    </>
  );
}

// ---- The tables -------------------------------------------------------------------------------------

/** What an exam's row says after its name: it waits for the user's word on a goal, or its files give a new day. */
function examTag(exam: TimetableExam): ReactNode {
  if (exam.fileDate !== null && exam.goal !== null) return <RowState tone="changed">New date</RowState>;
  return exam.state === "ask" ? <RowState tone="new">New</RowState> : null;
}

/** A topic's part of a table whose course follows the class's pace: whether the class has covered it. */
const paceOf = (row: TimetableRow | TimetableExam | TimetableTopic): TimetableTopic | null => ("covered" in row ? row : null);

/** Each edit, including the Add row, keeps its own draft through a tab change or a collapsed group. */
function EditableRow({ subject, kind, row, paced }: { subject: string; kind: TimetableKind; row: TimetableTopic | TimetableExam | null; paced: boolean }) {
  const key = `timetable/${subject}/draft/${kind}/${row?.id ?? "add"}`;
  const [draft, setDraft] = useLasting<Draft | null>(key, null);
  const save = useWork(`${key}/save`);
  const [focus, setFocus] = useState(false);
  if (row && !draft) {
    const change = () => {
      setFocus(true);
      setDraft({ id: row.id, kind, title: row.title, date: row.date ?? "" });
    };
    return <ShownRow subject={subject} kind={kind} row={row} paced={paced} onChange={change} />;
  }
  const current = draft ?? { id: null, kind, title: "", date: "" };
  const cancel = () => {
    forgetLasting(`${key}/save`);
    setDraft(null);
  };
  const send = () => void save.run(async () => {
    const result = await window.otto.saveTimetableRow(subject, { ...current, date: current.date || null });
    if (result.ok) setDraft(null);
    return result;
  });
  return (
    <EditRow draft={current} row={row} exam={kind === "exam"} paced={paced} focus={focus} busy={save.working}
      error={save.error} onChange={setDraft} onSave={send} onCancel={cancel} />
  );
}

const groupKey = (subject: string, id: string) => `timetable/${subject}/collapsed/${id}`;

/** Paced topics are grouped by what the class has covered. The last row always adds an item. */
function RowTable({ subject, kind, rows, paced }: { subject: string; kind: TimetableKind; rows: readonly TimetableTopic[] | readonly TimetableExam[]; paced: boolean }) {
  const exam = kind === "exam";
  const shown = (list: readonly (TimetableTopic | TimetableExam)[]) =>
    list.map((row) => <EditableRow key={row.id} subject={subject} kind={kind} row={row} paced={paced} />);
  const add = <EditableRow subject={subject} kind={kind} row={null} paced={paced} />;
  const covered = rows.filter((r) => paceOf(r)?.covered !== false);
  const waiting = rows.filter((r) => paceOf(r)?.covered === false);
  const groups = [groupKey(subject, "covered"), groupKey(subject, "waiting")];
  const expanded = useOpenCount(groups) < groups.length;
  return (
    <>
      <table className={`plan-table timetable-table${exam ? " is-exams" : ""}${paced ? " grouped" : ""}`}>
        <thead>
          <tr>
            <th scope="col" className="plan-col-name">
              {paced && covered.length > 0 && waiting.length > 0 && (
                <button type="button" className="plan-all-chev" aria-expanded={expanded} aria-label={expanded ? "Collapse all topic groups" : "Expand all topic groups"} title={expanded ? "Collapse all" : "Expand all"} onClick={() => setFolds(groups, expanded)}>
                  <ChevronRight {...ICON} size={16} className="chev" />
                </button>
              )}
              {exam ? "Exam" : "Topic"}
            </th>
            <th scope="col" className="tt-col-when">
              {exam ? "Date" : "When"}
            </th>
            {exam && <th scope="col">Covers</th>}
            {exam && <th scope="col">Goal</th>}
            {paced && (
              <th scope="col" className="tt-col-notes">
                <ColumnName name="Notes" tip="Notes for this topic start once your class has covered it. Start now lets you study them earlier." />
              </th>
            )}
            <th scope="col" className="tt-col-menu">
              <span className="visually-hidden">Start, change, remove or add</span>
            </th>
          </tr>
        </thead>
        {paced ? (
          <>
            <TopicGroup subject={subject} id="covered" name="Covered in class" count={covered.length}>
              {shown(covered)}
            </TopicGroup>
            <TopicGroup subject={subject} id="waiting" name="Not covered yet" count={waiting.length}>
              {shown(waiting)}
            </TopicGroup>
            <tbody>{add}</tbody>
          </>
        ) : (
          <tbody>
            {shown(rows)}
            {add}
          </tbody>
        )}
      </table>
    </>
  );
}

/**
 * One of the two groups of a class's topics: its name with the number of its topics, pressed to collapse and expand its rows. The
 * place where the first group ends and the second begins is the class's "Covered through" mark.
 */
function TopicGroup({ subject, id, name, count, children }: { subject: string; id: "covered" | "waiting"; name: string; count: number; children: ReactNode }) {
  const [collapsed, toggle] = useFold(groupKey(subject, id));
  if (count === 0) return null;
  return (
    <tbody>
      <tr className="plan-section-row">
        <th scope="rowgroup" colSpan={4} className="plan-name">
          <RowButton open={!collapsed} onToggle={toggle}>
            <span className="name">{name}</span>
            <span className="plan-count">({count})</span>
          </RowButton>
        </th>
      </tr>
      {!collapsed && children}
    </tbody>
  );
}

/**
 * One row as it is read: its name, with the file's lines while the pointer rests on it, when it is, and its three dots. A topic
 * the class has not covered yet has "Start now" before the dots.
 */
function ShownRow({ subject, kind, row, paced, onChange }: { subject: string; kind: TimetableKind; row: TimetableTopic | TimetableExam; paced: boolean; onChange: () => void }) {
  const when = whenOf(row);
  const exam = "state" in row ? row : null;
  const topic = paced ? paceOf(row) : null;
  const start = useWork(`timetable-start/${subject}/${row.id}`);
  return (
    <tr className={paced ? "plan-item-row" : undefined}>
      <th scope="row" className="plan-name">
        {row.passage === "" ? (
          <span className="name">{row.title}</span>
        ) : (
          <HoverNote note={`${row.file === null ? "" : `${row.file}: `}${row.passage}`} className="name">
            {row.title}
          </HoverNote>
        )}
        {exam !== null && examTag(exam)}
      </th>
      <td className={when.quiet ? "tt-when tt-quiet" : "tt-when"}>{when.words}</td>
      {exam !== null && <td className="tt-covers"><ClippedWords kind={exam.covers} /></td>}
      {exam !== null && <td className={exam.goal === null ? "tt-goal tt-quiet" : "tt-goal"}>{exam.goal !== null ? exam.goal.name : exam.state === "none" ? "None" : ""}</td>}
      {topic !== null && <td className="tt-notes">{topic.notes}</td>}
      <td className="tt-menu">
        <span className="tt-row-buttons">
          {/* A topic that teaches no note of the course has nothing to start. */}
          {topic?.covered === false && topic.notes > 0 && (
            <WorkButton className="quiet small" working={start.working} workingLabel="Starting…" tick={false} onClick={() => void start.run(() => window.otto.startTimetableTopic(subject, row.id))}>
              Start now
            </WorkButton>
          )}
          <RowMenu subject={subject} kind={kind} row={row} paced={paced} onChange={onChange} />
        </span>
        {start.error !== null && <WorkError>{start.error}</WorkError>}
      </td>
    </tr>
  );
}

/**
 * A row being typed: its name and its day. Enter saves it. For a row that exists, the other cells stay as they are. While a save
 * runs the fields are read-only, not disabled, so the keyboard stays in them and the next topic can be typed at once.
 */
function EditRow({ draft, row, exam, paced, focus, busy, error, onChange, onSave, onCancel }: {
  draft: Draft;
  row: TimetableTopic | TimetableExam | null;
  exam: boolean;
  paced: boolean;
  focus: boolean;
  busy: boolean;
  error: string | null;
  onChange: (next: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const what = exam ? "exam" : "topic";
  const ready = draft.title.trim() !== "" && !busy;
  const onKey = (e: { key: string }): void => {
    if (e.key === "Enter" && ready) onSave();
    if (e.key === "Escape" && !busy) onCancel();
  };
  const shown = row !== null && "state" in row ? row : null;
  const topic = paced && row !== null ? paceOf(row) : null;
  return (
    <tr className={`${row === null ? "tt-add-row" : "tt-edit-row"}${paced && row !== null ? " plan-item-row" : ""}`}>
      <td className="plan-name">
        <input
          type="text"
          aria-label={row === null ? `The name of ${exam ? "an exam" : "a topic"} to add` : `The name of the ${what}`}
          placeholder={row === null ? (exam ? "Add an exam" : "Add a topic") : undefined}
          value={draft.title}
          maxLength={GOAL_MAX}
          autoFocus={focus}
          readOnly={busy}
          onChange={(e) => onChange({ ...draft, title: e.target.value })}
          onKeyDown={onKey}
        />
        {error !== null && <WorkError>{error}</WorkError>}
      </td>
      <td className="tt-when">
        <input type="date" readOnly={busy} aria-label={row === null ? `The day of the ${what} to add` : `The day of the ${what}`} value={draft.date} onChange={(e) => onChange({ ...draft, date: e.target.value })} onKeyDown={onKey} />
        {row?.date && row.dateEnd && draft.date && <span className="tt-effect">First of {daysBetween(row.date, row.dateEnd) + 1} days</span>}
      </td>
      {exam && <td className="tt-covers">{shown && <ClippedWords kind={shown.covers} />}</td>}
      {exam && (
        <td className="tt-goal">
          {shown?.goal?.name}
          {shown?.goal && <span className="tt-effect">Changing the date also moves this goal.</span>}
        </td>
      )}
      {paced && <td className="tt-notes">{topic?.notes ?? ""}</td>}
      <td className="tt-menu tt-buttons">
        {row !== null && (
          <button type="button" className="quiet small" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="quiet small" disabled={!ready} onClick={onSave}>
          {row === null ? "Add" : "Save"}
        </button>
      </td>
    </tr>
  );
}

/**
 * A row's three dots: change it or take it away; for an exam, take back the user's word on its goal; for a topic of a class the
 * app keeps pace with, say that the class has covered the topics through this one.
 */
function RowMenu({ subject, kind, row, paced, onChange }: { subject: string; kind: TimetableKind; row: TimetableRow | TimetableExam; paced: boolean; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const exam = "state" in row ? row : null;
  async function run(act: () => Promise<{ ok: true } | { ok: false; reason: string }>): Promise<void> {
    const result = await act();
    if (result.ok) close();
    else setProblem(result.reason);
  }
  return (
    <>
      <button ref={button} type="button" className="lib-dots" aria-label={`More for ${row.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ellipsis {...ICON} size={18} />
      </button>
      {open && (
        <Popover rowControls anchor={button} align="end" onClose={close} className="pop-menu" label={`More for ${row.title}`} role="menu">
          {paced && kind === "topic" && (
            <button type="button" role="menuitem" onClick={() => void run(() => window.otto.setCoveredThrough(subject, row.id))}>
              Covered through here
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              close();
              onChange();
            }}
          >
            Change
          </button>
          {exam?.state === "goal" && (
            <button type="button" role="menuitem" onClick={() => void run(() => window.otto.answerExam(subject, row.id, { kind: "ask" }))}>
              Unlink its goal
            </button>
          )}
          {exam?.state === "none" && (
            <button type="button" role="menuitem" onClick={() => void run(() => window.otto.answerExam(subject, row.id, { kind: "ask" }))}>
              Ask about a goal again
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => void run(() => window.otto.removeTimetableRow(subject, row.id))}>
            Remove {kind === "exam" ? "the exam" : "the topic"}
          </button>
          {problem !== null && (
            <p className="uses-problem" role="alert">
              {problem}
            </p>
          )}
        </Popover>
      )}
    </>
  );
}

// ---- Under the box: where the timetable came from, and what is true of all of it ---------------------

/** How far a class runs from its timetable's days, in words: "1 week behind", "3 days ahead of". */
function shiftWords(shift: number): string {
  const days = Math.abs(shift);
  const span = days % 7 === 0 ? `${days / 7} ${days === 7 ? "week" : "weeks"}` : `${days} ${days === 1 ? "day" : "days"}`;
  return shift > 0 ? `${span} behind` : `${span} ahead of`;
}

/**
 * The files the timetable was read from with the button that reads them again, the day week 1 starts, the user's word on the
 * files' dates, and how far the class runs from the dates once the user has moved its "Covered through" mark.
 */
function Foot({ subject, view }: { subject: string; view: TimetableView }) {
  const own = useWork(`timetable-own/${subject}`);
  const week = useWork(`timetable-week-one/${subject}`);
  const follow = useWork(`timetable-follow/${subject}`);
  const shifted = view.paced && view.shift !== 0;
  if (view.files.length === 0 && !shifted) return null;
  return (
    <div className="timetable-foot" data-design-rules>
      {view.files.length > 0 && <p className="timetable-from">Read from {joined(view.files.map((f) => `“${f.name}”`))}</p>}
      {shifted && (
        <p className="timetable-shift">
          Your class runs {shiftWords(view.shift)} these dates
          <button type="button" className="quiet small" disabled={follow.working} onClick={() => void follow.run(() => window.otto.followTimetableDates(subject))}>
            Follow the dates
          </button>
        </p>
      )}
      {view.weekOne !== null && (
        <label className="timetable-week-one">
          Week 1 starts
          <input type="date" value={view.weekOne} disabled={week.working} onChange={(e) => e.target.value !== "" && void week.run(() => window.otto.setTimetableWeekOne(subject, e.target.value))} />
        </label>
      )}
      <div className="timetable-foot-actions">
        {view.own !== null && (
          <button type="button" className="quiet small" disabled={own.working} onClick={() => void own.run(() => window.otto.answerTimetableOwn(subject, view.own !== true))}>
            {view.own ? "Stop using the files’ dates" : "Use the files’ dates"}
          </button>
        )}
        {view.files.length > 0 && (view.failure === null || view.reading) && <ReadAgain subject={subject} reading={view.reading} className="quiet small" />}
      </div>
      {(own.error ?? week.error ?? follow.error) !== null && <WorkError>{own.error ?? week.error ?? follow.error}</WorkError>}
    </div>
  );
}

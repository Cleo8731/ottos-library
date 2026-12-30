// One line of a course's Timetable: a topic, or an exam that opens onto everything about it. A line is changed in its place, and the
// form that adds a line is the same form. Each line being typed keeps its own draft in the app's stores.
import { CalendarCheck, ChevronRight, Ellipsis } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { GOAL_MAX } from "../../shared/input-caps.ts";
import { daysBetween, type TimetableExam, type TimetableKind, type TimetableTopic, type TimetableView } from "../../shared/timetable.ts";
import { FoldBody, useFold } from "../Fold.tsx";
import { HoverNote } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { forgetLasting, useLasting } from "../lasting.ts";
import { Popover } from "../materials/Popover.tsx";
import { RowState } from "../TableParts.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { asksExams, ExamSchedule } from "./Asks.tsx";
import { isExam, shortWhen, undatedWords, type Line, type Row } from "./timeline.ts";

interface Draft {
  title: string;
  date: string;
}

const draftKey = (subject: string, kind: TimetableKind, id: number | "add"): string => `timetable/${subject}/draft/${kind}/${id}`;

export function ListLine({ subject, view, line, over }: { subject: string; view: TimetableView; line: Line; /** True for a line of what is behind the user. */ over: boolean }) {
  const { row } = line;
  const exam = isExam(row) ? row : null;
  const kind: TimetableKind = exam === null ? "topic" : "exam";
  const [draft, setDraft] = useLasting<Draft | null>(draftKey(subject, kind, row.id), null);
  const fold = `timetable/${subject}/exam/${row.id}`;
  const [open, toggle] = useFold(fold);
  const dots = useRef<HTMLButtonElement>(null);
  const typing = draft !== null;
  // The keyboard goes into the form with the press that opens it, and back to the line's dots when the form closes.
  const [pressed, setPressed] = useState(false);
  const wasTyping = useRef(typing);
  useEffect(() => {
    if (wasTyping.current && !typing) dots.current?.focus({ preventScroll: true });
    wasTyping.current = typing;
  }, [typing]);

  const detail = `timetable-exam-${row.id}`;
  return (
    <li className={`tt-line${exam === null ? "" : " is-exam"}${line.begins ? " begins" : ""}${over ? " is-over" : ""}`}>
      <span className="tt-week">{line.week !== null && `Week ${line.week}`}</span>
      {draft !== null ? (
        <LineForm subject={subject} kind={kind} row={row} draft={draft} focus={pressed} onChange={setDraft} onClose={() => setDraft(null)} />
      ) : (
        <>
          <span className="tt-when">{shortWhen(row, view.today)}</span>
          <div className="tt-main">
            {exam === null ? (
              <TopicName row={row as TimetableTopic} paced={view.paced} />
            ) : (
              <ExamName exam={exam} waits={asksExams(view) && exam.state === "ask"} open={open} onToggle={toggle} controls={detail} />
            )}
            <span className="tt-end">
              {exam?.schedule != null && !open && (
                <span className="tt-goal-mark" title={`Practice schedule: ${exam.schedule.name}`}>
                  <CalendarCheck {...ICON} size={16} aria-hidden="true" />
                  <span className="visually-hidden">Practice schedule: {exam.schedule.name}</span>
                </span>
              )}
              {exam === null && view.paced && <StartNow subject={subject} topic={row as TimetableTopic} dots={dots} />}
              <LineMenu
                subject={subject}
                row={row}
                paced={view.paced}
                dots={dots}
                onChange={() => {
                  setPressed(true);
                  setDraft({ title: row.title, date: row.date ?? "" });
                }}
              />
            </span>
          </div>
        </>
      )}
      {exam !== null && open && (
        <div className="tt-detail" id={detail}>
          <FoldBody id={fold}>
            <ExamWords exam={exam} />
            <ExamSchedule subject={subject} exam={exam} view={view} />
          </FoldBody>
        </div>
      )}
    </li>
  );
}

/** A topic's name with the number of its notes, where the class's pace starts them. The file's lines show at the name. */
function TopicName({ row, paced }: { row: TimetableTopic; paced: boolean }) {
  const words = undatedWords(row);
  return (
    <span className="tt-name">
      {row.passage === "" ? <span>{row.title}</span> : <HoverNote note={`${row.file === null ? "" : `${row.file}: `}${row.passage}`}>{row.title}</HoverNote>}
      {paced && (
        <span className="plan-count">
          {" "}
          ({row.notes}
          <span className="visually-hidden"> {row.notes === 1 ? "note" : "notes"}</span>)
        </span>
      )}
      {row.started && (
        <>
          {" "}
          <RowState tone="ok">Started</RowState>
        </>
      )}
      {words !== "" && <span className="tt-quiet"> {words}</span>}
    </span>
  );
}

/** An exam's name is the button that opens it. Closed, what it covers follows the name as far as the line has room. */
function ExamName({ exam, waits, open, onToggle, controls }: { exam: TimetableExam; waits: boolean; open: boolean; onToggle: () => void; controls: string }) {
  const words = [undatedWords(exam), open ? "" : exam.covers].filter((w) => w !== "").join(" · ");
  return (
    <button type="button" className="tt-exam" aria-expanded={open} aria-controls={open ? controls : undefined} onClick={onToggle}>
      <ChevronRight {...ICON} size={16} className="tt-chev" />
      <span className="tt-exam-name">
        {exam.title}{" "}
        {exam.fileDate !== null && exam.schedule !== null ? <RowState tone="changed">New date</RowState> : waits && <RowState tone="new">New</RowState>}
      </span>
      {words !== "" && (
        <span className="tt-preview">
          <span>{words}</span>
        </span>
      )}
    </button>
  );
}

/**
 * The file's own words on an exam. What it covers is most often a part of them: they are then given once, with the rest quieter.
 * Otherwise what it covers comes first. The file's name shows at its words.
 */
function ExamWords({ exam }: { exam: TimetableExam }) {
  const { covers } = exam;
  // A line break inside the words it covers would hide them in the passage.
  const [flat, part] = [exam.passage, covers].map((words) => words.replace(/\s+/g, " ").trim()) as [string, string];
  const at = part === "" ? -1 : flat.toLowerCase().indexOf(part.toLowerCase());
  const end = at + part.length;
  const words =
    at === -1 ? (
      <span className="tt-quote tt-quiet">{exam.passage}</span>
    ) : (
      <>
        <span className="tt-quiet">{flat.slice(0, at)}</span>
        {flat.slice(at, end)}
        <span className="tt-quiet">{flat.slice(end)}</span>
      </>
    );
  return (
    <>
      {at === -1 && covers !== "" && <p>{covers}</p>}
      {exam.passage !== "" && <p>{exam.file === null ? words : <HoverNote note={exam.file}>{words}</HoverNote>}</p>}
    </>
  );
}

/** "Start now", on a topic the class has not covered that has notes to start. */
function StartNow({ subject, topic, dots }: { subject: string; topic: TimetableTopic; dots: RefObject<HTMLButtonElement | null> }) {
  const start = useWork(`timetable-start/${subject}/${topic.id}`);
  const pressed = useRef(false);
  const offered = !topic.covered && !topic.started && topic.notes > 0;
  // The button goes once the topic is started, and the keyboard stays on its line.
  useEffect(() => {
    if (pressed.current && !offered) dots.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [offered, dots]);
  if (!offered) return null;
  const press = (): void => {
    pressed.current = true;
    void start.run(() => window.otto.startTimetableTopic(subject, topic.id));
  };
  return (
    <>
      <WorkButton className="quiet small" working={start.working} workingLabel="Starting…" tick={false} onClick={press}>
        Start now
      </WorkButton>
      {start.error !== null && <WorkError>{start.error}</WorkError>}
    </>
  );
}

// ---- A line being typed -------------------------------------------------------------------------------

/** The form that adds a line. It stays, empty, after one was added, with the keyboard in it. */
export function AddForm({ subject, kind, focus, onClose }: { subject: string; kind: TimetableKind; focus: boolean; onClose: () => void }) {
  const [draft, setDraft] = useLasting<Draft>(draftKey(subject, kind, "add"), { title: "", date: "" });
  return (
    <li className="tt-line begins">
      <span className="tt-week" />
      <LineForm subject={subject} kind={kind} row={null} draft={draft} focus={focus} onChange={setDraft} onClose={onClose} />
    </li>
  );
}

/**
 * A line's day and name. A line being changed has its fields where the day and the name stood, and starts in the day, which is what
 * moves. It has no button: Enter, or leaving the line, keeps what stands in it, and Escape puts back what it had. A new line starts with
 * its name and is added with its button or Enter. While a change is being kept the fields are read-only, not switched off, so the
 * keyboard stays in them.
 */
function LineForm({ subject, kind, row, draft, focus, onChange, onClose }: {
  subject: string;
  kind: TimetableKind;
  /** The line being changed; null for a new one. */
  row: Row | null;
  draft: Draft;
  focus: boolean;
  onChange: (next: Draft) => void;
  onClose: () => void;
}) {
  const key = draftKey(subject, kind, row?.id ?? "add");
  const save = useWork(`${key}/save`);
  const name = useRef<HTMLInputElement>(null);
  const ready = draft.title.trim() !== "" && !save.working;
  const schedule = row !== null && isExam(row) ? row.schedule : null;
  const dayMoves = row !== null && draft.date !== (row.date ?? "");
  const what = row === null ? `the ${kind} to add` : `the ${kind}`;

  const close = (): void => {
    forgetLasting(`${key}/save`);
    forgetLasting(key);
    onClose();
  };
  const keep = (): void => {
    if (!ready) return;
    void save.run(async () => {
      const result = await window.otto.saveTimetableRow(subject, { id: row?.id ?? null, kind, title: draft.title, date: draft.date || null });
      if (result.ok) {
        forgetLasting(key);
        if (row !== null) onClose();
        else name.current?.focus();
      }
      return result;
    });
  };
  const send = (e: FormEvent): void => {
    e.preventDefault();
    keep();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && !save.working) close();
    if (e.key === "Enter" && row !== null) {
      e.preventDefault();
      keep();
    }
  };
  const onLeave = (e: FocusEvent<HTMLFormElement>): void => {
    // From one field to the other, or the window lost the focus: the user is still at the line.
    if (row === null || save.working || e.currentTarget.contains(e.relatedTarget as Node | null) || e.currentTarget.contains(e.currentTarget.ownerDocument.activeElement)) return;
    if (!ready || (draft.title.trim() === row.title && !dayMoves)) close();
    else keep();
  };
  const day = (
    <input
      type="date"
      aria-label={`The day of ${what}`}
      value={draft.date}
      autoFocus={focus && row !== null}
      readOnly={save.working}
      onChange={(e) => onChange({ ...draft, date: e.target.value })}
    />
  );
  return (
    <form className="tt-form" onSubmit={send} onKeyDown={onKey} onBlur={onLeave}>
      {row !== null && day}
      <input
        ref={name}
        type="text"
        aria-label={`The name of ${what}`}
        placeholder={row === null ? (kind === "exam" ? "Exam" : "Topic") : undefined}
        value={draft.title}
        maxLength={GOAL_MAX}
        autoFocus={focus && row === null}
        readOnly={save.working}
        onChange={(e) => onChange({ ...draft, title: e.target.value })}
      />
      {row === null && day}
      {row === null && (
        <span className="tt-end">
          <button type="submit" className="quiet small" disabled={!ready}>
            Add
          </button>
          <button type="button" className="quiet small" disabled={save.working} onClick={close}>
            Close
          </button>
        </span>
      )}
      {row?.date != null && row.dateEnd !== null && draft.date !== "" && <p className="tt-effect">The first of {daysBetween(row.date, row.dateEnd) + 1} days</p>}
      {schedule !== null && dayMoves && <p className="tt-effect">Its practice schedule “{schedule.name}” moves to this day too.</p>}
      {save.error !== null && <WorkError>{save.error}</WorkError>}
    </form>
  );
}

// ---- A line's three dots -------------------------------------------------------------------------------

/** Change the line or take it away and, for a topic of a class the app keeps pace with, say that the class has covered the topics through it. */
function LineMenu({ subject, row, paced, dots, onChange }: { subject: string; row: Row; paced: boolean; dots: RefObject<HTMLButtonElement | null>; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const exam = isExam(row);
  async function run(act: () => Promise<{ ok: true } | { ok: false; reason: string }>, next?: HTMLElement | null): Promise<void> {
    const result = await act();
    if (!result.ok) return setProblem(result.reason);
    close();
    (next ?? dots.current)?.focus({ preventScroll: true });
  }
  /** The dots of the line under this one, or over it, which take the keyboard when this line goes. */
  const neighbour = (): HTMLElement | null => {
    const line = dots.current?.closest("li");
    return line?.nextElementSibling?.querySelector<HTMLElement>(".lib-dots") ?? line?.previousElementSibling?.querySelector<HTMLElement>(".lib-dots") ?? null;
  };
  return (
    <>
      <button
        ref={dots}
        type="button"
        className="lib-dots"
        aria-label={`More for ${row.title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setProblem(null);
          setOpen(!open);
        }}
      >
        <Ellipsis {...ICON} size={18} />
      </button>
      {open && (
        <Popover rowControls anchor={dots} align="end" onClose={close} className="pop-menu" label={`More for ${row.title}`} role="menu">
          {paced && !exam && (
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
          <button type="button" role="menuitem" onClick={() => void run(() => window.otto.removeTimetableRow(subject, row.id), neighbour())}>
            Remove {exam ? "the exam" : "the topic"}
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

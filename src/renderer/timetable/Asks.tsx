// What needs the user's answer on a course's Timetable, over its list: a read that did not work out, whether the files' dates are
// their own class's, the day week 1 starts, an exam's new day, and a practice schedule for the next exam. A question is a banner as wide as the page,
// its words whole and its buttons under them. Questions of one kind come one at a time, with how many there are.
import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import type { ExamAnswer, LinkableSchedule, TimetableExam, TimetableView } from "../../shared/timetable.ts";
import { formatDay } from "../format-day.ts";
import { FloatTip, HoverNote } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { useLasting } from "../lasting.ts";
import { onePress } from "../next-question.ts";
import { openSchedule } from "../practice/open-schedule.ts";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";

/** An exam is asked about once the timetable itself is confirmed, since its day is one of the files' dates. */
export const asksExams = (view: TimetableView): boolean => !view.askOwn && !view.askWeekOne;

export function Asks({ subject, view }: { subject: string; view: TimetableView }) {
  const failed = view.failure !== null && !view.reading;
  const waiting = asksExams(view) ? view.exams.filter((e) => e.state === "ask") : [];
  const moved = view.exams.filter((e) => e.fileDate !== null && e.schedule !== null);
  if (!failed && !view.askOwn && !view.askWeekOne && waiting.length === 0 && moved.length === 0) return null;
  return (
    <div className="banners timetable-asks">
      {failed && (
        <section className="banner is-trouble" data-destination="timetable-failure" aria-label="The timetable could not be read">
          <p className="banner-question">
            <TriangleAlert {...ICON} size={15} className="banner-mark" />
            {view.failure}
          </p>
          <div className="tt-buttons">
            <ReadAgain subject={subject} reading={view.reading} />
          </div>
        </section>
      )}
      {view.askOwn && <OwnAsk subject={subject} files={view.files.map((f) => f.name)} inClass={view.inClass} />}
      {view.askWeekOne && <WeekOneAsk subject={subject} />}
      {moved[0] !== undefined && <DateAsk subject={subject} exam={moved[0]} waiting={moved.length} />}
      {waiting[0] !== undefined && <ExamAsk subject={subject} exam={waiting[0]} schedules={view.schedules} />}
    </div>
  );
}

/** The button that has the files read again, in one call. */
export function ReadAgain({ subject, reading }: { subject: string; reading: boolean }) {
  const read = useWork(`timetable-read/${subject}`);
  return (
    <>
      <WorkButton className="quiet small" working={reading || read.working} workingLabel="Reading…" tick={false} onClick={() => void read.run(() => window.otto.readTimetableAgain(subject))}>
        Read again
      </WorkButton>
      {read.error !== null && <WorkError>{read.error}</WorkError>}
    </>
  );
}

/** One question: its words, what the answer turns on, then its buttons. */
function Ask({ about, target, question, tip, waiting = 1, children, error, root }: {
  /** What the question is about, for a screen reader. */
  about: string;
  /** The name a banner of another page points at it by (banner-target.ts). */
  target: string;
  question: ReactNode;
  tip: string;
  /** How many questions of its kind wait, this one included. */
  waiting?: number;
  children: ReactNode;
  error: string | null;
  root?: RefObject<HTMLElement | null>;
}) {
  return (
    <section ref={root} className="banner" data-destination={target} aria-label={about} {...onePress}>
      <p className="banner-question">
        {question}{" "}
        <span className="tt-together">
          {waiting > 1 && <span className="plan-count">({waiting} to answer)</span>}
          <FloatTip label={`About: ${about}`} tip={tip} />
        </span>
      </p>
      {children}
      {error !== null && <WorkError>{error}</WorkError>}
    </section>
  );
}

/**
 * An answer takes its button away: a question gives its place to the next one of its kind, and an exam's answers to its schedule. The
 * keyboard then moves to the first button of what is shown there now, so several questions can be answered without the pointer.
 */
function useKeyboardStays<T extends HTMLElement = HTMLElement>(shown: number | string, busy: boolean): { root: RefObject<T | null>; answered: () => void } {
  const root = useRef<T>(null);
  const from = useRef<number | string | null>(null);
  useEffect(() => {
    // While the answer is still being kept, the buttons are off.
    if (from.current === null || from.current === shown || busy) return;
    from.current = null;
    root.current?.querySelector<HTMLElement>("button.small:enabled")?.focus({ preventScroll: true });
  }, [shown, busy]);
  return { root, answered: () => void (from.current = shown) };
}

/** Whether the files' dates are the user's own class's, for this term: no date of a file is used before a yes. */
function OwnAsk({ subject, files, inClass }: { subject: string; files: readonly string[]; inClass: boolean }) {
  const answer = useWork(`timetable-own/${subject}`);
  const say = (own: boolean): void => void answer.run(() => window.otto.answerTimetableOwn(subject, own));
  const yes = inClass ? "With these dates, a topic’s notes start once your class has covered it." : "If you confirm, the timetable uses the dates in the files.";
  return (
    <Ask
      about="your own class's timetable"
      target="timetable"
      question={files.length === 1 ? `Is “${files[0]}” your class’s timetable for this term?` : "Are these dates for your class this term?"}
      tip={`${yes} Otherwise the topics and exams stay listed without dates. You can add your own dates.`}
      error={answer.error}
    >
      <div className="tt-buttons">
        <button type="button" className="quiet small" disabled={answer.working} onClick={() => say(true)}>
          Yes
        </button>
        <button type="button" className="quiet small" disabled={answer.working} onClick={() => say(false)}>
          No
        </button>
      </div>
    </Ask>
  );
}

/** The day week 1 starts, for files that number their weeks and give no days. */
function WeekOneAsk({ subject }: { subject: string }) {
  const answer = useWork(`timetable-week-one/${subject}`);
  const [day, setDay] = useLasting(`timetable/${subject}/week-one`, "");
  return (
    <Ask
      about="the day week 1 starts"
      target="timetable"
      question={<label htmlFor={`week-one-${subject}`}>Which day does week 1 start?</label>}
      tip="The files number their weeks and give no days. Each week’s rows are dated from this day."
      error={answer.error}
    >
      <div className="tt-buttons">
        <input id={`week-one-${subject}`} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        <button type="button" className="quiet small" disabled={day === "" || answer.working} onClick={() => void answer.run(() => window.otto.setTimetableWeekOne(subject, day))}>
          Save
        </button>
      </div>
    </Ask>
  );
}

/** An exam whose files now give another day than its schedule has: the user says which day holds. */
function DateAsk({ subject, exam, waiting }: { subject: string; exam: TimetableExam; waiting: number }) {
  const answer = useWork(`timetable-exam-date/${subject}/${exam.id}`);
  const { root, answered } = useKeyboardStays(exam.id, answer.working);
  if (exam.fileDate === null || exam.schedule === null) return null;
  const say = (use: boolean): void => {
    answered();
    void answer.run(() => window.otto.answerExamDate(subject, exam.id, use));
  };
  return (
    <Ask
      root={root}
      about={`a new date for ${exam.title}`}
      target="date"
      question={`Your files give ${formatDay(exam.fileDate)} for “${exam.title}”. Move its schedule${exam.date === null ? "" : ` from ${formatDay(exam.date)}`}?`}
      tip={`Move it: the practice schedule “${exam.schedule.name}” gets the new day, and its practice and reviews are fitted to that day.`}
      waiting={waiting}
      error={answer.error}
    >
      <div className="tt-buttons">
        <button type="button" className="quiet small" disabled={answer.working} onClick={() => say(true)}>
          Move it
        </button>
        <button type="button" className="quiet small" disabled={answer.working} onClick={() => say(false)}>
          {exam.date === null ? "Keep it undated" : `Keep ${formatDay(exam.date)}`}
        </button>
      </div>
    </Ask>
  );
}

/** An exam offered as a practice schedule, with the file's words and what the schedule would cover, since the answer turns on both. */
function ExamAsk({ subject, exam, schedules }: { subject: string; exam: TimetableExam; schedules: readonly LinkableSchedule[] }) {
  const { error, working } = useWork(examWork(subject, exam));
  const { root, answered } = useKeyboardStays(exam.id, working);
  return (
    <Ask
      root={root}
      about={`a practice schedule for ${exam.title}`}
      target="exam"
      question={`Make a practice schedule for “${exam.title}”${exam.date === null ? "" : ` on ${formatDay(exam.date)}`}?`}
      tip="A schedule plans your practice for the days before the exam, and Review aims for your level until then. You check the skills it covers first. Linking uses a schedule you already have."
      error={error}
    >
      <dl className="tt-facts">
        <dt>It would cover</dt>
        <dd>{exam.wouldCover}</dd>
        {exam.passage !== "" && (
          <>
            <dt>{exam.file === null ? "The file says" : <HoverNote note={exam.file}>The file says</HoverNote>}</dt>
            <dd className="tt-quote">{exam.passage}</dd>
          </>
        )}
      </dl>
      <ScheduleAnswers subject={subject} exam={exam} schedules={schedules} onAnswer={answered} />
    </Ask>
  );
}

const examWork = (subject: string, exam: TimetableExam): string => `timetable-exam/${subject}/${exam.id}`;

/**
 * The answers to an exam as a practice schedule: one made for it, a link to one the user has (never a second for the same exam), or none.
 * The schedule that is most likely for the exam already comes first. An exam the user wanted none for still offers the other two. A schedule
 * just made opens on Practice, where its skills wait for the user's look.
 */
export function ScheduleAnswers({ subject, exam, schedules, onAnswer }: { subject: string; exam: TimetableExam; schedules: readonly LinkableSchedule[]; onAnswer?: () => void }) {
  const answer = useWork(examWork(subject, exam));
  const say = (said: ExamAnswer): void => {
    onAnswer?.();
    void answer.run(async () => {
      const result = await window.otto.answerExam(subject, exam.id, said);
      if (result.ok && result.scheduleId !== undefined) openSchedule(result.scheduleId);
      return result;
    });
  };
  const likely = schedules.find((g) => g.id === exam.likely) ?? null;
  const others = schedules.filter((g) => g.id !== likely?.id);
  return (
    <div className="tt-buttons">
      {likely !== null && (
        <button type="button" className="quiet small" disabled={answer.working} onClick={() => say({ kind: "link", goalId: likely.id })}>
          Link to “{likely.name}”
        </button>
      )}
      <button type="button" className="quiet small" disabled={answer.working} onClick={() => say({ kind: "make" })}>
        {likely === null ? "Make a schedule" : "Make a new schedule"}
      </button>
      {others.length > 0 && (
        <select aria-label="Link to a schedule you have" value="" disabled={answer.working} onChange={(e) => say({ kind: "link", goalId: Number(e.target.value) })}>
          <option value="" disabled>
            Link to a schedule…
          </option>
          {others.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      )}
      {exam.state === "ask" && (
        <button type="button" className="quiet small" disabled={answer.working} onClick={() => say({ kind: "none" })}>
          No schedule
        </button>
      )}
    </div>
  );
}

/** What an opened exam says of its schedule, and what can be done about it. An exam that is over is offered none. */
export function ExamSchedule({ subject, exam, view }: { subject: string; exam: TimetableExam; view: TimetableView }) {
  const answer = useWork(examWork(subject, exam));
  const { root, answered } = useKeyboardStays<HTMLDivElement>(exam.schedule === null ? exam.state : exam.schedule.id, answer.working);
  if (exam.schedule !== null) {
    const { id, name } = exam.schedule;
    const unlink = (): void => {
      answered();
      void answer.run(() => window.otto.answerExam(subject, exam.id, { kind: "ask" }));
    };
    return (
      <div ref={root} className="tt-buttons">
        <span className="tt-goal-name">Practice schedule: {name}</span>
        <button type="button" className="quiet small" onClick={() => openSchedule(id)}>
          Open
        </button>
        <button type="button" className="quiet small" disabled={answer.working} onClick={unlink}>
          Unlink
        </button>
        {answer.error !== null && <WorkError>{answer.error}</WorkError>}
      </div>
    );
  }
  if (!asksExams(view) || exam.state === "passed" || (exam.date !== null && exam.date < view.today)) return null;
  if (exam.state === "no-skill") return <p>No idea it covers is at Apply, so there is no skill to practise for it.</p>;
  return (
    <div ref={root}>
      <p>A practice schedule would cover: {exam.wouldCover}</p>
      <ScheduleAnswers subject={subject} exam={exam} schedules={view.schedules} onAnswer={answered} />
      {answer.error !== null && <WorkError>{answer.error}</WorkError>}
    </div>
  );
}

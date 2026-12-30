// A course's Timetable (milestone 5b, step 6): what its class teaches and when, and its exams, read from the course's files of
// course facts (a syllabus, a schedule) and corrected by the user.
//
// The page is one list, the course in the order of time (timeline.ts). A week's number is said once, at its first line, and an
// exam stands in its place among the topics. An exam's line opens onto everything about it: the file's words on it, what it covers,
// and its practice schedule. "Exams", in the title's row, leaves the topics out. What is behind the user is one line that expands, so the page
// opens on what comes next. The page scrolls as a whole.
//
// What needs the user's answer stands over the list (Asks.tsx). What is true of the whole timetable and rarely changed ends the
// page: the files it was read from, the day week 1 starts, the user's word on the files' dates.
//
// In a course learned in class whose timetable has days, a topic's notes start once the class has covered the topic. The list then
// has two parts, covered in class and not covered yet, and the place where they meet is the class's "Covered through" mark: it
// follows the days, and "Covered through here" in a topic's three dots moves it. A topic not covered yet has "Start now", which
// starts its notes and leaves it where it is, so the timetable never holds a topic back.
//
// The page keeps what is shown, what is open and what is typed in the app's own stores, so they survive a change of page.
import { ChevronRight, Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TimetableKind, TimetableView } from "../../shared/timetable.ts";
import { useDestination } from "../banner-target.ts";
import { useCourseLink } from "../courses/course-links.ts";
import { DayField } from "../DayField.tsx";
import { FoldBody, useFold } from "../Fold.tsx";
import { FloatTip } from "../HoverNote.tsx";
import { ICON } from "../icons.tsx";
import { useLasting, WorkView } from "../lasting.ts";
import { PageMessage } from "../PageMessage.tsx";
import { useWork, WorkError } from "../WorkButton.tsx";
import { Asks, ReadAgain } from "./Asks.tsx";
import { AddForm, ListLine } from "./ListLine.tsx";
import { isExam, timelineOf, type Line } from "./timeline.ts";
import { useTimetable } from "./useTimetable.ts";
// The box a line's three dots open is the Materials page's.
import "../materials/materials.css";
import "./timetable.css";

/** "A", "A and B" or "A, B and C". */
function joined(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** `title` is the page's title, which shares its row with the page's own controls. */
export function TimetablePage({ subject, title }: { subject: string; title: ReactNode }) {
  const view = useTimetable(subject);
  if (view === undefined || view === null) {
    return (
      <>
        {title}
        {view === undefined && <p className="working">Loading the timetable…</p>}
      </>
    );
  }
  return <TimetableContent subject={subject} title={title} view={view} />;
}

export function TimetableContent({ subject, title, view }: { subject: string; title?: ReactNode; view: TimetableView }) {
  const [only, setOnly] = useLasting<"all" | "exams">(`timetable/${subject}/shown`, "all");
  const root = useDestination<HTMLDivElement>(`timetable/${subject}`);
  const rows = view.topics.length + view.exams.length;
  const message = rows === 0 ? emptyMessage(view) : null;
  if (message !== null) {
    return (
      <>
        {title}
        <EmptyMessage subject={subject} view={view} which={message} />
      </>
    );
  }
  // With no exam, or nothing but exams, both choices would show the same list.
  const canChoose = view.topics.length > 0 && view.exams.length > 0;
  return (
    <WorkView value={view}>
      <div className="timetable" ref={root} data-design-rules>
        <div className="tt-title-row">
          {title}
          {view.reading && (
            <p className="tt-reading" role="status">
              <span className="spinner" aria-hidden="true" />
              Reading the files…
            </p>
          )}
          {canChoose && (
            <div className="lib-sides" role="group" aria-label="What the timetable shows">
              <button type="button" aria-pressed={only === "all"} onClick={() => setOnly("all")}>
                Everything
              </button>
              <button type="button" aria-pressed={only === "exams"} onClick={() => setOnly("exams")}>
                <span>
                  Exams <span className="plan-count">({view.exams.length})</span>
                </span>
              </button>
            </div>
          )}
        </div>
        <Asks subject={subject} view={view} />
        {rows === 0 && view.failure === null && <PageMessage title="Your files list no topics and no exams." />}
        <List subject={subject} view={view} examsOnly={canChoose && only === "exams"} />
        <Foot subject={subject} view={view} />
      </div>
    </WorkView>
  );
}

// ---- A timetable with nothing in it ------------------------------------------------------------------

/** Which message a timetable with no rows shows in place of the page; null when it shows the page, where a row can be added. */
function emptyMessage(view: TimetableView): "none" | "after-yes" | "reading" | null {
  if (view.stage !== "made") return view.stage;
  return view.reading ? "reading" : null;
}

function EmptyMessage({ subject, view, which }: { subject: string; view: TimetableView; which: "none" | "after-yes" | "reading" }) {
  const open = useCourseLink(subject);
  if (which === "reading") {
    return (
      <PageMessage title="Reading the timetable…" className="timetable-reading">
        <p role="status">
          <span className="spinner" aria-hidden="true" />
          {joined(view.files.map((f) => f.name))}
        </p>
      </PageMessage>
    );
  }
  const none = which === "none";
  return (
    <PageMessage title={none ? "This course has no timetable yet." : "The timetable is read once you confirm the course plan."}>
      {none && <p>The app reads it from a syllabus or a class schedule in the course’s Materials.</p>}
      <p className="button-row">
        <button type="button" className="quiet" onClick={() => (none ? open("materials", "files") : open("plan", "proposal"))}>
          {none ? "Open Materials" : "Open the course plan"}
        </button>
      </p>
    </PageMessage>
  );
}

// ---- The list ----------------------------------------------------------------------------------------

function List({ subject, view, examsOnly }: { subject: string; view: TimetableView; examsOnly: boolean }) {
  const { past, ahead } = timelineOf(view, examsOnly);
  // The class's own words head the two parts only while the topics are shown: an exam is over by its day.
  const paced = view.paced && !examsOnly;
  // What is over is out of the way, unless nothing else is left to show.
  const pastFold = `timetable/${subject}/past/${ahead.length === 0}`;
  const [pastOpen, turn] = useFold(pastFold, ahead.length === 0);
  const topicsIn = (lines: readonly Line[]): number => lines.filter((l) => !isExam(l.row)).length;
  const line = (l: Line, over: boolean): ReactNode => <ListLine key={l.row.id} subject={subject} view={view} line={l} over={over} />;
  const lines = [...past, ...ahead];
  const kinds = `${lines.some((l) => l.week !== null) ? "" : " no-weeks"}${lines.some((l) => isExam(l.row)) ? "" : " no-exams"}${topicsIn(lines) > 0 ? "" : " no-topics"}`;
  // Collapsed, what is behind the class parts the list by itself. Expanded, the topics that follow get a head of their own.
  const marked = paced && ahead.length > 0 && (past.length === 0 || pastOpen);
  const pace = paced && ahead.length > 0 ? <ClassPace subject={subject} view={view} /> : null;
  // "Covered through here" can take its own line into the closed fold. The keyboard then goes to the fold's line.
  const list = useRef<HTMLOListElement>(null);
  const hadKeyboard = useRef(false);
  useEffect(() => {
    if (hadKeyboard.current && document.activeElement === document.body) list.current?.querySelector<HTMLElement>(".tt-head-button")?.focus({ preventScroll: true });
  }, [view]);
  return (
    <ol ref={list} className={`tt-list${kinds}`} onFocus={() => void (hadKeyboard.current = true)} onBlur={() => void (hadKeyboard.current = false)}>
      {past.length > 0 && (
        <li className="tt-head">
          <button type="button" className="tt-head-button" aria-expanded={pastOpen} onClick={turn}>
            <ChevronRight {...ICON} size={16} className="tt-chev" />
            <span>
              {paced ? "Covered in class" : "Earlier"} <span className="plan-count">({paced ? topicsIn(past) : past.length})</span>
            </span>
          </button>
          {!marked && pace}
        </li>
      )}
      {pastOpen && <FoldBody id={pastFold}>{past.map((l) => line(l, true))}</FoldBody>}
      {marked && (
        <li className="tt-head">
          <span className="tt-head-name">
            Not covered yet <span className="plan-count">({topicsIn(ahead)})</span>
          </span>
          {pace}
        </li>
      )}
      {ahead.map((l) => line(l, false))}
      <AddLine subject={subject} examsOnly={examsOnly} />
    </ol>
  );
}

/** How far a class runs from its timetable's days, in words: "1 week behind", "3 days ahead of". */
function shiftWords(shift: number): string {
  const days = Math.abs(shift);
  const span = days % 7 === 0 ? `${days / 7} ${days === 7 ? "week" : "weeks"}` : `${days} ${days === 1 ? "day" : "days"}`;
  return shift > 0 ? `${span} behind` : `${span} ahead of`;
}

/** What the class's pace does to the topics it has not covered, and how far the class is from the timetable's days once the user has said so. */
function ClassPace({ subject, view }: { subject: string; view: TimetableView }) {
  const follow = useWork(`timetable-follow/${subject}`);
  return (
    <>
      <FloatTip
        label="About: what your class has covered"
        tip="A topic’s notes start once your class has covered it. Start now lets you study them earlier. The number after a topic is how many notes it has."
      />
      {view.shift !== 0 && (
        <span className="tt-shift">
          Your class runs {shiftWords(view.shift)} these dates
          <button type="button" className="quiet small" disabled={follow.working} onClick={() => void follow.run(() => window.otto.followTimetableDates(subject))}>
            Follow the dates
          </button>
        </span>
      )}
      {follow.error !== null && <WorkError>{follow.error}</WorkError>}
    </>
  );
}

/**
 * The list's last line adds to it. The form stays after a topic was added, so the next one can be typed at once. The keyboard goes
 * into the form with the press that opens it, not when the user comes back to the page, and returns to the button when it closes.
 */
function AddLine({ subject, examsOnly }: { subject: string; examsOnly: boolean }) {
  const [adding, setAdding] = useLasting<TimetableKind | null>(`timetable/${subject}/adding`, null);
  const [pressed, setPressed] = useState<TimetableKind | null>(null);
  if (adding !== null) return <AddForm key={adding} subject={subject} kind={adding} focus={pressed !== null} onClose={() => setAdding(null)} />;
  const button = (kind: TimetableKind, words: string): ReactNode => (
    <button
      type="button"
      className="tt-add-button"
      autoFocus={pressed === kind}
      onClick={() => {
        setPressed(kind);
        setAdding(kind);
      }}
    >
      <Plus {...ICON} size={16} />
      {words}
    </button>
  );
  return (
    <li className="tt-add">
      {!examsOnly && button("topic", "Add a topic")}
      {button("exam", "Add an exam")}
    </li>
  );
}

// ---- The page's end: where the timetable came from, and what is true of all of it ---------------------

function Foot({ subject, view }: { subject: string; view: TimetableView }) {
  const own = useWork(`timetable-own/${subject}`);
  const week = useWork(`timetable-week-one/${subject}`);
  if (view.files.length === 0) return null;
  const error = own.error ?? week.error;
  return (
    <div className="tt-foot">
      <p>Read from {joined(view.files.map((f) => `“${f.name}”`))}</p>
      <div className="tt-buttons">
        {/* A read that failed offers another in its banner. */}
        {(view.failure === null || view.reading) && <ReadAgain subject={subject} reading={view.reading} />}
        {view.own !== null && (
          <button type="button" className="quiet small" disabled={own.working} onClick={() => void own.run(() => window.otto.answerTimetableOwn(subject, view.own !== true))}>
            {view.own ? "Stop using the files’ dates" : "Use the files’ dates"}
          </button>
        )}
        {view.weekOne !== null && (
          <label className="tt-week-one">
            Week 1 starts
            <DayField day={view.weekOne} disabled={week.working} onDay={(day) => void week.run(() => window.otto.setTimetableWeekOne(subject, day))} />
          </label>
        )}
      </div>
      {error !== null && <WorkError>{error}</WorkError>}
    </div>
  );
}

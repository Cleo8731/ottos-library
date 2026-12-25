// The courses' side of the Library. It shows the list of every course, one line each, or one course on a page of its own: the
// course's name, a banner for each thing that waits for the user, and the course's contents, drawn as a book's table of contents
// is: each chapter's name over its sections, and under each section its notes with how each stands, all in the plan's order. A
// section outside a chapter stands beside the chapters. A press on a course in the list opens its page, and the graph moves
// there; a chapter shows its sections until the user collapses it; a press on a section expands it in place; a press on a note
// marks it on both sides, and a second press opens it (LibraryScreen.tsx decides what a press does, and library-state.ts keeps
// which course is shown).
import { WorkView } from "../lasting.ts";
import { ArrowRight, ChevronRight, Ellipsis, LoaderCircle, Plus, SquareArrowOutUpRight, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { chapterRuns, writingCounts, writingStatus, type ChapterRun, type CoursesView, type LibrarianPause, type SubjectCourse } from "../../shared/courses.ts";
import type { SubjectToolsView, ToolsView } from "../../shared/finder.ts";
import type { PracticeView, SubjectPracticeView } from "../../shared/practice.ts";
import { courseNeeds, failedNotes, waiting, WRITING_STAGES, type CoursePageKind, type Need } from "../courses/course-needs.ts";
import { pointAt } from "../banner-target.ts";
import { CourseRetry } from "../courses/RetryBanner.tsx";
import { CoursePurpose } from "../courses/CoursePurpose.tsx";
import { RenameCourse } from "../courses/RenameCourse.tsx";
import { useFold } from "../Fold.tsx";
import { ICON } from "../icons.tsx";
import { canResumeNow, ResumeNowButton } from "../ResumeNow.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import { RowName, TreeOpener } from "../Tree.tsx";
import { useWork, WorkButton, WorkError } from "../WorkButton.tsx";
import { REGION_COLOUR_COUNT } from "./graph/colors.ts";
import type { Chosen, LeftAt } from "./library-state.ts";
import { isUnwritten, rowId, STATE_WORDS, type Outline as OutlineData, type OutlineNote, type OutlineSection } from "./outline.ts";
import "../banners.css";

/** What the courses' side can ask the page for. */
export interface OutlineActions {
  /** Shows the list of courses, one course, or the notes no course holds. */
  onAt: (at: LeftAt) => void;
  /** A section's row was opened or closed. `region` is the key of its area in the graph. */
  onSection: (code: string, region: string, opened: boolean) => void;
  /** A press on a note's row, in the course that lists it (null for a note no course holds). */
  onNote: (id: string, course: string | null) => void;
  onOpenNote: (id: string) => void;
  onOpenWindow: (id: string) => void;
  /** Opens a page of a course across the Library. */
  onPage: (code: string, what: CoursePageKind) => void;
  onCourseSettings: (code: string) => void;
  onAdd: () => void;
}

interface Props extends OutlineActions {
  courses: CoursesView;
  outline: OutlineData;
  tools: ToolsView | null;
  practice: PracticeView | null;
  /** What the side shows: the list, one course, or the notes no course holds. */
  at: LeftAt;
  chosen: Chosen | null;
  /** The colour of a note's dot, as the graph draws it. */
  dotOf: (id: string) => string;
}

/** The name of the notes no course holds, where they are listed with the courses. */
const LOOSE = "Notes in no course";

/** How many of the notes no course holds have their text: the number in brackets after their name. */
const looseCount = (notes: readonly OutlineNote[]): number => notes.filter((n) => !isUnwritten(n.state)).length;

/** A course's colour, as the graph shades its sections: the mark before its name takes it. */
const colourOf = (course: SubjectCourse): React.CSSProperties => ({ "--c": `var(--graph-region-${course.order % REGION_COLOUR_COUNT})` }) as React.CSSProperties;

export function Outline({ courses, outline, tools, practice, at, chosen, dotOf, ...actions }: Props) {
  const course = at.kind === "course" ? courses.subjects.find((c) => c.code === at.code) : undefined;
  return (
    <section className="lib-courses" aria-label="Courses">
      {course !== undefined ? (
        <>
          <CourseSide
            key={course.code}
            course={course}
            sections={outline.courses.find((c) => c.code === course.code)?.sections ?? []}
            tools={tools?.subjects.find((t) => t.subject === course.code) ?? null}
            practice={practice?.subjects.find((p) => p.subject === course.code) ?? null}
            pause={courses.pause}
            writing={writingNow(course, courses)}
            chosen={chosen}
            dotOf={dotOf}
            {...actions}
          />
        </>
      ) : at.kind === "loose" && outline.loose.length > 0 ? (
        <>
          <div className="lib-course-head">
            <h2 className="lib-course-title">
              <span className="name">{LOOSE}</span>
              <span className="lib-count">({looseCount(outline.loose)})</span>
            </h2>
          </div>
          <TreeScroll place="library/loose">
            <ul className="tree lib-tree">
              {outline.loose.map((note) => (
                <NoteRow key={note.id} note={note} course={null} chosen={chosen?.id === note.id} dot={dotOf(note.id)} {...actions} />
              ))}
            </ul>
          </TreeScroll>
        </>
      ) : (
        <CourseList courses={courses} outline={outline} tools={tools} practice={practice} onAt={actions.onAt} onAdd={actions.onAdd} />
      )}
    </section>
  );
}

/** Why nothing is being written now (the usage stop, Claude's own limit, a sign-in problem), with the button that goes on. */
function PauseNotice({ pause }: { pause: LibrarianPause }) {
  const resume = useWork("courses/resume");
  return (
    <div className="pause lib-pause" role="status">
      <p>{pause.text}</p>
      {/* The app's own usage stop: Resume now goes on past it (trying again would only stop again). Claude's own limit or a sign-in
          problem: Try again now asks Claude afresh. */}
      <span className="pause-action">
        {pause.why === "usage_stop" && canResumeNow() ? (
          <ResumeNowButton className="quiet small" />
        ) : (
          <WorkButton className="quiet small" working={resume.working} workingLabel="Trying now…" failed={resume.error !== null} doneLabel="Tried" onClick={() => void resume.run(() => window.otto.resumeWriting())}>
            Try again now
          </WorkButton>
        )}
        {resume.error !== null && <WorkError>{resume.error}</WorkError>}
      </span>
    </div>
  );
}

interface ListProps extends Pick<OutlineActions, "onAt" | "onAdd"> {
  courses: CoursesView;
  outline: OutlineData;
  tools: ToolsView | null;
  practice: PracticeView | null;
}

/**
 * Whether the app is writing one of the course's notes now, or starts one at once: a note free to start, while nothing is paused and
 * the writer has room for one more in the course's pool (its own, or the one the courses with no number of their own share). A failed note, a note that waits on one not written, and a note that waits for
 * another course's notes to finish turn nothing: the course's "writing" stage alone also covers those, and the mark would turn while
 * nothing runs. A note being written turns it even in a pause, since a note the user asked for may pass the usage stop.
 */
function writingNow(course: SubjectCourse, courses: CoursesView): boolean {
  if (course.queue.some((item) => writingStatus(item) === "writing")) return true;
  const pool = courses.subjects.filter((c) => (course.atOnceOwn ? c.code === course.code : !c.atOnceOwn));
  // A shared writer uses only one slot, however many courses show it.
  const writing = pool.reduce((n, c) => n + c.queue.filter((item) => item.status === "writing").length, 0);
  return courses.pause === null && writing < course.atOnce && course.queue.some((item) => item.status === "queued" && item.waitingFor.length === 0);
}

/** The turning mark beside work that runs, with its meaning in words for a screen reader (the icon itself is hidden from one). */
function Working({ words }: { words: string }) {
  return (
    <>
      <LoaderCircle {...ICON} size={14} className="spin" />
      <span className="visually-hidden">{words}</span>
    </>
  );
}

/**
 * Every course, one line each: its colour, its name, and in brackets how many notes it has (the ones written; none before its
 * plan is confirmed). A line is washed in the colour of Home's banner for the course while the course needs the user, and
 * carries a turning mark while the app works on it; what waits is said on the course's own page, which a press opens.
 */
function CourseList({ courses, outline, tools, practice, onAt, onAdd }: ListProps) {
  const paused = courses.pause !== null;
  const loose = outline.loose;
  return (
    <>
      <div className="lib-courses-head">
        <h2 className="lib-side-title">
          Courses{courses.subjects.length > 0 && <span className="lib-count">({courses.subjects.length})</span>}
        </h2>
        <button type="button" className="quiet small" onClick={onAdd}>
          <Plus {...ICON} size={15} />
          Create new course
        </button>
      </div>
      <TreeScroll place="library/courses">
        {courses.pause !== null && (
          <WorkView value={courses}>
            <PauseNotice pause={courses.pause} />
          </WorkView>
        )}
        {courses.subjects.length === 0 && <p className="lib-none">No courses yet.</p>}
        <ul className="lib-list">
          {courses.subjects.map((course) => {
            const count = WRITING_STAGES.has(course.stage) ? writingCounts(course).written : null;
            const waits = waiting(
              course,
              tools?.subjects.find((t) => t.subject === course.code) ?? null,
              practice?.subjects.find((p) => p.subject === course.code) ?? null,
            );
            const working = writingNow(course, courses) || course.materials.sorting || (!paused && (course.stage === "planning" || (course.stage !== "ready" && course.more?.stage === "planning") || course.depths?.stage === "running"));
            return (
              <li key={course.code} style={colourOf(course)}>
                <button type="button" className="lib-course-line" data-course={course.code} data-drop-course={course.code} data-waits={waits?.kind} title={waits?.text} onClick={() => onAt({ kind: "course", code: course.code })}>
                  <i className="lib-swatch" aria-hidden="true" />
                  <RowName tip={waits?.text}>{course.name}</RowName>
                  {count !== null && <span className="lib-count">({count})</span>}
                  {waits !== null && <span className="visually-hidden">. {waits.text}</span>}
                  <span className="end">
                    {working && <Working words=". The app is working on this course" />}
                    <ChevronRight {...ICON} size={16} className="go" />
                  </span>
                </button>
              </li>
            );
          })}
          {loose.length > 0 && (
            <li>
              <button type="button" className="lib-course-line" data-loose onClick={() => onAt({ kind: "loose" })}>
                <i className="lib-swatch none" aria-hidden="true" />
                <span className="name">{LOOSE}</span>
                <span className="lib-count">({looseCount(loose)})</span>
                <span className="end">
                  <ChevronRight {...ICON} size={16} className="go" />
                </span>
              </button>
            </li>
          )}
        </ul>
      </TreeScroll>
    </>
  );
}

interface CourseProps extends OutlineActions {
  course: SubjectCourse;
  sections: readonly OutlineSection[];
  tools: SubjectToolsView | null;
  practice: SubjectPracticeView | null;
  /** Why the app's work is paused; null while it is not. Planning does not turn while it is. */
  pause: LibrarianPause | null;
  /** Whether one of the course's notes is being written, or starts at once (writingNow). */
  writing: boolean;
  chosen: Chosen | null;
  dotOf: (id: string) => string;
}

/**
 * One course: its name with its count of notes and its three dots, then what it tells the user (work that runs or is still to
 * do, as a line; each thing that waits for them, as a banner with the button that opens the page that answers it), then its
 * sections.
 */
function CourseSide({ course, sections, tools, practice, pause, writing, chosen, dotOf, ...actions }: CourseProps) {
  const confirmed = WRITING_STAGES.has(course.stage);
  const counts = writingCounts(course);
  const failed = failedNotes(course);
  const needs = courseNeeds(course, tools, practice);
  const paused = pause !== null;
  // Pages added to a confirmed course are read for new concepts; until the course is confirmed they only wait, and its ask says so.
  const more = course.stage === "ready" ? null : (course.more ?? null);
  const working: { text: string; turns: boolean }[] = [];
  if (course.materials.sorting) working.push({ text: "The app is sorting this course’s files.", turns: true });
  if (course.stage === "queued") working.push({ text: course.note ?? "Waiting to be planned.", turns: false });
  if (course.stage === "planning") working.push({ text: "The app is planning this course. This can take half an hour or more.", turns: !paused });
  if (more?.stage === "queued") working.push({ text: more.note ?? "New concepts for this course are waiting to be planned.", turns: false });
  if (more?.stage === "planning") working.push({ text: "The app is planning new concepts for this course.", turns: !paused });
  if (course.depths?.stage === "waiting") working.push({ text: course.depths.note ?? "The depths of this course are waiting to be gone over.", turns: false });
  if (course.depths?.stage === "running") working.push({ text: "The app is going over how deep each concept goes.", turns: !paused });
  // The count after the name is of the notes written, so the rest are said here; the mark turns while the app writes them.
  if (counts.writing > 0) working.push({ text: `Being written (${counts.writing})`, turns: true });
  if (counts.notWritten > 0) working.push({ text: `Not written yet (${counts.notWritten})`, turns: writing && counts.writing === 0 });
  const banner = (need: Need): React.ReactNode => (
    <Banner key={`${need.page}/${need.target}`} text={need.text} why={need.why} kind={need.kind} button="Open"
      retry={need.retry && <CourseRetry subject={course.code} retries={[need.retry]} />}
      onOpen={() => {
        pointAt(`${need.page}/${course.code}`, need.target);
        actions.onPage(course.code, need.page);
      }} />
  );
  return (
    <>
      {/* The course's name stays in view while its sections scroll under it. */}
      <div className="lib-course-head" style={colourOf(course)} data-drop-course={course.code}>
        <h2 className="lib-course-title">
          <i className="lib-swatch" aria-hidden="true" />
          <span className="name">{course.name}</span>
          {confirmed && <span className="lib-count">({counts.written})</span>}
        </h2>
        <CourseMenu course={course} onPage={actions.onPage} onCourseSettings={actions.onCourseSettings} />
      </div>
      <TreeScroll place={`library/course/${course.code}`} course={course.code}>
        {working.map((line) => (
          <p key={line.text} className="lib-working">
            {line.turns && <LoaderCircle {...ICON} size={14} className="spin" />}
            {line.text}
          </p>
        ))}
        {/* Why the app's work is paused is said here only while this course has work that waits for it. */}
        {pause !== null && working.length > 0 && <PauseNotice pause={pause} />}
        {(needs.length > 0 || failed !== null) && (
          <div className="banners lib-banners">
            {needs.filter((n) => n.kind !== "offer").map(banner)}
            {/* The course's settings name each note that failed, with why and the button that tries it again. */}
            {failed !== null && (
              <Banner text={failed} why="" kind="trouble" button="See why"
                retry={<CourseRetry subject={course.code} retries={[{ action: "notes", count: counts.failed, text: failed }]} />}
                onOpen={() => {
                  pointAt(`writing/${course.code}`, "notes");
                  actions.onCourseSettings(course.code);
                }} />
            )}
            {needs.filter((n) => n.kind === "offer").map(banner)}
          </div>
        )}
        {sections.length > 0 && (
          <ul className="tree lib-tree">
            {chapterRuns(sections).map((run) =>
              run.chapter === null ? (
                run.sections.map((section) => <SectionRow key={`section/${section.title}`} heading="h3" code={course.code} section={section} chosen={chosen} dotOf={dotOf} {...actions} />)
              ) : (
                <ChapterRow key={`chapter/${run.key}`} code={course.code} run={run} chosen={chosen} dotOf={dotOf} {...actions} />
              ),
            )}
          </ul>
        )}
      </TreeScroll>
    </>
  );
}

/**
 * A list of the courses' side that scrolls by itself. It keeps where it was scrolled to (scroll-place.ts): for each visit, and past
 * the visit, so a long course opened again shows the chapter the user was at. `course` marks the list of one course, for the rows
 * brought into view (LibraryScreen's showRow) and for files dropped on it.
 */
function TreeScroll({ place, course, children }: { place: string; course?: string; children: React.ReactNode }) {
  return (
    <KeptScroll place={place} keep className="lib-tree-scroll" data-course={course}>
      {children}
    </KeptScroll>
  );
}

/**
 * One thing a course needs from the user, as a banner in the look of Home's: the words, and the button that opens the page that
 * answers it. An ask is blue and something that went wrong is red with a warning mark, as on Home; an offer, which may be left,
 * is a plain box. The one line of detail shows as a tooltip.
 */
function Banner({ text, why, kind, button, retry, onOpen }: { text: string; why: string; kind: Need["kind"]; button: string; retry: React.ReactNode; onOpen: () => void }) {
  return (
    <section className={`banner course-banner${kind === "offer" ? " is-offer" : kind === "trouble" ? " is-trouble" : ""}`} aria-label={text} title={why === "" ? undefined : why}>
      <p className="banner-question">
        {kind === "trouble" && <TriangleAlert {...ICON} size={15} className="banner-mark" />}
        {text}
      </p>
      <div className="banner-actions">
        {retry}
        <button type="button" className="quiet" aria-label={`${button}: ${text}`} onClick={onOpen}>
          {button}
        </button>
      </div>
    </section>
  );
}

interface NoteListProps extends OutlineActions {
  chosen: Chosen | null;
  dotOf: (id: string) => string;
}

/** How many notes a row holds, in brackets after its name: the ones written. The rest are said when the pointer rests on it. */
function writtenCount(written: number, all: number): React.ReactNode {
  return <span title={written < all ? `${written} of ${all} ${all === 1 ? "note" : "notes"} written` : undefined}>({written})</span>;
}

/**
 * A chapter: its name, as a heading over its sections, which are set one step inside it. It shows its sections until the user
 * collapses it. A chapter that an earlier chapter of the same name stands before is the same chapter, further on in the course.
 */
function ChapterRow({ code, run, chosen, dotOf, ...actions }: NoteListProps & { code: string; run: ChapterRun<OutlineSection> }) {
  const [collapsed, toggle] = useFold(rowId.chapterCollapsed(code, run.key));
  const written = run.sections.reduce((sum, s) => sum + s.written, 0);
  const all = run.sections.reduce((sum, s) => sum + s.notes.length, 0);
  return (
    <li className="lib-chapter">
      <div className="tree-row tree-section lib-chapter-row">
        <TreeOpener heading="h3" open={!collapsed} onToggle={toggle} count={writtenCount(written, all)}>
          {run.again ? `${run.chapter} (continued)` : run.chapter}
        </TreeOpener>
      </div>
      {!collapsed && (
        <ul className="tree-children">
          {run.sections.map((section) => (
            <SectionRow key={section.title} heading="h4" code={code} section={section} chosen={chosen} dotOf={dotOf} {...actions} />
          ))}
        </ul>
      )}
    </li>
  );
}

function SectionRow({ heading, code, section, chosen, dotOf, ...actions }: NoteListProps & { heading: "h3" | "h4"; code: string; section: OutlineSection }) {
  const [open, toggle] = useFold(rowId.section(code, section.title));
  const press = (): void => {
    toggle();
    actions.onSection(code, section.region, !open);
  };
  return (
    <li>
      <div className="tree-row tree-section lib-section-row" data-section={section.region}>
        <TreeOpener heading={heading} open={open} onToggle={press} count={writtenCount(section.written, section.notes.length)}>
          {section.title}
        </TreeOpener>
      </div>
      {open && (
        <ul className="tree-children lib-notes">
          {section.notes.map((note) => (
            <NoteRow key={note.id} note={note} course={code} chosen={chosen?.id === note.id && (chosen.course === null || chosen.course === code)} dot={dotOf(note.id)} {...actions} />
          ))}
        </ul>
      )}
    </li>
  );
}

function NoteRow({ note, course, chosen, dot, onNote, onOpenNote, onOpenWindow }: { note: OutlineNote; course: string | null; chosen: boolean; dot: string } & Pick<OutlineActions, "onNote" | "onOpenNote" | "onOpenWindow">) {
  const unwritten = isUnwritten(note.state);
  const words = STATE_WORDS[note.state];
  // The dot says how a note stands, as it does in the graph, and the words show when the pointer rests on the row. Only
  // work that runs now, and a note that could not be written, are said in the row itself.
  const said = note.state === "writing" || note.state === "failed";
  const tip = chosen ? "Open the note" : words === "" ? undefined : words;
  return (
    <li>
      <div className={`tree-row tree-leaf lib-note-row${chosen ? " chosen" : ""}${unwritten ? " unwritten" : ""}`} data-note={note.id} data-course={course ?? ""}>
        <button type="button" className="tree-row-button" aria-pressed={chosen} title={tip} onClick={() => onNote(note.id, course)}>
          {unwritten ? <i className="tree-mark ring" aria-hidden="true" /> : <i className="tree-mark" style={{ background: dot }} aria-hidden="true" />}
          <RowName tip={tip}>{note.title}</RowName>
        </button>
        <span className="end">
          {chosen ? (
            <NoteButtons title={note.title} onOpen={() => onOpenNote(note.id)} onWindow={() => onOpenWindow(note.id)} />
          ) : (
            said && (
              <span className={`tree-when${note.state === "failed" ? " bad" : ""}`}>
                {note.state === "failed" && <TriangleAlert {...ICON} size={13} aria-label={words} />}
                <span className="lib-when-words">{words}</span>
              </span>
            )
          )}
        </span>
      </div>
    </li>
  );
}

/** The two small buttons beside a marked note and beside each search result: open the note, and open it in a window of its own. */
export function NoteButtons({ title, onOpen, onWindow, tabIndex }: { title: string; tabIndex?: number; onOpen: () => void; onWindow: () => void }) {
  return (
    <>
      {/* Pressing them keeps the focus where it is, so a search's list of results stays open under its box. */}
      <button type="button" className="lib-mini" tabIndex={tabIndex} aria-label={`Open ${title}`} title="Open the note" onMouseDown={(e) => e.preventDefault()} onClick={onOpen}>
        <ArrowRight {...ICON} size={15} />
      </button>
      <button type="button" className="lib-mini" tabIndex={tabIndex} aria-label={`Open ${title} in a window of its own`} title="Open it in a window of its own" onMouseDown={(e) => e.preventDefault()} onClick={onWindow}>
        <SquareArrowOutUpRight {...ICON} size={15} />
      </button>
    </>
  );
}

/**
 * A course's three dots, at the end of its name's row: its Materials and its Timetable, once it has a plan its settings and
 * Refine the plan, what the user wants from it, and Rename.
 */
function CourseMenu({ course, onPage, onCourseSettings }: { course: SubjectCourse; onPage: (code: string, what: CoursePageKind) => void; onCourseSettings: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [wants, setWants] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  // The menu closes on a press anywhere outside it and on Escape, as a menu does.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        setOpen(false);
        box.current?.querySelector<HTMLButtonElement>(".lib-dots")?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const writing = WRITING_STAGES.has(course.stage);
  const pick = (act: () => void): void => {
    setOpen(false);
    act();
  };
  // Before the yes the plan's own page holds its Refine area; new concepts that wait for a yes hold theirs.
  const refineOn: CoursePageKind = course.stage === "ready" ? "plan" : course.more?.stage === "ready" ? "more" : "refine";
  return (
    <span
      className="lib-menu-box"
      ref={box}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button type="button" className="lib-dots" aria-label={`More for ${course.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ellipsis {...ICON} size={18} />
      </button>
      {open && (
        <ul className="lib-menu" role="menu">
          {writing && (
            <li role="none">
              <button type="button" role="menuitem" onClick={() => pick(() => onCourseSettings(course.code))}>
                Course settings
              </button>
            </li>
          )}
          <li role="none">
            <button type="button" role="menuitem" onClick={() => pick(() => onPage(course.code, "materials"))}>
              Materials
            </button>
          </li>
          <li role="none">
            <button type="button" role="menuitem" onClick={() => pick(() => onPage(course.code, "timetable"))}>
              Timetable
            </button>
          </li>
          {(writing || course.stage === "ready") && (
            <li role="none">
              <button type="button" role="menuitem" onClick={() => pick(() => {
                pointAt(`${refineOn}/${course.code}`, "refine");
                onPage(course.code, refineOn);
              })}>
                Refine the plan
              </button>
            </li>
          )}
          <li role="none">
            <button type="button" role="menuitem" onClick={() => pick(() => setWants(true))}>
              What you want from it
            </button>
          </li>
          <li role="none">
            <button type="button" role="menuitem" onClick={() => pick(() => setRenaming(true))}>
              Rename
            </button>
          </li>
        </ul>
      )}
      {renaming && <RenameCourse course={course} onClose={() => setRenaming(false)} />}
      {wants && <CoursePurpose course={course} onClose={() => setWants(false)} onAgain={(page) => onPage(course.code, page)} />}
    </span>
  );
}

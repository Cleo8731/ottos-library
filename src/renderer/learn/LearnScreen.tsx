// The Learn mode (M22): the concepts ready to learn, then one lesson at a time.
import { PageTitle } from "../ModeMark.tsx";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { LearnEntry, LearnEvent, LearnList, LearnStage, LessonView } from "../../shared/learn.ts";
import { Check } from "lucide-react";
import { Fold } from "../Fold.tsx";
import { HelpTip } from "../HelpTip.tsx";
import { ICON } from "../icons.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { placeIsOver, usePlace } from "../nav.ts";
import { PageMessage } from "../PageMessage.tsx";
import { RowState } from "../TableParts.tsx";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { LessonPage } from "./LessonPage.tsx";
import "./learn.css";

/** What the screen shows: the list, a lesson being opened, a lesson, or the end of one. */
type Page =
  | { kind: "list" }
  | { kind: "opening"; noteId: string; title: string }
  | { kind: "lesson"; noteId: string; title: string; view: LessonView }
  | { kind: "done"; noteId: string; title: string; next: { id: string; title: string } | null; started: boolean };

/** A lesson's place in the app's list of places (nav.ts): its concept, and the title shown while it opens. */
const lessonPlace = (noteId: string, title: string): string => JSON.stringify({ noteId, title });

/** Learn's two lists (the user, 2026-12-07): the concepts ready to learn, and the concepts marked Studied before. */
type LearnTab = "ready" | "studied";

// The tab open when Learn was left, so coming back opens it again (for as long as the app runs).
let lastTab: LearnTab = "ready";

/** What the list holds and what "Optional" means, once, behind the "?" at its name. */
const LIST_TIP = "The lessons you can take now, in teaching order. A lesson tagged Optional is for a concept that is in Review and Practice already. Finishing it moves none of that concept's reviews.";
/** The same for the two tabs, which show when some concept is marked Studied before. */
const TABS_TIP =
  "Ready to learn holds the lessons you can take now, in teaching order. A lesson tagged Optional, and every lesson under Studied before, is for a concept that is in Review and Practice already. Finishing it moves none of that concept's reviews.";

const STAGE_TEXT: Record<LearnStage, string> = {
  reading: "Reading the note and the notes it builds on.",
  writing: "Writing the lesson.",
  rewriting: "A check found a problem, so the Teacher is fixing it and writing the lesson again.",
};

interface LearnProps {
  /** A lesson to open at once: Home's Start on a course's next lesson (RD-44). */
  start?: { noteId: string; title: string } | undefined;
}

const NONE_WRITING: readonly string[] = [];

export function LearnScreen({ start }: LearnProps = {}) {
  const [list, setList] = useState<LearnList | null>(null);
  const [page, setPage] = useState<Page>({ kind: "list" });
  // The step each lesson being written is on, kept from the first message: a lesson started
  // in the background is already past its first step when the user opens it.
  const [stages, setStages] = useState<Record<string, LearnStage>>({});
  // Write lesson is a call that goes on when the user leaves Learn, so the app keeps which lessons are being written and why one
  // failed (lasting.ts): coming back shows the button still working, or the failure under its row.
  const [problem, setProblem] = useUntilSeen<string | null>("learn/problem", null);
  /** The concept whose Write lesson or Start failed: its words stand under its row, not at the top of the list. */
  const [problemFor, setProblemFor] = useUntilSeen<string | null>("learn/problem-for", null);
  /** The concepts whose lessons Write lesson is writing now (more than one may be pressed). */
  const [writing, setWriting] = useLasting<readonly string[]>("learn/writing", NONE_WRITING);
  const [finishing, setFinishing] = useState(false);
  const [tab, setTab] = useState<LearnTab>(lastTab);

  function pickTab(to: LearnTab): void {
    lastTab = to;
    setTab(to);
  }

  const refresh = useCallback(() => {
    void window.otto.getLearnList().then(setList);
  }, []);

  // Learn opened: read the list, and have the next lessons written in the background.
  useEffect(() => {
    refresh();
    void window.otto.prepareLessons();
    return window.otto.onLearnEvent((event: LearnEvent) => {
      if (event.kind === "stage") setStages((now) => ({ ...now, [event.noteId]: event.stage }));
      else refresh();
    });
  }, [refresh]);

  // Opened from Home's Start: the lesson opens at once.
  useEffect(() => {
    if (start !== undefined) void open(start.noteId, start.title);
    // Only the opening one.
  }, []);

  /** "Write lesson": the list shows "Being written…" meanwhile, then Start; a lesson that could not be written says why. */
  async function write(id: string): Promise<void> {
    setProblem(null);
    setProblemFor(null);
    setWriting((w) => [...w, id]);
    const result = await window.otto.writeLesson(id);
    setWriting((w) => w.filter((x) => x !== id));
    if (!result.ok) {
      setProblem(result.message);
      setProblemFor(id);
    }
    refresh();
  }

  /** The lesson being opened: a lesson the user has left while it opened does not take the page when it is ready. */
  const opening = useRef<string | null>(null);

  async function open(id: string, title: string): Promise<void> {
    setProblem(null);
    setProblemFor(null);
    opening.current = id;
    setPage({ kind: "opening", noteId: id, title });
    const result = await window.otto.openLesson(id);
    if (opening.current !== id) {
      refresh();
      return;
    }
    opening.current = null;
    if (result.ok) {
      setPage({ kind: "lesson", noteId: id, title, view: result.view });
    } else {
      setProblem(result.message);
      setProblemFor(id);
      setPage({ kind: "list" });
    }
    refresh();
  }

  async function finish(noteId: string, view: LessonView): Promise<void> {
    setFinishing(true);
    setProblem(null);
    setProblemFor(null);
    const result = await window.otto.finishLesson(view.lessonId);
    setFinishing(false);
    if (result.ok) {
      setPage({ kind: "done", noteId, title: view.lesson.conceptTitle, next: result.next, started: result.started });
      refresh();
    } else {
      setProblem(result.message);
    }
  }

  /** Leaves a lesson for the list. The lesson keeps its answers, and opens again where it was left. */
  function leave(): void {
    opening.current = null;
    setProblem(null);
    setPage({ kind: "list" });
    refresh();
  }

  // A lesson is a place in the app's list of places: the title strip's back button leaves it for the list, and forward opens it
  // again. Back and forward only open a lesson that is written: they never have one written, which is a call the user asks for.
  usePlace("learn", page.kind === "list" ? "" : lessonPlace(page.noteId, page.title), async (to) => {
    if (to === "") {
      leave();
      return true;
    }
    const want = JSON.parse(to) as { noteId: string; title: string };
    const now = await window.otto.getLearnList();
    const entry = [...now.entries, ...now.studiedBefore].find((e) => e.id === want.noteId);
    if (entry === undefined || entry.waitsFor !== null || (entry.status !== "written" && entry.status !== "in_progress")) {
      leave();
      return false;
    }
    await open(want.noteId, want.title);
    return true;
  });

  // A finished lesson's last card is not a place to come back to: the list, or the next lesson, takes its entry.
  useEffect(() => {
    if (page.kind === "done") placeIsOver();
  }, [page.kind]);

  if (page.kind === "lesson") {
    const { view } = page;
    return (
      <main className="screen learn">
        <LessonPage
          key={view.lessonId}
          lessonId={view.lessonId}
          lesson={view.lesson}
          byline={view.byline}
          initialAnswers={view.answers}
          onFinish={() => void finish(page.noteId, view)}
          finishing={finishing}
          problem={problem}
        />
      </main>
    );
  }

  if (page.kind === "opening") {
    return (
      <main className="screen learn">
        <div className="panel panel-pad glass">
          <Writing title={page.title} stage={stages[page.noteId] ?? null} />
        </div>
      </main>
    );
  }

  if (page.kind === "done") {
    const { next } = page;
    return (
      <main className="screen learn">
        <div className="panel panel-pad glass">
          <div className="learn-done">
            <h1>
              <Check {...ICON} size={26} className="done-mark" />
              {page.started ? `${page.title} is started` : `${page.title}: lesson done`}
            </h1>
            {/* A concept its class or a Studied before mark started keeps that start: the lesson moves none of its reviews. */}
            <p>{page.started ? "You have started this concept. Its reviews are planned from today." : "This concept was in Review and Practice already, so its reviews and practice stay as they were."}</p>
            <div className="learn-done-actions button-row">
              {next !== null && (
                <button type="button" className="lesson-button primary" onClick={() => void open(next.id, next.title)}>
                  Next: {next.title}
                </button>
              )}
              <button type="button" className="lesson-button" onClick={() => setPage({ kind: "list" })}>
                Done
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="screen learn">
      <div className="panel panel-pad glass" data-design-rules>
        <PageTitle mode="learn">Learn</PageTitle>
        {problem !== null && !(list !== null && [...list.entries, ...list.studiedBefore].some((e) => e.id === problemFor)) && (
          <p className="learn-problem" role="alert">
            {problem}
          </p>
        )}
        {list === null ? (
          <p className="learn-muted">Loading…</p>
        ) : list.entries.length === 0 && list.studiedBefore.length === 0 ? (
          <PageMessage title="Nothing to learn yet.">
            <p>
              A note is ready to learn once the Librarian has checked its claims.
              {list.startedCount > 0 ? ` You have started ${list.startedCount} ${list.startedCount === 1 ? "concept" : "concepts"} so far.` : ""}
            </p>
          </PageMessage>
        ) : (
          <LearnListView
            list={list}
            tab={tab}
            onTab={pickTab}
            writing={writing}
            problem={problemFor === null ? null : { id: problemFor, message: problem ?? "" }}
            onOpen={(entry) => void open(entry.id, entry.title)}
            onWrite={(entry) => void write(entry.id)}
          />
        )}
      </div>
    </main>
  );
}

function Writing({ title, stage }: { title: string; stage: LearnStage | null }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="learn-writing" role="status">
      <h1>{title}</h1>
      <p className="label">Writing your lesson</p>
      <p className="learn-spinner">
        <span className="spinner" aria-hidden="true" />
        {stage === null ? "Starting." : STAGE_TEXT[stage]}
      </p>
      <p className="learn-muted">
        {seconds} {seconds === 1 ? "second" : "seconds"} so far. A lesson usually takes about a minute to write. The next lessons are written while you read, so you will wait less after this one.
      </p>
    </div>
  );
}

/** A lesson can be started once it is written, and not while it waits for the lesson it builds on. */
function canStart(entry: LearnEntry): boolean {
  return (entry.status === "written" || entry.status === "in_progress") && entry.waitsFor === null;
}

/** True for a lesson the user may leave: its concept is started already, or starts with its class. */
function isOptional(entry: LearnEntry): boolean {
  return entry.startedBy !== null || entry.waitsForClass !== null;
}

/** What a row says under its title: only what is this lesson's own, never what its whole group shares. */
function ownLines(entry: LearnEntry, withSubject: boolean): string[] {
  const lines: string[] = [];
  if (withSubject) lines.push(entry.subject);
  if (entry.buildsOn.length > 0) lines.push(`Builds on ${entry.buildsOn.join(", ")}, which you have not started`);
  if (entry.waitsForClass !== null) lines.push(`Your class has not covered “${entry.waitsForClass}” yet`);
  if (entry.waitsFor !== null) lines.push(`Finish your lesson on ${entry.waitsFor} first`);
  return lines;
}

/** The entries grouped by subject, subjects in the order their first entry comes, each group in teaching order. */
function bySubject(entries: readonly LearnEntry[]): { subject: string; entries: LearnEntry[] }[] {
  const groups = new Map<string, LearnEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.subject);
    if (group === undefined) groups.set(entry.subject, [entry]);
    else group.push(entry);
  }
  return [...groups].map(([subject, list]) => ({ subject, entries: list }));
}

/** Lessons that follow one another in a course's list and stand in one section of its plan, each with its number in that list. */
interface SectionRun {
  /** The section's title; null for notes no plan lists. */
  section: string | null;
  /** The chapter the section belongs to; null when it stands outside one. */
  chapter: string | null;
  /** Whether the chapter's name is said over this run: it is said once, over the first of the runs that follow one another in it. */
  namesChapter: boolean;
  lessons: { entry: LearnEntry; position: number }[];
}

/**
 * One course's lessons under the names of their chapter and section, as the Library's contents show them. The order is the
 * teaching order and is never changed to bring a section's lessons together: a section the order comes back to is named again.
 */
function sectionRuns(entries: readonly LearnEntry[]): SectionRun[] {
  const runs: SectionRun[] = [];
  entries.forEach((entry, i) => {
    const last = runs.at(-1);
    if (last !== undefined && last.section === entry.section && last.chapter === entry.chapter) last.lessons.push({ entry, position: i + 1 });
    else runs.push({ section: entry.section, chapter: entry.chapter, namesChapter: entry.chapter !== null && entry.chapter !== last?.chapter, lessons: [{ entry, position: i + 1 }] });
  });
  return runs;
}

/** The two tabs over Learn's list. Only the open tab is in the Tab order; the arrow keys move to the other one and open it. */
function LearnTabRow({ tab, ready, studied, onTab }: { tab: LearnTab; ready: number; studied: number; onTab: (tab: LearnTab) => void }) {
  const tabs: { id: LearnTab; label: string; count: number }[] = [
    { id: "ready", label: "Ready to learn", count: ready },
    { id: "studied", label: "Studied before", count: studied },
  ];
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const to: LearnTab = e.key === "Home" ? "ready" : e.key === "End" ? "studied" : tab === "ready" ? "studied" : "ready";
    onTab(to);
    document.getElementById(`learn-tab-${to}`)?.focus();
  }
  return (
    <div className="learn-tabs-row">
      <div className="settings-tabs" role="tablist" aria-label="Learn's lists" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`learn-tab-${t.id}`}
            className="settings-tab learn-tab"
            aria-selected={t.id === tab}
            aria-controls="learn-tabpanel"
            tabIndex={t.id === tab ? 0 : -1}
            onClick={() => onTab(t.id)}
          >
            {t.label} <span className="count">({t.count})</span>
          </button>
        ))}
      </div>
      <HelpTip label="About: Learn's lists" tip={TABS_TIP} />
    </div>
  );
}

/**
 * `onWrite`: "Write lesson" on a concept whose lesson is not written yet, the way to get one when Settings >
 * Advanced writes none ahead (or to get one further down the list sooner), and the only way for a Studied before concept.
 */
function LearnListView({
  list,
  tab,
  onTab,
  writing,
  problem,
  onOpen,
  onWrite,
}: {
  list: LearnList;
  tab: LearnTab;
  onTab: (tab: LearnTab) => void;
  writing: readonly string[];
  /** Why Write lesson or Start failed on one concept, shown under its row. */
  problem: { id: string; message: string } | null;
  onOpen: (entry: LearnEntry) => void;
  onWrite: (entry: LearnEntry) => void;
}) {
  const unfinished = list.entries.filter((e) => e.status === "in_progress");
  const rest = list.entries.filter((e) => e.status !== "in_progress");
  const studied = list.studiedBefore;
  // The tabs show only when some concept is marked Studied before; without them the list is as it always was, under its heading.
  const tabbed = studied.length > 0;
  const shown: LearnTab = tabbed ? tab : "ready";
  // One lesson. Its button says its state (Start, Continue, Write lesson), so no word beside the button repeats it; only a lesson
  // the app is writing by itself has words there. `tagged` is false where the row's group or tab already says "optional".
  const row = (entry: LearnEntry, position: number | null, tagged: boolean) => {
    const lines = ownLines(entry, position === null);
    return (
      <li key={entry.id} className={`learn-row${position === null ? " tray-card" : ""}${entry.waitsFor !== null ? " waits" : ""}`}>
        <span className="learn-position">{position ?? "→"}</span>
        <div className="learn-row-main">
          <p className="learn-row-title">
            {entry.title}
            {tagged && isOptional(entry) && <RowState tone="wait">Optional</RowState>}
          </p>
          {lines.length > 0 && <p className="learn-row-meta">{lines.join(" · ")}</p>}
        </div>
        {entry.status === "writing" && (
          <span className="learn-status" role="status">
            <span className="spinner" aria-hidden="true" />
            Writing the lesson…
          </span>
        )}
        {canStart(entry) && (
          <button type="button" className="lesson-button primary" onClick={() => onOpen(entry)}>
            {entry.status === "in_progress" ? "Continue" : "Start"}
          </button>
        )}
        {entry.status === "none" && (
          <WorkButton className="lesson-button" working={writing.includes(entry.id)} workingLabel="Writing the lesson…" failed={problem?.id === entry.id} onClick={() => onWrite(entry)}>
            Write lesson
          </WorkButton>
        )}
        {problem?.id === entry.id && problem.message !== "" && <WorkError onRetry={() => (entry.status === "none" ? onWrite(entry) : onOpen(entry))}>{problem.message}</WorkError>}
      </li>
    );
  };
  // One card for each course, in the order the first of its concepts comes up; the teaching order and the numbers hold within each
  // card, where the lessons stand under the names of their chapter and section, none of them collapsed (the user, 2026-12-12).
  // A course with a lesson that starts a concept is expanded when the page opens, because that lesson is what the page is
  // for. A course whose every lesson is optional says so once, on its own row, and starts collapsed beside such a course; where
  // no course has a lesson that starts a concept, the optional lessons are what the user came for, and every course is expanded.
  // `allOptional` is true on the Studied before tab, whose name already says it: there no row and no course is tagged.
  const groups = (entries: readonly LearnEntry[], key: string, allOptional: boolean) => {
    const someStart = entries.some((e) => !isOptional(e));
    return (
    <div className="tray">
      {bySubject(entries).map(({ subject, entries: inSubject }) => {
        const optional = !allOptional && inSubject.every(isOptional);
        const startsOpen = !optional || !someStart;
        return (
          <Fold
            key={subject}
            id={`${key}/${subject}/${startsOpen ? "open" : "closed"}`}
            startsOpen={startsOpen}
            heading="h3"
            className="learn-group tray-card"
            title={
              <>
                {subject} <span className="count">({inSubject.length})</span>
                {optional && <RowState tone="wait">Optional</RowState>}
              </>
            }
          >
            {sectionRuns(inSubject).map((run) => (
              <section key={run.lessons[0]?.entry.id} className={`learn-part${run.chapter !== null ? " in-chapter" : ""}`}>
                {run.namesChapter && <h4 className="learn-chapter">{run.chapter}</h4>}
                {run.section !== null && (run.chapter !== null ? <h5 className="learn-section">{run.section}</h5> : <h4 className="learn-section">{run.section}</h4>)}
                <ol className="learn-list">{run.lessons.map((l) => row(l.entry, l.position, !allOptional && !optional))}</ol>
              </section>
            ))}
          </Fold>
        );
      })}
    </div>
    );
  };
  return (
    <>
      {/* Each list is a tray: the lessons already started as cards of their own, the rest as one card for each course. */}
      {unfinished.length > 0 && (
        <section className="tray-section" aria-label="Unfinished lessons">
          <h2 className="tray-head">Unfinished lessons</h2>
          <ul className="tray">{unfinished.map((e) => row(e, null, true))}</ul>
        </section>
      )}
      {tabbed ? (
        <section className="tray-section">
          <LearnTabRow tab={shown} ready={rest.length} studied={studied.length} onTab={onTab} />
          <div className="learn-tabpanel" role="tabpanel" id="learn-tabpanel" aria-labelledby={`learn-tab-${shown}`}>
            {shown === "studied" ? groups(studied, "learn-studied", true) : rest.length > 0 ? groups(rest, "learn", false) : <p className="learn-muted learn-tab-lead">No other concept is ready to learn yet.</p>}
          </div>
        </section>
      ) : (
        rest.length > 0 && (
          <section className="tray-section" aria-label="Ready to learn">
            <h2 className="tray-head">
              Ready to learn
              <HelpTip label="About: Ready to learn" tip={LIST_TIP} />
            </h2>
            {groups(rest, "learn", false)}
          </section>
        )
      )}
    </>
  );
}

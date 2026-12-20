// The Learn mode (M22): three views of the lessons, then one lesson at a time (the user, 2026-12-15; drawn in
// docs/reviews/lesson-archive-consult/). The views are buttons in the title's row:
//   Next lessons: the unfinished lessons, then each course's next lesson.
//   Course outline: the courses and the open course's chapters on the left; a chapter's lessons, or a course's chapters, on the right.
//   History: the finished lessons and re-teaches, by day, each opened again as it was shown (M22.10).
// The page stands still under its title: each view's lists scroll in their own boxes.
import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { inCourse } from "../../shared/learn-next.ts";
import type { HistoryEntry, KeptLessonView, LearnEvent, LearnList, LearnOutline, LearnStage, LessonView } from "../../shared/learn.ts";
import type { LadderOfferPlace } from "../../shared/practice.ts";
import { ReadingCourse } from "../evidence/source-facts.ts";
import { ICON } from "../icons.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { PageTitle } from "../ModeMark.tsx";
import { placeIsOver, usePlace } from "../nav.ts";
import { PageMessage } from "../PageMessage.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import "../library/library.css";
import { CourseOutline, startingPlace, type OutlineAt } from "./CourseOutline.tsx";
import { KeptLessonPage } from "./KeptLessonPage.tsx";
import { LadderOffer } from "./LadderOffer.tsx";
import type { LessonHandlers } from "./LessonActions.tsx";
import { LessonHistory } from "./LessonHistory.tsx";
import { LessonPage } from "./LessonPage.tsx";
import { LessonCard, NextLessons } from "./NextLessons.tsx";
import { useActivity } from "../lifetime/time-count.ts";
import "./learn.css";

type LearnView = "next" | "outline" | "history";

const VIEWS: { id: LearnView; label: string }[] = [
  { id: "next", label: "Next lessons" },
  { id: "outline", label: "Course outline" },
  { id: "history", label: "History" },
];

/** A finished lesson, or one unit of a finished re-teach, to read again. */
type KeptKey = { kind: "lesson"; id: number } | { kind: "reteach"; id: number; unit: number };

/** What the screen shows: a view, a lesson being opened, a lesson, the end of one, or a finished one read again. */
type LessonStart = { noteId: string; title: string; courseCode?: string | undefined };

type Page =
  | { kind: "views" }
  | ({ kind: "opening" } & LessonStart)
  | ({ kind: "lesson"; view: LessonView } & LessonStart)
  | ({ kind: "done"; course: string | null; next: { id: string; title: string; neededFor?: { id: string; title: string } } | null; started: boolean; ladders: LadderOfferPlace | null } & LessonStart)
  | { kind: "kept"; key: KeptKey; title: string; view: KeptLessonView };

/**
 * Learn's places in the app's list of places (nav.ts), in Learn's own words: "" for Next lessons, its first screen; otherwise a
 * small piece of JSON for a place in Course outline, History, a lesson, or a finished lesson read again.
 */
type Place =
  | { v: "outline"; at: OutlineAt | null }
  | { v: "history" }
  | ({ v: "lesson" } & LessonStart)
  | { v: "kept"; key: KeptKey; title: string };

function placeOf(page: Page, view: LearnView, at: OutlineAt | null): string {
  if (page.kind === "opening" || page.kind === "lesson" || page.kind === "done") return JSON.stringify({ v: "lesson", noteId: page.noteId, title: page.title, courseCode: page.courseCode } satisfies Place);
  if (page.kind === "kept") return JSON.stringify({ v: "kept", key: page.key, title: page.title } satisfies Place);
  if (view === "next") return "";
  return JSON.stringify(view === "history" ? ({ v: "history" } satisfies Place) : ({ v: "outline", at } satisfies Place));
}

const STAGE_TEXT: Record<LearnStage, string> = {
  reading: "Reading the note and the notes it builds on.",
  writing: "Writing the lesson.",
  rewriting: "A check found a problem, so the Teacher is fixing it and writing the lesson again.",
};

interface LearnProps {
  /** A lesson to open at once: Home's Start on a course's next lesson (RD-44). */
  start?: LessonStart | undefined;
}

const NONE_WRITING: readonly string[] = [];

export function LearnScreen({ start }: LearnProps = {}) {
  const [list, setList] = useState<LearnList | null>(null);
  const [outline, setOutline] = useState<LearnOutline | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [page, setPage] = useState<Page>({ kind: "views" });
  // A lesson open, a new one or a finished one read again, is time in lessons for Stats.
  useActivity(page.kind === "lesson" || page.kind === "kept" ? "lesson" : null);
  // The view and the place in Course outline are the app's (lasting.ts), so coming back to Learn finds them as they were.
  const [view, setView] = useLasting<LearnView>("learn/view", "next");
  const [outlineAt, setOutlineAt] = useLasting<OutlineAt | null>("learn/outline-at", null);
  // The step each lesson being written is on, kept from the first message: a lesson started
  // in the background is already past its first step when the user opens it.
  const [stages, setStages] = useState<Record<string, LearnStage>>({});
  // Write is a call that goes on when the user leaves Learn, so the app keeps which lessons are being written and why one
  // failed (lasting.ts): coming back shows the button still working, or the failure under it.
  const [problem, setProblem] = useUntilSeen<string | null>("learn/problem", null);
  /** The concept whose Write or Start failed: its words stand under its button, not at the top of the page. */
  const [problemFor, setProblemFor] = useUntilSeen<string | null>("learn/problem-for", null);
  /** The concepts whose lessons Write is writing now (more than one may be pressed). */
  const [writing, setWriting] = useLasting<readonly string[]>("learn/writing", NONE_WRITING);
  const [finishing, setFinishing] = useState(false);

  const refresh = useCallback(() => {
    void window.otto.getLearnList().then(setList);
    void window.otto.getLearnOutline().then(setOutline);
    void window.otto.getLearnHistory().then(setHistory);
  }, []);

  // Learn opened: read the lists, and have the next lessons written in the background.
  useEffect(() => {
    refresh();
    void window.otto.prepareLessons();
    const stopCourses = window.otto.onCoursesChanged(refresh);
    const stopLessons = window.otto.onLearnEvent((event: LearnEvent) => {
      if (event.kind === "stage") setStages((now) => ({ ...now, [event.noteId]: event.stage }));
      else refresh();
    });
    return () => {
      stopCourses();
      stopLessons();
    };
  }, [refresh]);

  // Opened from Home's Start: the lesson opens at once.
  useEffect(() => {
    if (start !== undefined) void open(start.noteId, start.title, start.courseCode);
    // Only the opening one.
  }, []);

  // Course outline opens where the user is up to until they choose a place, and keeps a place that is still there.
  const shownAt: OutlineAt | null =
    outline === null
      ? outlineAt
      : outlineAt !== null && outline.courses.some((c) => c.code === outlineAt.course && (outlineAt.chapter === null || c.chapters.some((ch) => ch.key === outlineAt.chapter)))
        ? outlineAt
        : startingPlace(outline);

  /** Write: the button shows "Writing lesson…" meanwhile, then Start; a lesson that could not be written says why. */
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

  async function open(id: string, title: string, courseCode?: string): Promise<void> {
    setProblem(null);
    setProblemFor(null);
    opening.current = id;
    setPage({ kind: "opening", noteId: id, title, courseCode });
    const result = await window.otto.openLesson(id, courseCode);
    if (opening.current !== id) {
      refresh();
      return;
    }
    opening.current = null;
    if (result.ok) {
      setPage({ kind: "lesson", noteId: id, title, courseCode: result.view.courseCode, view: result.view });
    } else {
      setProblem(result.message);
      setProblemFor(id);
      setPage({ kind: "views" });
    }
    refresh();
  }

  /** Opens a finished lesson to read again; no model is called. False when it is no longer kept. */
  async function openKept(key: KeptKey, title: string): Promise<boolean> {
    opening.current = null;
    const kept = key.kind === "lesson" ? await window.otto.openKeptLesson(key.id) : await window.otto.openKeptReteach(key.id, key.unit);
    if (kept === null) return false;
    setPage({ kind: "kept", key, title, view: kept });
    return true;
  }

  async function finish(noteId: string, lesson: LessonView): Promise<void> {
    setFinishing(true);
    setProblem(null);
    setProblemFor(null);
    const result = await window.otto.finishLesson(lesson.lessonId);
    setFinishing(false);
    if (result.ok) {
      setPage({ kind: "done", noteId, title: lesson.lesson.conceptTitle, course: result.course, courseCode: result.courseCode, next: result.next, started: result.started, ladders: result.ladders });
      refresh();
    } else {
      setProblem(result.message);
    }
  }

  /** Leaves a lesson for the views. The lesson keeps its answers, and opens again where it was left. */
  function leave(): void {
    opening.current = null;
    setProblem(null);
    setPage({ kind: "views" });
    refresh();
  }

  function showView(to: LearnView): void {
    setView(to);
    setPage({ kind: "views" });
  }

  function showOutline(at: OutlineAt): void {
    setOutlineAt(at);
    showView("outline");
  }

  // Learn's places: a view, a place in Course outline, a lesson, a finished lesson. Back and forward only open a lesson that is
  // written: they never have one written, which is a call the user asks for.
  usePlace("learn", placeOf(page, view, shownAt), async (to) => {
    if (to === "") {
      leave();
      setView("next");
      return true;
    }
    const want = JSON.parse(to) as Place;
    if (want.v === "outline" || want.v === "history") {
      leave();
      if (want.v === "outline" && want.at !== null) setOutlineAt(want.at);
      setView(want.v);
      return true;
    }
    if (want.v === "kept") {
      const shown = await openKept(want.key, want.title);
      if (!shown) leave();
      return shown;
    }
    const now = await window.otto.getLearnList();
    const shared = [...now.entries, ...now.studiedBefore].find((e) => e.id === want.noteId);
    const entry = shared !== undefined && want.courseCode !== undefined ? inCourse(shared, want.courseCode, shared.subject) : shared;
    if (entry === undefined || entry.waitsFor !== null || (entry.status !== "written" && entry.status !== "in_progress")) {
      leave();
      return false;
    }
    await open(want.noteId, want.title, want.courseCode);
    return true;
  });

  // A finished lesson's last card is not a place to come back to: the views, or the next lesson, take its entry.
  useEffect(() => {
    if (page.kind === "done") placeIsOver();
  }, [page.kind]);

  const handlers: LessonHandlers = {
    writing,
    problem: problemFor === null ? null : { id: problemFor, message: problem ?? "" },
    onOpen: (id, title, courseCode) => void open(id, title, courseCode),
    onWrite: (id) => void write(id),
  };

  if (page.kind === "lesson") {
    const { view: lesson } = page;
    return (
      <main className="screen learn">
        <ReadingCourse value={page.courseCode}>
          <LessonPage
            key={lesson.lessonId}
            lessonId={lesson.lessonId}
            lesson={lesson.lesson}
            byline={lesson.byline}
            depth={lesson.depth}
            initialAnswers={lesson.answers}
            onFinish={() => void finish(page.noteId, lesson)}
            finishing={finishing}
            problem={problem}
          />
        </ReadingCourse>
      </main>
    );
  }

  if (page.kind === "kept") {
    const name = page.key.kind === "lesson" ? `kept/lesson/${page.key.id}` : `kept/reteach/${page.key.id}/${page.key.unit}`;
    return (
      <main className="screen learn">
        <KeptLessonPage key={name} name={name} view={page.view} />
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
    // The next lesson as the lists show it now, so its button follows its state: Start, Write, Writing lesson…, Resume.
    const listed = page.next === null || list === null ? undefined : [...list.entries, ...list.studiedBefore].find((e) => e.id === page.next?.id);
    const next = listed === undefined || page.courseCode === undefined || page.course === null ? listed : inCourse(listed, page.courseCode, page.course);
    const card = next !== undefined && page.next?.neededFor !== undefined ? { ...next, neededFor: page.next.neededFor } : next;
    return (
      <main className="screen learn">
        <div className="panel panel-pad glass" data-design-rules>
          <div className="learn-done">
            <h1>
              <Check {...ICON} size={26} className="done-mark" />
              {page.started ? `${page.title} is started` : `${page.title}: lesson done`}
            </h1>
            {/* A concept its class or a Studied before mark started keeps that start: the lesson moves none of its reviews. */}
            <p>{page.started ? "You have started this concept. Its reviews are planned from today." : "You had already started this concept. Your review dates stay the same."}</p>
            {card !== undefined && outline !== null && (
              <section className="tray-section" aria-label="Next lesson">
                <h2 className="tray-head">Next lesson</h2>
                <div className="tray">
                  <LessonCard entry={card} outline={outline} handlers={handlers} onOutline={showOutline} />
                </div>
              </section>
            )}
            {page.ladders !== null && <LadderOffer place={page.ladders} />}
            <div className="learn-done-actions button-row">
              <button type="button" className="lesson-button" onClick={() => setPage({ kind: "views" })}>
                Done
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }
  // A failure with no button in view to stand under (its concept left the lists) stands at the top of the page.
  const listed = list !== null && [...list.entries, ...list.studiedBefore].some((e) => e.id === problemFor);
  const loaded = list !== null && outline !== null && history !== null;
  return (
    <main className="screen learn">
      <div className="panel panel-pad glass learn-views-page" data-view={view} data-design-rules>
        <div className="learn-title-row">
          <PageTitle mode="learn">Learn</PageTitle>
          <div className="lib-sides learn-views" role="group" aria-label="Learn's views">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" aria-pressed={v.id === view} onClick={() => showView(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
        </div>
        {problem !== null && !listed && (
          <p className="learn-problem" role="alert">
            {problem}
          </p>
        )}
        {!loaded ? (
          <p className="learn-muted">Loading…</p>
        ) : view === "next" ? (
          <KeptScroll place="learn/next" keep className="learn-body learn-next">
            <NextLessons list={list} outline={outline} handlers={handlers} onOutline={showOutline} />
          </KeptScroll>
        ) : view === "outline" ? (
          shownAt === null ? (
            <PageMessage title="No course has a plan yet." />
          ) : (
            <div className="learn-body">
              <CourseOutline outline={outline} at={shownAt} onAt={setOutlineAt} handlers={handlers} onRevisit={(id, title) => void openKept({ kind: "lesson", id }, title)} />
            </div>
          )
        ) : (
          <div className="learn-body">
            {/* The course filter offers the courses History has lessons of. */}
            <LessonHistory
              history={history}
              courses={outline.courses.filter((c) => history.some((h) => h.courseCode === c.code || h.alsoServed?.includes(c.code))).map((c) => ({ code: c.code, name: c.name }))}
              onOpen={(entry) => void openKept(entry.kind === "lesson" ? { kind: "lesson", id: entry.id } : { kind: "reteach", id: entry.id, unit: entry.unit }, entry.title)}
            />
          </div>
        )}
      </div>
    </main>
  );
}

function Writing({ title, stage }: { title: string; stage: LearnStage | null }): ReactElement {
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
        {seconds} {seconds === 1 ? "second" : "seconds"} so far. A lesson usually takes about a minute to write.
      </p>
    </div>
  );
}

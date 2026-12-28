// The Library: the courses on the left and the graph of their notes on the right, moving together. The left side lists the courses;
// a press on one shows that course alone there (what waits for the user, its sections, their notes) and moves the graph to it, and a
// press on a name in the graph shows the same place on the left. A note pressed on either side is marked on both, and a second press
// opens it across the whole page. Either side can be closed, and the line between them can be dragged. A course's pages (its plan's
// yes, its checking tools, its Practice plan, Refine the plan) and the form that adds a course open across the page too. Each of
// these is a place in the app's list of places (nav.ts), so the title strip's back button leads out of it. What is open is kept by
// the app (library-state.ts), so leaving the Library and coming back shows the same thing.
import { readForWork, WorkView } from "../lasting.ts";
import { PanelLeft, PanelRight, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CoursesView } from "../../shared/courses.ts";
import type { ToolsView } from "../../shared/finder.ts";
import type { LibraryGraph } from "../../shared/notes.ts";
import type { PracticeView } from "../../shared/practice.ts";
import { AddCourse } from "../courses/AddCourse.tsx";
import { pointAt, scrollRow } from "../banner-target.ts";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { CoursePage } from "../courses/CoursePage.tsx";
import { ReadingCourse, sourceCourse } from "../evidence/source-facts.ts";
import { setFolds } from "../Fold.tsx";
import { ICON } from "../icons.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { leavePlace, placeIsOver, stepInPlace, usePlace } from "../nav.ts";
import { answered } from "../notifications/notifications.ts";
import { PageMessage } from "../PageMessage.tsx";
import { loadPractice } from "../practice/usePractice.ts";
import { FiguresBanner } from "./FiguresBanner.tsx";
import { FormulaPassCard } from "./FormulaPassCard.tsx";
import { dotColor, readPalette, type GraphPalette } from "./graph/colors.ts";
import { GraphView, type GraphHandle } from "./GraphView.tsx";
import { DEFAULT_LAYOUT, GRAPH_MIN, LEFT_MIN, setLibraryLayout, toggleSide, useLibraryLayout } from "./layout-store.ts";
import { libraryPlace, readLibraryPlace, useChosen, useGraphCourse, useLeftAt, useLibraryPage, type LeftAt, type LibraryPage } from "./library-state.ts";
import { NoteReader } from "./NoteReader.tsx";
import { openNoteInWindow } from "./NoteWindowHost.tsx";
import { NoteButtons, Outline } from "./Outline.tsx";
import { NoteRunBar } from "./NoteRunBar.tsx";
import { courseOrder, pickCourse, placeInRun, type NoteRunView, type RunNote } from "./note-run.ts";
import { settleTicks, tickClock } from "./note-tick.ts";
import { buildOutline, chapterFoldOf, placeOf, placesOf, rowId, type Outline as OutlineData } from "./outline.ts";
import { SearchBox } from "./SearchBox.tsx";
import { KeptScroll } from "../KeptScroll.tsx";
import "../courses/courses.css";
import "../banners.css";
import "./library.css";

interface Props {
  /** Opens the Library's settings window on a course's settings. */
  onCourseSettings: (code: string) => void;
}

/**
 * Brings a row of the courses' side into view once the tree has been drawn with it. A row that is already in view stays where it
 * is; one that is out of view comes to the middle of the list, so the rows round it show too.
 */
function showRow(selector: string): void {
  requestAnimationFrame(() => {
    const row = document.querySelector(`.lib-tree ${selector}`);
    const list = row?.closest(".lib-tree-scroll");
    if (row == null || list == null) return;
    scrollRow(row, list);
  });
}

/** A note's page, following `course` when one holds the note. */
function notePage(id: string, course: string | undefined): LibraryPage {
  return course === undefined ? { kind: "note", id } : { kind: "note", id, course };
}

/** Shows a section's notes in its course's contents: the section's row is expanded, and so is the chapter it stands under. */
function showSection(outline: OutlineData, course: string, section: string): void {
  setFolds([rowId.section(course, section)], true);
  const chapter = chapterFoldOf(outline, course, section);
  if (chapter !== null) setFolds([chapter], false);
}

export function LibraryScreen({ onCourseSettings }: Props) {
  const [library, setLibrary] = useState<LibraryGraph | null>(null);
  const [courses, setCourses] = useState<CoursesView | null>(null);
  const [tools, setTools] = useState<ToolsView | null>(null);
  const [practice, setPractice] = useState<PracticeView | null>(null);
  const [palette, setPalette] = useState<GraphPalette>(readPalette);
  const [page, setPage] = useLibraryPage();
  const [chosen, setChosen] = useChosen();
  const [at, setAt] = useLeftAt();
  const [graphCourse, setGraphCourse] = useGraphCourse();
  const layout = useLibraryLayout();
  /** The courses' side's width while the divider is being dragged; null otherwise. */
  const [dragged, setDragged] = useState<number | null>(null);
  const graph = useRef<GraphHandle>(null);
  const split = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // A refresh that changes nothing keeps the same object, so the graph is not laid out again.
    const loadGraph = (): void =>
      void window.otto.getLibraryGraph().then((next) => setLibrary((prev) => (prev !== null && JSON.stringify(prev) === JSON.stringify(next) ? prev : next)));
    // The courses' rows change as the Librarian works, and what waits on the user (the tools, the Practice plan) changes with them.
    // They are read together, so a course's page never sees the course without its tools or its Practice.
    // Refreshes can overlap; only the last one asked for is shown, so an older answer that comes in late never stands over a newer one.
    // A tick saved before a refresh was asked for is in its answer, so the tick's page stops showing it as asked (note-tick.ts).
    let latest = 0;
    const loadCourses = (): void => {
      const asked = ++latest;
      const since = tickClock();
      void Promise.all([readForWork(window.otto.getCourses()), window.otto.getTools(), loadPractice()]).then(([c, t, p]) => {
        if (asked !== latest) return;
        setTools(t);
        setPractice(p);
        setCourses(c);
        settleTicks(since);
      });
    };
    const all = (): void => {
      loadGraph();
      loadCourses();
    };
    all();
    const stops = [
      window.otto.onNotesChanged(loadGraph),
      window.otto.onCoursesChanged(all),
      window.otto.onInboxChanged(loadCourses),
      window.otto.onPracticeChanged(loadCourses),
      // What a course's files wait for is one of its banners.
      window.otto.onMaterialsChanged(loadCourses),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);

  useEffect(() => {
    // The dots beside the notes follow the theme, as the graph's dots do (theme-store.ts).
    const onChange = (): void => setPalette(readPalette());
    window.addEventListener("otto-theme-changed", onChange);
    return () => window.removeEventListener("otto-theme-changed", onChange);
  }, []);

  const outline = useMemo(() => (library === null || courses === null ? null : buildOutline(courses, library)), [library, courses]);
  const titles = useMemo(() => new Map((library?.graph.notes ?? []).map((n) => [n.id, n.title] as const)), [library]);
  const dotOf = useCallback((id: string): string => dotColor(library?.recall[id], palette), [library, palette]);

  /** Shows the list of courses, or one course, on the left, and moves the graph to the same place. */
  function showAt(next: LeftAt): void {
    setAt(next);
    // A course picked on the left shows its own graph, which frames itself; the list shows every course.
    if (next.kind === "course") setGraphCourse(next.code);
    else graph.current?.showAll();
  }

  /**
   * Marks a note on both sides: the left shows its course with its section opened, and the graph brings it into view. A note several
   * courses hold is marked in `course`, else in the course the user is in (courseFor).
   */
  function mark(id: string, course: string | null = null): void {
    const place = outline === null ? null : placeOf(outline, id, course ?? courseFor(id) ?? null);
    setChosen({ id, course: place?.course ?? null });
    if (place !== null && outline !== null) {
      // A note marked in another course than the one whose graph is shown leaves the graph on every course, so the note is in it.
      if (graphCourse !== null && graphCourse !== place.course) setGraphCourse(null);
      setAt({ kind: "course", code: place.course });
      showSection(outline, place.course, place.section);
    } else setAt({ kind: "loose" });
    graph.current?.showNote(id);
    showRow(`.lib-note-row[data-note="${CSS.escape(id)}"]${place === null ? "" : `[data-course="${CSS.escape(place.course)}"]`}`);
  }

  /**
   * The course a note's page follows: `from`, the course the user opened it from, when that course holds it; else the course of the
   * note page they are on, then the course the left side shows; else the note's first course. Undefined when no course holds it.
   */
  function courseFor(id: string, from: string | null = null): string | undefined {
    const holders = outline === null ? [] : placesOf(outline, id).map((p) => p.course);
    return pickCourse(holders, from, page.kind === "note" ? page.course : null, at.kind === "course" ? at.code : null) ?? undefined;
  }

  /**
   * A press on a note, on either side: the first marks it, a second on the marked note opens it. As in openNote, the course the user is
   * in wins over the course the note was marked in earlier.
   */
  function pressNote(id: string, course: string | null = null): void {
    if (chosen?.id === id && (course === null || chosen.course === null || chosen.course === course)) setPage(notePage(id, courseFor(id, course ?? (at.kind === "course" ? null : chosen.course))));
    else mark(id, course);
  }

  /**
   * Opens a note across the page. It is marked too, so the way back shows where it sits. The course the user is in wins over the course
   * the note was marked in earlier; the mark's course counts only when the user is in no course.
   */
  function openNote(id: string): void {
    const inCourse = page.kind === "note" || at.kind === "course";
    const course = courseFor(id, !inCourse && chosen?.id === id ? chosen.course : null);
    if (chosen?.id !== id || (course !== undefined && chosen.course !== course)) setChosen({ id, course: course ?? null });
    setPage(notePage(id, course));
  }

  /**
   * A note page's step to the course's previous or next note, or to the same note in another of its courses. The step takes the
   * Back list's entry of the note it leaves (stepInPlace), so one Back leaves the whole run. The note is marked in the course's list,
   * so that Back shows where the run ended; only its section is opened then, not every section the run passed through.
   */
  function stepTo(note: Pick<RunNote, "id">, course: string): void {
    stepInPlace();
    setChosen({ id: note.id, course });
    setPage({ kind: "note", id: note.id, course });
  }

  /** Opens a note in a window of its own. The Library goes back to its two sides: the note is in the window instead. */
  function openWindow(id: string): void {
    openNoteInWindow(id, titles.get(id) ?? "Library note");
    if (page.kind === "note") setPage({ kind: "split" });
  }

  /** A press on a name in the graph: the left shows the same course, and a section's press opens that section there. */
  function onRegion(kind: "course" | "section", key: string): void {
    if (outline === null) return;
    if (kind === "course") {
      if (outline.courses.some((c) => c.code === key)) setAt({ kind: "course", code: key });
      return;
    }
    for (const course of outline.courses) {
      const section = course.sections.find((s) => s.region === key);
      if (section === undefined) continue;
      setAt({ kind: "course", code: course.code });
      showSection(outline, course.code, section.title);
      showRow(`.lib-section-row[data-section="${CSS.escape(key)}"]`);
      return;
    }
  }

  // A page of a course leaves the left side on that course, so closing the page shows the course it was about.
  const showPage = (code: string, what: CoursePageKind): void => {
    setAt({ kind: "course", code });
    setPage({ kind: "course", code, what });
  };
  /** Shows a place of the Library's own, as the app's list of places keeps it (library-state.ts). */
  function showPlace(to: string): void {
    const place = readLibraryPlace(to);
    setPage(place.page);
    // The list shows every course, so the graph beside it does too, as when the list is opened by its own button (showAt).
    if (place.left.kind === "list" && at.kind !== "list") graph.current?.showAll();
    setAt(place.left);
  }
  /** A page of a course is done with: the page the user came to it from is shown, and the Library waits on that course's contents. */
  function leaveCoursePage(code: string, what: CoursePageKind): void {
    answered(code, what);
    const course: LeftAt = { kind: "course", code };
    const to = leavePlace(libraryPlace({ kind: "split" }, course));
    if (to?.view === "library") return showPlace(to.at);
    setPage({ kind: "split" });
    setAt(course);
  }
  // A course just added opens at the look at its files. A page of a course the screen has not read yet would close again, so it is read first.
  // The form is over: the page that follows takes its place in the list, so a way back never leads to an empty form.
  const openAdded = async (code: string | undefined): Promise<void> => {
    if (code !== undefined) setCourses(await readForWork(window.otto.getCourses()));
    placeIsOver();
    if (code === undefined) setPage({ kind: "split" });
    else showPage(code, "plan");
  };
  // Open the file in the course the reader follows whenever that course holds it.
  const openSource = (noteId: string, sourceId: string, courseCodes: readonly string[]): void => {
    const available = courseCodes.filter((c) => courses?.subjects.some((s) => s.code === c));
    const code = sourceCourse(available, noteId, followed?.code);
    if (code === null) return;
    setAt({ kind: "course", code });
    pointAt(`materials/${code}`, "source", sourceId);
    setPage({ kind: "course", code, what: "materials" });
  };
  // A search result names the place the note would open in: in the course the user is in when that course holds it.
  const wherePlace = (id: string): string => {
    const place = outline === null ? null : placeOf(outline, id, courseFor(id) ?? null);
    const name = place === null ? undefined : courses?.subjects.find((c) => c.code === place.course)?.name;
    return place === null || name === undefined ? "" : `${name} · ${place.section}`;
  };

  // The way through a course that a note's page shows: the course the page follows, held to one that holds the note.
  const runCourses = page.kind === "note" && outline !== null && courses !== null ? placesOf(outline, page.id).flatMap((p) => courses.subjects.filter((s) => s.code === p.course)) : [];
  const followed = page.kind === "note" ? runCourses.find((c) => c.code === pickCourse(runCourses.map((r) => r.code), page.course)) : undefined;
  const libraryNotes = useMemo(() => (library === null ? null : { titles, unwritten: new Set(library.graph.notes.filter((n) => n.shell === true).map((n) => n.id)) }), [library, titles]);
  const runOrder = useMemo(() => (followed === undefined ? [] : courseOrder(followed, libraryNotes)), [followed, libraryNotes]);
  const runPlace = page.kind === "note" ? placeInRun(runOrder, page.id) : null;
  const run: NoteRunView | null =
    followed === undefined || runPlace === null ? null : { course: { code: followed.code, name: followed.name }, courses: runCourses.map((c) => ({ code: c.code, name: c.name })), place: runPlace };

  const loading = library === null || courses === null || outline === null;
  // No course and no note: the page has nothing to list and nothing to draw, so it says so once, with the one thing to do.
  const nothing = !loading && courses.subjects.length === 0 && library.graph.notes.length === 0;
  const openCourse = page.kind === "course" ? (courses?.subjects.find((c) => c.code === page.code) ?? null) : null;
  // A course's page whose course is gone (it was removed) has nothing to show.
  useEffect(() => {
    if (page.kind === "course" && courses !== null && openCourse === null) setPage({ kind: "split" });
  }, [page.kind, courses, openCourse, setPage]);

  // A note that is gone (its concept was dropped) can be neither shown nor marked.
  useEffect(() => {
    if (library === null) return;
    if (page.kind === "note" && !titles.has(page.id)) setPage({ kind: "split" });
    if (chosen !== null && !titles.has(chosen.id)) setChosen(null);
  }, [library, titles, page, chosen, setPage, setChosen]);

  const both = layout.courses && layout.graph;

  // Leaving a note's page for the two sides (Back, after a run of Previous and Next) opens the marked note's section and brings its
  // row into view, so the list shows where the user stopped. A run that moved to another of a shared note's courses ended in that
  // course, so the list shows that course, not the one it showed before the run.
  const kindBefore = useRef(page.kind);
  useEffect(() => {
    const was = kindBefore.current;
    kindBefore.current = page.kind;
    if (was !== "note" || page.kind !== "split" || chosen === null) return;
    if (at.kind === "course" && chosen.course !== null && chosen.course !== at.code) setAt({ kind: "course", code: chosen.course });
    const place = outline === null ? null : placeOf(outline, chosen.id, chosen.course);
    if (place !== null && outline !== null) showSection(outline, place.course, place.section);
    showRow(`.lib-note-row[data-note="${CSS.escape(chosen.id)}"]${chosen.course === null ? "" : `[data-course="${CSS.escape(chosen.course)}"]`}`);
    // Only the change of page matters here; the marked note is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.kind]);

  // Showing or closing a side changes the graph's room, so the graph frames itself again each time: what was in view could
  // otherwise end up outside it. It is not done when the page opens, where the graph comes back as the user left it.
  const sides = both ? "both" : layout.courses ? "courses" : "graph";
  const sidesBefore = useRef(sides);
  useEffect(() => {
    if (sidesBefore.current === sides) return;
    sidesBefore.current = sides;
    graph.current?.refit();
  }, [sides]);

  // Back and forward in the title strip lead through what the Library has shown.
  usePlace("library", libraryPlace(page, at), showPlace);

  const search = <SearchBox onShow={page.kind === "split" ? (id) => mark(id) : undefined} onOpenNote={openNote} onOpenWindow={openWindow} placeOf={wherePlace} />;
  const chosenTitle = chosen === null ? undefined : titles.get(chosen.id);

  return (
    <main className="screen library">
      <div className="panel glass library-panel">
        {/* The tool bar and the two sides follow the design rules; the note's reader and a course's pages are older parts. */}
        {/* Both bars have the search in their middle (the user, 2026-12-16). On the Library's own page the bar holds the page's title
            on its left, as large and as far in as every other page's, so it is the taller bar there, and the switch of the sides on its
            right. A note's bar holds the previous note to the search's left and the next to its right; the search is left out where
            the bar has no room for it on one line. A course's page and the form that adds a course have no bar: each starts with its
            own title. */}
        {(page.kind === "split" || page.kind === "note") && (
        <header className={page.kind === "split" ? "toolbar lib-bar" : "toolbar note-bar"} data-design-rules>
          {page.kind === "split" ? (
            <>
              <PageTitle mode="library">Library</PageTitle>
              {!nothing && search}
              {!nothing && (
                <div className="lib-sides" role="group" aria-label="Sides shown">
                  <button type="button" aria-pressed={layout.courses} title={layout.courses ? "Close the courses" : "Show the courses"} onClick={() => toggleSide("courses")}>
                    <PanelLeft {...ICON} size={16} />
                    Courses
                  </button>
                  <button type="button" aria-pressed={layout.graph} title={layout.graph ? "Close the graph" : "Show the graph"} onClick={() => toggleSide("graph")}>
                    <PanelRight {...ICON} size={16} />
                    Graph
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              {run !== null ? <NoteRunBar run={run} onStep={(note) => stepTo(note, run.course.code)} search={search} /> : search}
            </>
          )}
        </header>
        )}
        {loading ? (
          <div className="library-body">
            <p className="reader-status">Loading your notes…</p>
          </div>
        ) : page.kind === "note" ? (
          <div className="library-body reading" key={page.id} data-design-rules>
            <ReadingCourse value={followed?.code}>
              <NoteReader
                id={page.id}
                graph={library.graph}
                run={run}
                onOpenNote={(id) => setPage(notePage(id, courseFor(id)))}
                onOpenSource={openSource}
                onCourse={(code) => stepTo({ id: page.id }, code)}
                onOpenWindow={() => openWindow(page.id)}
              />
            </ReadingCourse>
          </div>
        ) : page.kind === "add" ? (
          <KeptScroll place="library/add" className="library-body lib-page">
            <AddCourse existing={courses.subjects.map((s) => ({ code: s.code, name: s.name }))} onDone={(toLook) => void openAdded(toLook)} />
          </KeptScroll>
        ) : page.kind === "course" ? (
          <KeptScroll place={`library/page/${page.code}/${page.what}`} className="library-body lib-page" key={`${page.code}/${page.what}`}>
            {openCourse !== null && (
              <WorkView value={courses}>
                <CoursePage
                  course={openCourse}
                  what={page.what}
                  tools={tools?.subjects.find((t) => t.subject === page.code) ?? null}
                  docker={tools?.docker ?? null}
                  practice={practice?.subjects.find((p) => p.subject === page.code) ?? null}
                  onPage={(what) => showPage(page.code, what)}
                  onLeave={() => leaveCoursePage(page.code, page.what)}
                />
              </WorkView>
            )}
          </KeptScroll>
        ) : nothing ? (
          <div className="library-body">
            <PageMessage title="Your library has no notes yet.">
              <p className="button-row">
                <button type="button" className="primary" onClick={() => setPage({ kind: "add" })}>
                  <Plus {...ICON} size={16} />
                  Create new course
                </button>
              </p>
            </PageMessage>
          </div>
        ) : (
          <div className="library-body">
            <FormulaPassCard />
            <FiguresBanner />
            <div
              ref={split}
              className="lib-split"
              data-design-rules
              data-sides={sides}
              data-dragging={dragged !== null ? "" : undefined}
              // Until the user moves the line, each side has half of the page.
              style={{ "--lib-left": (dragged ?? layout.left) === null ? "50%" : `${dragged ?? layout.left}px` } as React.CSSProperties}
            >
              {layout.courses && (
                // The course side's buttons (a retry on a course's banner) stay at work until the courses read after the press are drawn.
                <WorkView value={courses}>
                  <Outline
                    courses={courses}
                    outline={outline}
                    tools={tools}
                    practice={practice}
                    at={at}
                    chosen={chosen}
                    dotOf={dotOf}
                    onAt={showAt}
                    onSection={(code, region, opened) => (opened ? graph.current?.showRegion("section", region) : graph.current?.showRegion("course", code))}
                    onNote={pressNote}
                    onOpenNote={openNote}
                    onOpenWindow={openWindow}
                    onPage={showPage}
                    onCourseSettings={onCourseSettings}
                    onAdd={() => setPage({ kind: "add" })}
                  />
                </WorkView>
              )}
              {both && <Divider split={split} left={layout.left} onDrag={setDragged} />}
              {layout.graph && (
                <section className="lib-graph" aria-label="Graph">
                  <GraphView
                    library={library}
                    chosen={chosen?.id ?? null}
                    onPress={(id) => pressNote(id)}
                    onRegion={onRegion}
                    handle={graph}
                    course={at.kind === "course" ? { code: at.code, name: courses?.subjects.find((c) => c.code === at.code)?.name ?? at.code } : null}
                    whole={at.kind !== "course" || graphCourse !== at.code}
                    onWhole={(whole) => setGraphCourse(whole || at.kind !== "course" ? null : at.code)}
                    foot={
                      // With the courses closed there is no row to hold the marked note's buttons, so they stand here.
                      !layout.courses && chosen !== null && chosenTitle !== undefined ? (
                        <div className="graph-chosen">
                          <span className="name">{chosenTitle}</span>
                          <NoteButtons title={chosenTitle} onOpen={() => openNote(chosen.id)} onWindow={() => openWindow(chosen.id)} />
                        </div>
                      ) : null
                    }
                  />
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

/** How far an arrow key moves the divider, in pixels; with Shift, four times as far. */
const KEY_STEP = 16;

/**
 * The line between the two sides, which the user drags left or right to give the courses or the graph more room. The arrow keys
 * move it too, and a double press puts it back in the middle, where it starts. The courses' side keeps at least LEFT_MIN pixels
 * and the graph's at least GRAPH_MIN. The place is kept on this computer (layout-store.ts); `left` is null while it is the middle.
 */
function Divider({ split, left, onDrag }: { split: React.RefObject<HTMLDivElement | null>; left: number | null; onDrag: (left: number | null) => void }) {
  // One pixel of the width is the line itself.
  const widest = (): number => Math.max(LEFT_MIN, (split.current?.clientWidth ?? 0) - GRAPH_MIN - 1);
  const held = (px: number): number => Math.round(Math.min(Math.max(px, LEFT_MIN), widest()));
  /** How wide the courses' side is drawn now: the kept width, held to what the window leaves room for. */
  const drawn = (): number => split.current?.querySelector<HTMLElement>(".lib-courses")?.offsetWidth ?? left ?? LEFT_MIN;

  function onPointerDown(e: React.PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startLeft = drawn();
    let now = startLeft;
    onDrag(now);
    // The moves are heard on the window, so the drag goes on when the pointer leaves the thin line.
    const move = (m: PointerEvent): void => {
      now = held(startLeft + m.clientX - startX);
      onDrag(now);
    };
    const end = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setLibraryLayout({ left: now });
      onDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  function onKeyDown(e: React.KeyboardEvent): void {
    const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    const to = e.key === "ArrowLeft" ? drawn() - step : e.key === "ArrowRight" ? drawn() + step : e.key === "Home" ? LEFT_MIN : e.key === "End" ? widest() : null;
    if (to === null) return;
    e.preventDefault();
    setLibraryLayout({ left: held(to) });
  }

  return (
    <div
      className="lib-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="The line between the courses and the graph. Drag it, or use the arrow keys, to give either side more room."
      aria-valuenow={left ?? undefined}
      aria-valuemin={LEFT_MIN}
      tabIndex={0}
      title="Drag to give the courses or the graph more room. Double-click to put it back."
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => setLibraryLayout({ left: DEFAULT_LAYOUT.left })}
    >
      <span className="lib-divider-grip" aria-hidden="true" />
    </div>
  );
}

// The Library: the courses on the left and the graph of their notes on the right, moving together. The left side lists the courses;
// a press on one shows that course alone there (what waits for the user, its sections, their notes) and moves the graph to it, and a
// press on a name in the graph shows the same place on the left. A note pressed on either side is marked on both, and a second press
// opens it across the whole page. Either side can be closed, and the line between them can be dragged. A course's pages (its plan's
// yes, its checking tools, its Practice plan, Refine the plan) and the form that adds a course open across the page too. Each of
// these is a place in the app's list of places (nav.ts), so the title strip's back button leads out of it. What is open is kept by
// the app (library-state.ts), so leaving the Library and coming back shows the same thing.
import { PanelLeft, PanelRight, Plus, SquareArrowOutUpRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CoursesView } from "../../shared/courses.ts";
import type { ToolsView } from "../../shared/finder.ts";
import type { LibraryGraph } from "../../shared/notes.ts";
import type { PracticeView } from "../../shared/practice.ts";
import { AddCourse } from "../courses/AddCourse.tsx";
import type { CoursePageKind } from "../courses/course-needs.ts";
import { CoursePage } from "../courses/CoursePage.tsx";
import { setFolds } from "../Fold.tsx";
import { ICON } from "../icons.tsx";
import { PageTitle } from "../ModeMark.tsx";
import { usePlace } from "../nav.ts";
import { PageMessage } from "../PageMessage.tsx";
import { loadPractice } from "../practice/usePractice.ts";
import { FiguresBanner } from "./FiguresBanner.tsx";
import { FormulaPassCard } from "./FormulaPassCard.tsx";
import { dotColor, readPalette, type GraphPalette } from "./graph/colors.ts";
import { GraphView, type GraphHandle } from "./GraphView.tsx";
import { DEFAULT_LAYOUT, GRAPH_MIN, LEFT_MIN, setLibraryLayout, toggleSide, useLibraryLayout } from "./layout-store.ts";
import { libraryPlace, readLibraryPlace, useChosen, useLeftAt, useLibraryPage, type LeftAt } from "./library-state.ts";
import { NoteReader } from "./NoteReader.tsx";
import { openNoteInWindow } from "./NoteWindowHost.tsx";
import { NoteButtons, Outline } from "./Outline.tsx";
import { buildOutline, chapterFoldOf, placeOf, rowId, type Outline as OutlineData } from "./outline.ts";
import { SearchBox } from "./SearchBox.tsx";
import "../courses/courses.css";
import "../goals/goals.css";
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
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    if (r.top < l.top || r.bottom > l.bottom) row.scrollIntoView({ block: "center", behavior: "smooth" });
  });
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
    const loadCourses = (): void =>
      void Promise.all([window.otto.getCourses(), window.otto.getTools(), loadPractice()]).then(([c, t, p]) => {
        setTools(t);
        setPractice(p);
        setCourses(c);
      });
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
    if (next.kind === "course") graph.current?.showRegion("course", next.code);
    else graph.current?.showAll();
  }

  /** Marks a note on both sides: the left shows its course with its section opened, and the graph brings it into view. */
  function mark(id: string, course: string | null = null): void {
    const place = outline === null ? null : placeOf(outline, id, course);
    setChosen({ id, course: place?.course ?? null });
    if (place !== null && outline !== null) {
      setAt({ kind: "course", code: place.course });
      showSection(outline, place.course, place.section);
    } else setAt({ kind: "loose" });
    graph.current?.showNote(id);
    showRow(`.lib-note-row[data-note="${CSS.escape(id)}"]${place === null ? "" : `[data-course="${CSS.escape(place.course)}"]`}`);
  }

  /** A press on a note, on either side: the first marks it, a second on the marked note opens it. */
  function pressNote(id: string, course: string | null = null): void {
    if (chosen?.id === id && (course === null || chosen.course === null || chosen.course === course)) setPage({ kind: "note", id });
    else mark(id, course);
  }

  /** Opens a note across the page. It is marked too, so the way back shows where it sits. */
  function openNote(id: string): void {
    if (chosen?.id !== id) setChosen({ id, course: outline === null ? null : (placeOf(outline, id)?.course ?? null) });
    setPage({ kind: "note", id });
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
  const backToSplit = (): void => setPage({ kind: "split" });
  // A note's source line opens the source's row in the Materials of a course that has it: the note's own course when it is one of them.
  const openSource = (noteId: string, sourceId: string, courseCodes: readonly string[]): void => {
    const own = noteId.slice(0, noteId.indexOf("-"));
    const code = courseCodes.includes(own) ? own : courseCodes.find((c) => courses?.subjects.some((s) => s.code === c));
    if (code === undefined) return;
    setAt({ kind: "course", code });
    setPage({ kind: "course", code, what: "materials", mark: sourceId });
  };
  const wherePlace = (id: string): string => {
    const place = outline === null ? null : placeOf(outline, id);
    const name = place === null ? undefined : courses?.subjects.find((c) => c.code === place.course)?.name;
    return place === null || name === undefined ? "" : `${name} · ${place.section}`;
  };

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
  usePlace("library", libraryPlace(page, at), (to) => {
    const place = readLibraryPlace(to);
    setPage(place.page);
    setAt(place.left);
  });

  const search = <SearchBox onShow={page.kind === "split" ? (id) => mark(id) : undefined} onOpenNote={openNote} onOpenWindow={openWindow} placeOf={wherePlace} />;
  const chosenTitle = chosen === null ? undefined : titles.get(chosen.id);

  return (
    <main className="screen library">
      <div className="panel glass library-panel">
        {/* The tool bar and the two sides follow the design rules; the note's reader and a course's pages are older parts. */}
        {/* On the Library's own page the bar holds the page's title, as large and as far in as every other page's, so it is the
            taller bar there. A note has a plain bar with its window button and the search. A course's page and the form that adds
            a course have no bar: each starts with its own title. */}
        {(page.kind === "split" || page.kind === "note") && (
        <header className={page.kind === "split" ? "toolbar lib-bar" : "toolbar"} data-design-rules>
          {page.kind === "split" ? (
            <>
              <PageTitle mode="library">Library</PageTitle>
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
              {!nothing && search}
            </>
          ) : (
            <>
              <button type="button" className="quiet small lib-open-window" onClick={() => openWindow(page.id)}>
                <SquareArrowOutUpRight {...ICON} size={16} />
                Open in its own window
              </button>
              {search}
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
            <NoteReader id={page.id} graph={library.graph} onOpenNote={(id) => setPage({ kind: "note", id })} onOpenSource={openSource} />
          </div>
        ) : page.kind === "add" ? (
          <div className="library-body lib-page">
            <AddCourse existing={courses.subjects.map((s) => ({ code: s.code, name: s.name }))} onDone={backToSplit} />
          </div>
        ) : page.kind === "course" ? (
          <div className="library-body lib-page" key={`${page.code}/${page.what}`}>
            {openCourse !== null && (
              <CoursePage
                course={openCourse}
                what={page.what}
                tools={tools?.subjects.find((t) => t.subject === page.code) ?? null}
                docker={tools?.docker ?? null}
                practice={practice?.subjects.find((p) => p.subject === page.code) ?? null}
                mark={page.mark ?? null}
                onDone={() => {
                  setAt({ kind: "course", code: page.code });
                  backToSplit();
                }}
              />
            )}
          </div>
        ) : nothing ? (
          <div className="library-body">
            <PageMessage title="Your library has no notes yet.">
              <p>Add a course to start: the app plans it, and its notes appear here as a list and as a graph.</p>
              <p className="button-row">
                <button type="button" className="primary" onClick={() => setPage({ kind: "add" })}>
                  <Plus {...ICON} size={16} />
                  Add a course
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

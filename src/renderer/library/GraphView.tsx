// The Library's graph (M36.1): every note a dot, every link a line, on a canvas the user
// can pan, zoom and drag, with a key that explains the lines and colours. M36.2 adds the
// regions (a shaded area and a name for each course and section of the plans) and settings
// for the layout and the display, set in the Library settings window (GraphSettingsPanel.tsx).
// It is one side of the Library's split page: the courses' side asks it to glide to a course, a
// section or a note, and a press here marks the same place there (LibraryScreen.tsx). While the courses' side shows one course,
// the graph shows that course alone, every note in its own section of the course, a note other courses share too, with "All courses"
// one press away (the user, 2026-12-19).
import { ChevronUp } from "lucide-react";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { LibraryGraph } from "../../shared/notes.ts";
import { PageMessage } from "../PageMessage.tsx";
import { dotColor, readPalette, readRegionPalette, type GraphPalette } from "./graph/colors.ts";
import { drawnGraphOf, graphOfNotes } from "./graph/derive.ts";
import { GraphCanvasRenderer, type Camera } from "./graph/graph-canvas.ts";
import { forcesOf, sameForces, type GraphSettings } from "./graph/graph-settings.ts";
import { GRAPH_SETTINGS_CHANGED, loadGraphSettings } from "./graph/graph-settings-store.ts";
import { layOut } from "./graph/layout.ts";
import { buildRegions, courseRegions, sharedNotes, type RegionModel } from "./graph/regions.ts";

/** The key of the view of the whole Library; a course's view is keyed by its code. */
const ALL = "";

/** Where one view of the graph was left: its dots, its camera, and the sections each note was in then. */
interface ViewPlace {
  places: Map<string, { x: number; y: number }>;
  camera: Camera | null;
  sections: Map<string, string>;
}

/**
 * Where the dots and the camera of each view (the whole Library, and each course's own graph) were when the user last left it, so
 * opening a note or switching views and coming back finds it as it was. It lasts until the app closes.
 */
const remembered = new Map<string, ViewPlace>();

/** Each note's sections in a view, as one string, so a note whose sections changed is placed afresh. */
const sectionsByNote = (regions: RegionModel): Map<string, string> => new Map([...regions.sectionsOf].map(([id, keys]) => [id, keys.join("\n")] as const));

/** What the page can ask the graph for: the courses' side moves it. */
export interface GraphHandle {
  /** Glides the view to a course or a section (by its region's key, regions.ts). */
  showRegion: (kind: "course" | "section", key: string) => void;
  /** Brings a note into view. */
  showNote: (id: string) => void;
  /** Glides the view back to the whole graph. */
  showAll: () => void;
  /** Frames the whole graph at once, with no glide: for when the graph's room has just changed. */
  refit: () => void;
}

interface Props {
  library: LibraryGraph;
  /** The note marked on both sides of the Library: it is ringed, and its title shows at any zoom. Null for none. */
  chosen: string | null;
  /** A press on a note's dot. */
  onPress: (id: string) => void;
  /** A press on a course's or a section's name, after the view has started to glide to it. */
  onRegion: (kind: "course" | "section", key: string) => void;
  handle: Ref<GraphHandle>;
  /** What stands at the foot of the graph, beside the key: the marked note's name and buttons while the courses' side is closed. */
  foot?: ReactNode;
  /** The course the courses' side shows, or null when it shows the list. */
  course: { code: string; name: string } | null;
  /** True when the user chose to see all courses while one is open on the courses' side. */
  whole: boolean;
  onWhole: (whole: boolean) => void;
}

export function GraphView(props: Props) {
  const { library } = props;
  if (library.graph.notes.length === 0) {
    return (
      <PageMessage title="Your library has no notes yet.">
        <p>Once your first notes are written, they appear here as a graph you can explore.</p>
      </PageMessage>
    );
  }
  return <GraphPane {...props} />;
}

function GraphPane({ library, chosen, onPress, onRegion, handle, foot, course, whole, onWhole }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<GraphCanvasRenderer | null>(null);
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const regionRef = useRef(onRegion);
  regionRef.current = onRegion;
  const [palette, setPalette] = useState<GraphPalette>(readPalette);
  const [regionPalette, setRegionPalette] = useState<string[]>(readRegionPalette);
  const [settings, setSettings] = useState<GraphSettings>(loadGraphSettings);
  const shared = useMemo(() => sharedNotes(library.placements), [library.placements]);
  // The notes of the course on the courses' side, when the graph shows that course alone; null for the whole Library. A course with no
  // notes in the graph yet is shown among the others.
  const courseNotes = useMemo(() => {
    if (course === null) return null;
    const own = new Set(Object.entries(library.placements).flatMap(([id, placed]) => (placed.some((p) => p.course === course.code) ? [id] : [])));
    return library.graph.notes.some((n) => own.has(n.id)) ? own : null;
  }, [course, library.graph, library.placements]);
  const ownNotes = whole ? null : courseNotes;
  const viewKey = ownNotes === null || course === null ? ALL : course.code;
  const drawn = useMemo(() => {
    const graph = ownNotes === null ? library.graph : graphOfNotes(library.graph, ownNotes);
    const d = drawnGraphOf(graph);
    return { ...d, dots: d.dots.map((dot) => (shared.has(dot.id) ? { ...dot, shared: true } : dot)) };
  }, [library.graph, ownNotes, shared]);
  const regions = useMemo(
    () => (ownNotes === null || course === null ? buildRegions(library.graph.notes, library.placements) : courseRegions(library.graph.notes, library.placements, course.code)),
    [library.graph, library.placements, ownNotes, course],
  );
  /** The view drawn now, and the sections its notes were in when it was drawn. */
  const shown = useRef<{ key: string; sections: Map<string, string> } | null>(null);
  const viewKeyRef = useRef(viewKey);
  viewKeyRef.current = viewKey;
  const courseRef = useRef(course);
  courseRef.current = course;
  /** The settings now, for the effects that must not run again when only a setting changes. */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** The forces last given to the layout, so a change to the display alone does not set the layout moving. */
  const appliedForces = useRef(forcesOf(settings));

  // The renderer lives as long as the canvas does.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const renderer = new GraphCanvasRenderer(
      canvas,
      {
        onSelect: (id) => pressRef.current(id),
        onRegion: (kind, key) => regionRef.current(kind, key),
        onCameraMove: (camera) => {
          const key = shown.current?.key;
          const view = key === undefined ? undefined : remembered.get(key);
          if (view !== undefined) view.camera = camera;
        },
      },
      remembered.get(viewKeyRef.current)?.camera ?? null,
      library.blendedRegions ? "blended" : "seamed",
    );
    rendererRef.current = renderer;
    return () => {
      if (shown.current !== null) remembered.set(shown.current.key, { places: renderer.getPlaces(), camera: renderer.getCamera(), sections: shown.current.sections });
      renderer.destroy();
      rendererRef.current = null;
    };
  }, []);

  // The dots and lines: placed once per graph, from where they were if the graph is the same. A switch between the whole Library and a
  // course keeps where the view being left was, and puts the other back where it was left. A note whose sections changed since is
  // placed afresh (the layout would otherwise keep every remembered place and not move at all).
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    const before = shown.current;
    if (before !== null && before.key !== viewKey) remembered.set(before.key, { places: renderer.getPlaces(), camera: renderer.getCamera(), sections: before.sections });
    const switching = before === null || before.key !== viewKey;
    const saved = switching ? remembered.get(viewKey) : { places: renderer.getPlaces(), camera: null, sections: before.sections };
    const sections = sectionsByNote(regions);
    const places = new Map([...(saved?.places ?? [])].filter(([id]) => saved?.sections.get(id) === undefined || saved.sections.get(id) === sections.get(id)));
    const dots = drawn.dots.map((d) => ({ ...d })); // the simulation changes these objects
    const forces = forcesOf(settingsRef.current);
    layOut(dots, drawn.lines, places, { forces, regions });
    appliedForces.current = forces;
    renderer.setForces(forces, false);
    renderer.setDisplay(settingsRef.current);
    renderer.setData({ dots, lines: drawn.lines, regions });
    shown.current = { key: viewKey, sections };
    remembered.set(viewKey, { places: renderer.getPlaces(), camera: saved?.camera ?? null, sections });
    if (!switching || before === null) return;
    // A course's own graph opens where it was left, or framed whole. Back on the whole Library, the view goes to the course on the
    // courses' side, so the user sees where it sits among the others; with no course there, the whole Library is framed.
    renderer.setCamera(saved?.camera ?? null);
    const open = courseRef.current;
    if (viewKey === ALL && open !== null) renderer.zoomToRegion("course", open.code);
    else if (viewKey === ALL) renderer.fit();
  }, [drawn, regions, viewKey]);

  // A setting changed: the forces move the layout, the display settings redraw it.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (renderer === null) return;
    const forces = forcesOf(settings);
    if (!sameForces(forces, appliedForces.current)) {
      appliedForces.current = forces;
      renderer.setForces(forces);
    }
    renderer.setDisplay(settings);
  }, [settings]);

  // The colours: follow the user's recall and the chosen theme without moving anything.
  useEffect(() => {
    // A shell (a note not written yet) has no recall: it is a pale ring, not a coloured dot.
    const dotColors = new Map(library.graph.notes.map((n) => [n.id, n.shell === true ? palette.shell : dotColor(library.recall[n.id], palette)] as const));
    const apply = (): void => rendererRef.current?.setStyle({ dotColors, colors: palette, regionPalette, fontFamily: getComputedStyle(document.body).fontFamily });
    apply();
    // Titles are measured in the page's font, so measure again once it has loaded.
    void document.fonts.ready.then(apply);
  }, [library, palette, regionPalette, drawn]);

  useEffect(() => {
    // The canvas cannot follow a stylesheet by itself, so it reads its colours again when the theme changes (theme-store.ts).
    const onChange = (): void => {
      setPalette(readPalette());
      setRegionPalette(readRegionPalette());
    };
    window.addEventListener("otto-theme-changed", onChange);
    return () => window.removeEventListener("otto-theme-changed", onChange);
  }, []);

  useEffect(() => {
    rendererRef.current?.setPhysics(settings.moving);
  }, [settings.moving]);

  // The settings are changed in the Library settings window (GraphSettingsPanel.tsx), which the graph follows as they change.
  useEffect(() => {
    const follow = (e: Event): void => setSettings((e as CustomEvent<GraphSettings>).detail);
    window.addEventListener(GRAPH_SETTINGS_CHANGED, follow);
    return () => window.removeEventListener(GRAPH_SETTINGS_CHANGED, follow);
  }, []);

  useEffect(() => {
    rendererRef.current?.setChosen(chosen);
  }, [chosen]);

  useImperativeHandle(
    handle,
    () => ({
      showRegion: (kind, key) => rendererRef.current?.zoomToRegion(kind, key),
      showNote: (id) => rendererRef.current?.showNote(id),
      showAll: () => rendererRef.current?.fit(true),
      refit: () => rendererRef.current?.fit(),
    }),
    [],
  );

  return (
    <div className="graph">
      <div className="graph-stage">
        <canvas ref={canvasRef} className="graph-canvas" aria-label="Graph of your notes. The courses' side lists every note for the keyboard." />
        {course !== null && courseNotes !== null && (
          <div className="lib-sides graph-view" role="group" aria-label="Courses the graph shows">
            <button type="button" aria-pressed={whole} onClick={() => onWhole(true)}>
              All courses
            </button>
            <button type="button" aria-pressed={!whole} title={course.name} onClick={() => onWhole(false)}>
              <span className="graph-view-name">{course.name}</span>
            </button>
          </div>
        )}
        <div className="graph-controls">
          <div className="graph-zoom">
            <button type="button" className="tool" aria-label="Zoom out" onClick={() => rendererRef.current?.zoomBy(1 / 1.4)}>
              −
            </button>
            <button type="button" className="tool" aria-label="Zoom in" onClick={() => rendererRef.current?.zoomBy(1.4)}>
              +
            </button>
            <button type="button" className="tool" onClick={() => rendererRef.current?.fit(true)}>
              Fit
            </button>
          </div>
        </div>
        {library.unreadable.length > 0 && (
          <p className="graph-notice">
            {library.unreadable.length === 1 ? "1 note file could not be read" : `${library.unreadable.length} note files could not be read`}:{" "}
            {library.unreadable.join(", ")}
          </p>
        )}
        <div className="graph-foot">
          <Key shells={drawn.dots.filter((d) => d.shell === true).length} regions={regions.sections.length} shared={drawn.dots.some((d) => d.shared === true)} />
          {foot}
        </div>
      </div>
    </div>
  );
}

/** Whether the key is open is kept on this computer. It starts closed: the graph has the room, and a user who wants the key opens it once. */
const KEY_OPEN = "otto.graph.keyOpen";

function keyStartsOpen(): boolean {
  try {
    return window.localStorage.getItem(KEY_OPEN) === "1";
  } catch {
    return false;
  }
}

/**
 * The key at the foot of the graph: a small button that opens, above itself, a short list of what each kind of line and each colour
 * of dot means. The button stays where it is whether the key is open or closed.
 * Each entry is a name of one or two words; the sentence that explains it is its tooltip. `shells` is how many notes are not written
 * yet; `regions` how many sections are shaded.
 */
function Key({ shells, regions, shared }: { shells: number; regions: number; shared: boolean }) {
  const [open, setOpen] = useState(keyStartsOpen);
  const flip = (): void => {
    setOpen(!open);
    try {
      window.localStorage.setItem(KEY_OPEN, open ? "0" : "1");
    } catch {
      // Without storage the key starts closed next time, which is only a convenience lost.
    }
  };
  return (
    <aside className={`graph-key${open ? " is-open" : ""}`} aria-label="Key to the graph">
      <button type="button" className="graph-key-toggle" aria-expanded={open} aria-controls={open ? "graph-key-list" : undefined} onClick={flip}>
        <ChevronUp size={14} strokeWidth={1.75} aria-hidden="true" />
        Key
      </button>
      {open && (
        <ul id="graph-key-list">
          <li title="Study the first note before the second">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <line x1="1" y1="6" x2="20" y2="6" stroke="var(--graph-prerequisite)" strokeWidth="1.2" strokeLinecap="round" />
              <path d="M27 6 L19.5 2.8 L19.5 9.2 Z" fill="var(--graph-prerequisite)" />
            </svg>
            Prerequisite
          </li>
          <li title="A note you have not studied yet">
            <i className="swatch" style={{ background: "var(--graph-never)" }} aria-hidden="true" />
            Never studied
          </li>
          <li title="The notes meeting at the dot, taken together, lead to the note at the arrow">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <g stroke="var(--graph-argument)" strokeWidth="1.4" strokeLinecap="round">
                <line x1="1" y1="1.5" x2="11" y2="6" />
                <line x1="1" y1="10.5" x2="11" y2="6" />
                <line x1="11" y1="6" x2="20" y2="6" />
              </g>
              <circle cx="11" cy="6" r="2" fill="var(--graph-argument)" />
              <path d="M27 6 L19.5 2.8 L19.5 9.2 Z" fill="var(--graph-argument)" />
            </svg>
            Follows from
          </li>
          <li title="A review of this note is waiting">
            <i className="swatch" style={{ background: "var(--graph-due)" }} aria-hidden="true" />
            Due
          </li>
          <li title="A note is a kind of the idea it points to">
            <svg viewBox="0 0 28 12" aria-hidden="true">
              <line x1="1" y1="6" x2="27" y2="6" stroke="var(--graph-kind-of)" strokeWidth="1.4" strokeDasharray="4 3" strokeLinecap="round" />
            </svg>
            Kind of
          </li>
          <li title="The chance that you recall the note today, from low to high">
            <i className="swatch ramp" aria-hidden="true" />
            Recall today
          </li>
          {regions > 0 && (
            <li title="A shaded area holds the notes of one section of a course, which is named over it. A course's sections share a colour. Click a name to zoom to it.">
              <i className="swatch regions" aria-hidden="true" />
              Section
            </li>
          )}
          {shared && (
            <li title="A note more than one course holds. It is one note, with one memory, in each of its courses.">
              {/* A dot as large as the key's other dots, with the graph's two arcs at its upper left and lower right. */}
              <svg viewBox="0 -1 28 18" aria-hidden="true">
                <circle cx="14" cy="8" r="5.5" fill="var(--graph-never)" />
                <path d="M6.35 5.66 A8 8 0 0 1 11.66 0.35 M21.65 10.34 A8 8 0 0 1 16.34 15.65" fill="none" stroke="var(--graph-label)" strokeOpacity="0.6" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              Shared
            </li>
          )}
          {shells > 0 && (
            <li title={`A pale ring is a note that is not written yet (${shells} now). Each is written when you are close to it in Learn, or when you press Write now on it.`}>
              <i className="swatch shell" aria-hidden="true" />
              Not written
            </li>
          )}
        </ul>
      )}
    </aside>
  );
}
